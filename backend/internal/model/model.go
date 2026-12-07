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

// Barrier is a design-time placement of a trackside barrier inside the
// project editor payload (the GeoJSON container stored as f1tb.project).
// Type is one of: "wall" (concrete wall), "tire" (tyres) and "tp" (temporary
// barrier).
type Barrier struct {
	ID   string  `json:"id"`
	Type string  `json:"type"`
	S    float64 `json:"s"`
}

// TracksideObject covers infrastructure placed around the track: stands,
// marshal posts, building boxes and mix zones. New kinds are added additively;
// position and capacity fields stay optional because their meaning depends on
// the kind.
type TracksideObject struct {
	ID       string  `json:"id"`
	Kind     string  `json:"kind"`
	S        float64 `json:"s,omitempty"`
	Lat      float64 `json:"lat,omitempty"`
	Lon      float64 `json:"lon,omitempty"`
	Capacity int     `json:"capacity,omitempty"`
}

const (
	RoleOwner  = "owner"
	RoleEditor = "editor"
	RoleViewer = "viewer"
)
