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
	"image"
	"image/color"
	"image/png"
	"math"
	"testing"
)

func TestLonLatToTile(t *testing.T) {
	tests := []struct {
		name         string
		lon, lat     float64
		z            int
		x, y, px, py int
	}{
		{name: "origin at z1", lon: 0, lat: 0, z: 1, x: 1, y: 1, px: 0, py: 0},
		{name: "north-west corner", lon: -180, lat: 85.05112878, z: 1, x: 0, y: 0, px: 0, py: 0},
		{name: "moscow z14", lon: 37.6208, lat: 55.7539, z: 14, x: 9904, y: 5121, px: 42, py: 213},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			x, y, px, py := lonLatToTile(tt.lon, tt.lat, tt.z)
			if x != tt.x || y != tt.y || px != tt.px || py != tt.py {
				t.Fatalf("got tile %d/%d/%d px %d,%d", tt.z, x, y, px, py)
			}
		})
	}
}

func TestDecodeTerrarium(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, tileSize, tileSize))
	// elevation = (R*256 + G + B/256) - 32768
	// 128*256 + 10 + 128/256 = 32778 -> 10 m
	img.SetRGBA(0, 0, color.RGBA{R: 128, G: 10, B: 128, A: 255})
	img.SetRGBA(5, 7, color.RGBA{R: 0, G: 0, B: 0, A: 255}) // sea level offset: -32768
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}

	grid, err := decodeTerrarium(buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if got := grid[0]; math.Abs(got-10.5) > 0.001 {
		t.Fatalf("expected 10.5 m, got %f", got)
	}
	if got := grid[7*tileSize+5]; got != -32768 {
		t.Fatalf("expected -32768 m, got %f", got)
	}
}

func TestDecodeTerrariumRejectsWrongSize(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 10, 10))
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	if _, err := decodeTerrarium(buf.Bytes()); err == nil {
		t.Fatal("expected error for wrong tile size")
	}
}
