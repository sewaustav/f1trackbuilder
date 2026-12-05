package store

import (
	"context"
	"time"
)

type CachedTile struct {
	Payload   []byte
	FetchedAt time.Time
}

func (s *Store) GetTiles(ctx context.Context, keys []string) (map[string]CachedTile, error) {
	out := make(map[string]CachedTile, len(keys))
	if len(keys) == 0 {
		return out, nil
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT tile_key, payload, fetched_at
		FROM elevation_cache
		WHERE tile_key = ANY($1)
	`, keys)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var key string
		var t CachedTile
		if err := rows.Scan(&key, &t.Payload, &t.FetchedAt); err != nil {
			return nil, err
		}
		out[key] = t
	}
	return out, rows.Err()
}

func (s *Store) PutTiles(ctx context.Context, provider string, tiles map[string][]byte) error {
	for key, payload := range tiles {
		_, err := s.Pool.Exec(ctx, `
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

func (s *Store) PruneElevationCache(ctx context.Context, olderThan time.Duration) error {
	_, err := s.Pool.Exec(ctx, `
		DELETE FROM elevation_cache WHERE fetched_at < now() - $1::interval
	`, olderThan.String())
	return err
}
