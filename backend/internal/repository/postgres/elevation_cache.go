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

package postgres

import (
	"context"
	"time"

	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

func (db *DB) GetTiles(ctx context.Context, keys []string) (map[string]repository.CachedTile, error) {
	out := make(map[string]repository.CachedTile, len(keys))
	if len(keys) == 0 {
		return out, nil
	}
	rows, err := db.q.Query(ctx, `
		SELECT tile_key, payload, fetched_at
		FROM elevation_cache
		WHERE tile_key = ANY($1)
	`, keys)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var (
			key  string
			tile repository.CachedTile
		)
		if err := rows.Scan(&key, &tile.Payload, &tile.FetchedAt); err != nil {
			return nil, err
		}
		out[key] = tile
	}
	return out, rows.Err()
}

func (db *DB) PutTiles(ctx context.Context, provider string, tiles map[string][]byte) error {
	for key, payload := range tiles {
		_, err := db.q.Exec(ctx, `
			INSERT INTO elevation_cache (tile_key, provider, payload, fetched_at)
			VALUES ($1, $2, $3, now())
			ON CONFLICT (tile_key)
			DO UPDATE SET payload = EXCLUDED.payload, provider = EXCLUDED.provider, fetched_at = now()
		`, key, provider, payload)
		if err != nil {
			return err
		}
	}
	return nil
}

// PruneElevationCache is available for operational maintenance even though the
// service currently relies on lazy TTL checks.
func (db *DB) PruneElevationCache(ctx context.Context, olderThan time.Duration) error {
	_, err := db.q.Exec(ctx, `
		DELETE FROM elevation_cache WHERE fetched_at < now() - $1::interval
	`, olderThan.String())
	return err
}
