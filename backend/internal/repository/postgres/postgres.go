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

// Package postgres implements the repository interfaces on PostgreSQL.
package postgres

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

type querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// DB is both the root repository and a transaction-bound repository. Services
// obtain it once and use WithTx for multi-statement use cases.
type DB struct {
	pool *pgxpool.Pool
	q    querier
}

func New(pool *pgxpool.Pool) *DB {
	return &DB{pool: pool, q: pool}
}

func (db *DB) Ping(ctx context.Context) error {
	return db.pool.Ping(ctx)
}

func (db *DB) Repos() repository.Repos {
	return db.repos()
}

func (db *DB) repos() repository.Repos {
	return repository.Repos{
		Projects:       db,
		Users:          db,
		Sessions:       db,
		ElevationCache: db,
	}
}

// WithTx runs fn against repositories bound to a single transaction.
func (db *DB) WithTx(ctx context.Context, fn func(repository.Repos) error) error {
	tx, err := db.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	txDB := &DB{pool: db.pool, q: tx}
	if err := fn(txDB.repos()); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
