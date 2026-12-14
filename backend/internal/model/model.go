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

// LatLon is a single absolute map coordinate used by barrier lines and
// building polygons in the editor payload.
type LatLon struct {
	Lat *float64 `json:"lat"`
	Lon *float64 `json:"lon"`
}

// Barrier is a barrier line placed anywhere on the map inside the project
// editor payload (the GeoJSON container stored as f1tb.project). Barriers are
// independent of the track and stored as a polyline with at least two points.
// Type is one of: "tire" (tyres), "wall" (concrete wall) and "tecpro" (modular
// energy-absorbing barrier).
type Barrier struct {
	ID     string   `json:"id"`
	Type   string   `json:"type"`
	Points []LatLon `json:"points"`
}

// TracksideObject covers infrastructure placed anywhere on the map: stands,
// general-admission zones, pit buildings, team buildings, media centres and
// service buildings. Every kind is a polygon with at least three vertices.
// `capacity` is only meaningful for stands and general-admission zones. New
// kinds are added additively, so unknown keys stay ignored by older clients.
type TracksideObject struct {
	ID       string   `json:"id"`
	Kind     string   `json:"kind"`
	Points   []LatLon `json:"points"`
	Capacity int      `json:"capacity,omitempty"`
}

// CornerMarker is a manual corner annotation inside the project editor
// payload. Number is a string so real-world labels like "3a" or "10" keep their
// exact form; name is optional.
type CornerMarker struct {
	ID     string   `json:"id"`
	Lat    *float64 `json:"lat"`
	Lon    *float64 `json:"lon"`
	Number string   `json:"number"`
	Name   string   `json:"name,omitempty"`
}

const (
	RoleOwner  = "owner"
	RoleEditor = "editor"
	RoleViewer = "viewer"
)
