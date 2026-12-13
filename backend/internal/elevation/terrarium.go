// Copyright (C) 2026 Vsevolod Ustav
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package elevation

import (
	"bytes"
	"context"
	"fmt"
	"image/png"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

const (
	tileSize = 256
	zoom     = 14
)

type Point struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

type Provider struct {
	client   *http.Client
	tileURL  string
	cache    repository.ElevationCacheRepository
	cacheTTL time.Duration
	name     string
}

func NewProvider(
	name, tileURL string,
	timeout time.Duration,
	cache repository.ElevationCacheRepository,
	cacheTTL time.Duration,
) *Provider {
	if name == "" {
		name = "terrarium"
	}
	return &Provider{
		client:   &http.Client{Timeout: timeout},
		tileURL:  tileURL,
		cache:    cache,
		cacheTTL: cacheTTL,
		name:     name,
	}
}

func (p *Provider) Name() string {
	return p.name
}

// Elevations returns terrain height in meters for every input point, in order.
func (p *Provider) Elevations(ctx context.Context, points []Point) ([]float64, int, error) {
	if len(points) == 0 {
		return []float64{}, 0, nil
	}

	type ref struct {
		key string
		px  int
		py  int
	}
	refs := make([]ref, len(points))
	unique := make(map[string]struct{})
	for i, pt := range points {
		x, y, px, py := lonLatToTile(pt.Lon, pt.Lat, zoom)
		key := tileKey(zoom, x, y)
		refs[i] = ref{key: key, px: px, py: py}
		unique[key] = struct{}{}
	}

	keys := make([]string, 0, len(unique))
	for k := range unique {
		keys = append(keys, k)
	}

	cached, err := p.cache.GetTiles(ctx, keys)
	if err != nil {
		return nil, 0, fmt.Errorf("read elevation cache: %w", err)
	}

	tiles := make(map[string][]float64, len(keys))
	newTiles := make(map[string][]byte)
	cachedCount := 0

	for k, t := range cached {
		if time.Since(t.FetchedAt) <= p.cacheTTL {
			grid, err := decodeTerrarium(t.Payload)
			if err == nil {
				tiles[k] = grid
				cachedCount++
			}
		}
	}

	missing := make([]string, 0, len(keys))
	for _, k := range keys {
		if _, ok := tiles[k]; !ok {
			missing = append(missing, k)
		}
	}

	payloads, err := p.fetchTiles(ctx, missing)
	if err != nil {
		return nil, cachedCount, err
	}

	for k, payload := range payloads {
		grid, err := decodeTerrarium(payload)
		if err != nil {
			return nil, cachedCount, fmt.Errorf("decode tile %s: %w", k, err)
		}
		tiles[k] = grid
		newTiles[k] = payload
	}

	if len(newTiles) > 0 {
		if err := p.cache.PutTiles(ctx, p.name, newTiles); err != nil {
			// Cache write is best-effort: still return computed elevations.
			_ = err
		}
	}

	out := make([]float64, len(points))
	for i, r := range refs {
		grid, ok := tiles[r.key]
		if !ok {
			return nil, cachedCount, fmt.Errorf("tile %s unavailable", r.key)
		}
		out[i] = grid[r.py*tileSize+r.px]
	}
	return out, cachedCount, nil
}

func (p *Provider) fetchTiles(ctx context.Context, keys []string) (map[string][]byte, error) {
	out := make(map[string][]byte, len(keys))
	if len(keys) == 0 {
		return out, nil
	}

	const workers = 4
	jobs := make(chan string)
	var mu sync.Mutex
	var wg sync.WaitGroup
	var firstErr error

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for key := range jobs {
				payload, err := p.fetchTile(ctx, key)
				mu.Lock()
				if err != nil && firstErr == nil {
					firstErr = err
				}
				if err == nil {
					out[key] = payload
				}
				mu.Unlock()
			}
		}()
	}

	for _, key := range keys {
		jobs <- key
	}
	close(jobs)
	wg.Wait()

	if firstErr != nil {
		return nil, firstErr
	}
	return out, nil
}

func (p *Provider) fetchTile(ctx context.Context, key string) ([]byte, error) {
	parts := strings.Split(key, "/")
	if len(parts) != 3 {
		return nil, fmt.Errorf("bad tile key %q", key)
	}
	url := p.tileURL
	url = strings.ReplaceAll(url, "{z}", parts[0])
	url = strings.ReplaceAll(url, "{x}", parts[1])
	url = strings.ReplaceAll(url, "{y}", parts[2])

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "f1trackbuilder/0.1 (terrain sampling)")
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch tile %s: %w", key, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetch tile %s: status %d", key, resp.StatusCode)
	}

	buf := new(bytes.Buffer)
	if _, err := buf.ReadFrom(resp.Body); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func decodeTerrarium(payload []byte) ([]float64, error) {
	img, err := png.Decode(bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	if img.Bounds().Dx() != tileSize || img.Bounds().Dy() != tileSize {
		return nil, fmt.Errorf("unexpected tile size %dx%d", img.Bounds().Dx(), img.Bounds().Dy())
	}
	grid := make([]float64, tileSize*tileSize)
	for y := 0; y < tileSize; y++ {
		for x := 0; x < tileSize; x++ {
			r, g, b, _ := img.At(x, y).RGBA()
			elev := float64(r>>8)*256 + float64(g>>8) + float64(b>>8)/256 - 32768
			grid[y*tileSize+x] = elev
		}
	}
	return grid, nil
}

func lonLatToTile(lon, lat float64, z int) (tileX, tileY, px, py int) {
	n := math.Exp2(float64(z))
	lat = math.Max(math.Min(lat, 85.05112878), -85.05112878)
	xf := (lon + 180.0) / 360.0 * n
	latRad := lat * math.Pi / 180.0
	yf := (1.0 - math.Log(math.Tan(latRad)+1.0/math.Cos(latRad))/math.Pi) / 2.0 * n

	tx := math.Floor(xf)
	ty := math.Floor(yf)
	maxTile := n - 1
	if tx < 0 {
		tx = 0
	}
	if tx > maxTile {
		tx = maxTile
	}
	if ty < 0 {
		ty = 0
	}
	if ty > maxTile {
		ty = maxTile
	}
	px = int(math.Floor((xf - tx) * tileSize))
	py = int(math.Floor((yf - ty) * tileSize))
	if px < 0 {
		px = 0
	}
	if px >= tileSize {
		px = tileSize - 1
	}
	if py < 0 {
		py = 0
	}
	if py >= tileSize {
		py = tileSize - 1
	}
	return int(tx), int(ty), px, py
}

func tileKey(z, x, y int) string {
	return fmt.Sprintf("%d/%d/%d", z, x, y)
}
