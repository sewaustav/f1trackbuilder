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

// Package apperrors defines transport-agnostic errors returned by services.
//
// A service error carries a stable machine code and a human message; the HTTP
// layer only maps the kind to a status code and serializes the payload.
package apperrors

import "errors"

var (
	ErrNotFound     = errors.New("not found")
	ErrConflict     = errors.New("conflict")
	ErrValidation   = errors.New("validation")
	ErrForbidden    = errors.New("forbidden")
	ErrUnauthorized = errors.New("unauthorized")
	ErrPrecondition = errors.New("precondition required")
	ErrInternal     = errors.New("internal")
)

// Error is a service-level error with a stable API code. Details is optional
// and used, for example, to return the current project on a revision conflict.
type Error struct {
	Kind    error
	Cause   error
	Code    string
	Message string
	Details any
}

func (e *Error) Error() string {
	if e == nil {
		return ""
	}
	return e.Message
}

// Is lets callers match the service error kind (ErrNotFound, ErrConflict, ...)
// while Unwrap preserves an underlying database error for diagnostics.
func (e *Error) Is(target error) bool {
	if e == nil {
		return false
	}
	return target == e.Kind || errors.Is(e.Cause, target)
}

func (e *Error) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Cause
}

func New(kind error, code, message string) *Error {
	return &Error{Kind: kind, Code: code, Message: message}
}

func WithDetails(kind error, code, message string, details any) *Error {
	return &Error{Kind: kind, Code: code, Message: message, Details: details}
}

// From wraps an arbitrary error as an internal service error, preserving the
// cause for logging through errors.Is/As.
func From(err error, code, message string) *Error {
	if err == nil {
		return nil
	}
	return &Error{Kind: ErrInternal, Cause: err, Code: code, Message: message}
}
