package store

import "errors"

var (
	// ErrNotFound means the requested row does not exist or is not accessible.
	ErrNotFound = errors.New("not found")
	// ErrConflict means a unique constraint or optimistic-concurrency check
	// failed.
	ErrConflict = errors.New("conflict")
)
