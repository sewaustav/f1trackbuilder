// Package model contains the data types shared by the service and repository
// layers. They are persistence-shaped but free of database or HTTP concerns.
package model

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

type User struct {
	ID          uuid.UUID `json:"id"`
	Email       string    `json:"email"`
	DisplayName string    `json:"displayName"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type Credential struct {
	User       User
	SecretHash string
}

type Project struct {
	ID            uuid.UUID       `json:"id"`
	OwnerID       *uuid.UUID      `json:"ownerId,omitempty"`
	Name          string          `json:"name"`
	Data          json.RawMessage `json:"data"`
	Revision      int             `json:"revision"`
	SchemaVersion int             `json:"schemaVersion"`
	Visibility    string          `json:"visibility"`
	Slug          *string         `json:"slug,omitempty"`
	PublishedAt   *time.Time      `json:"publishedAt,omitempty"`
	CreatedAt     time.Time       `json:"createdAt"`
	UpdatedAt     time.Time       `json:"updatedAt"`
}

// ProjectSummary deliberately excludes `data` so listing projects stays cheap
// even when tracks contain tens of thousands of points.
type ProjectSummary struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	Revision      int       `json:"revision"`
	SchemaVersion int       `json:"schemaVersion"`
	Points        int       `json:"points"`
	Closed        bool      `json:"closed"`
	Visibility    string    `json:"visibility"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// Barrier is a barrier placement anywhere on the map inside the project
// editor payload (the GeoJSON container stored as f1tb.project). Barriers are
// independent of the track. Type is one of: "tire" (tyres), "wall" (concrete
// wall) and "tecpro" (modular energy-absorbing barrier).
type Barrier struct {
	ID   string   `json:"id"`
	Type string   `json:"type"`
	Lat  *float64 `json:"lat"`
	Lon  *float64 `json:"lon"`
}

// TracksideObject covers infrastructure placed anywhere on the map: stands,
// general-admission zones, pit buildings, team buildings, media centres and
// service buildings. New kinds are added additively; capacity stays optional
// because its meaning depends on the kind.
type TracksideObject struct {
	ID       string   `json:"id"`
	Kind     string   `json:"kind"`
	Lat      *float64 `json:"lat"`
	Lon      *float64 `json:"lon"`
	Capacity int      `json:"capacity,omitempty"`
}

const (
	RoleOwner  = "owner"
	RoleEditor = "editor"
	RoleViewer = "viewer"
)
