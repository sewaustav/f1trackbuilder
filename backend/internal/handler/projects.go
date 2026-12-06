package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

// currentSchemaVersion is the newest project payload version the server
// accepts. Bump it together with a frontend migration.
const currentSchemaVersion = 1

type projectRequest struct {
	ID   *uuid.UUID      `json:"id"`
	Name string          `json:"name"`
	Data json.RawMessage `json:"data"`
}

type normalizedProject struct {
	name          string
	data          json.RawMessage
	schemaVersion int
}

func (h *Handler) createProject(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}

	var req projectRequest
	if !bindJSON(c, &req) {
		return
	}
	payload, err := normalizeProjectPayload(req)
	if err != nil {
		apiError(c, http.StatusBadRequest, "invalid_project", err.Error())
		return
	}

	id := uuid.Nil
	if req.ID != nil {
		id = *req.ID
	}
	project, err := h.store.CreateProject(
		c.Request.Context(), user.ID, id,
		payload.name, payload.data, payload.schemaVersion,
	)
	if errors.Is(err, store.ErrConflict) {
		apiError(c, http.StatusConflict, "conflict", "project with this id already exists")
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "create_failed", "failed to create project")
		return
	}

	c.Header("ETag", etagFor(project.Revision))
	c.Header("Location", "/api/v1/projects/"+project.ID.String())
	c.JSON(http.StatusCreated, project)
}

func (h *Handler) listProjects(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}

	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}

	projects, total, err := h.store.ListProjectSummaries(c.Request.Context(), user.ID, limit, offset)
	if err != nil {
		apiError(c, http.StatusInternalServerError, "list_failed", "failed to list projects")
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"projects": projects,
		"total":    total,
		"limit":    limit,
		"offset":   offset,
	})
}

func (h *Handler) getProject(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}

	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		apiError(c, http.StatusBadRequest, "invalid_id", "invalid project id")
		return
	}

	project, err := h.store.GetProjectForUser(c.Request.Context(), id, user.ID)
	if errors.Is(err, store.ErrNotFound) {
		apiError(c, http.StatusNotFound, "not_found", "project not found")
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "load_failed", "failed to load project")
		return
	}

	c.Header("ETag", etagFor(project.Revision))
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, project)
}

// putProject is an idempotent upsert with optimistic concurrency:
//   - If-Match: "0"  -> create only
//   - If-Match: "<n>" -> update revision n
//   - no header       -> create, or 428 when the project exists
func (h *Handler) putProject(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}

	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		apiError(c, http.StatusBadRequest, "invalid_id", "invalid project id")
		return
	}

	var req projectRequest
	if !bindJSON(c, &req) {
		return
	}
	payload, err := normalizeProjectPayload(req)
	if err != nil {
		apiError(c, http.StatusBadRequest, "invalid_project", err.Error())
		return
	}

	expected, hasIfMatch, ok := parseIfMatch(c)
	if !ok {
		return
	}

	createOnly := hasIfMatch && expected == 0
	if !hasIfMatch || createOnly {
		existing, getErr := h.store.GetProjectForUser(c.Request.Context(), id, user.ID)
		switch {
		case getErr == nil:
			if !hasIfMatch {
				apiError(c, http.StatusPreconditionRequired, "precondition_required", "If-Match header is required to update an existing project")
				return
			}
			h.writeConflict(c, existing)
			return
		case !errors.Is(getErr, store.ErrNotFound):
			apiError(c, http.StatusInternalServerError, "load_failed", "failed to check project")
			return
		}

		project, createErr := h.store.CreateProject(
			c.Request.Context(), user.ID, id,
			payload.name, payload.data, payload.schemaVersion,
		)
		if errors.Is(createErr, store.ErrConflict) {
			h.conflict(c, user.ID, id)
			return
		}
		if createErr != nil {
			apiError(c, http.StatusInternalServerError, "create_failed", "failed to create project")
			return
		}
		c.Header("ETag", etagFor(project.Revision))
		c.Header("Location", "/api/v1/projects/"+project.ID.String())
		c.JSON(http.StatusCreated, project)
		return
	}

	if expected < 0 {
		expected = -1
	}

	project, err := h.store.UpdateProject(
		c.Request.Context(), id, user.ID, expected,
		payload.name, payload.data, payload.schemaVersion,
	)
	if errors.Is(err, store.ErrConflict) {
		h.conflict(c, user.ID, id)
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		apiError(c, http.StatusNotFound, "not_found", "project not found")
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "update_failed", "failed to update project")
		return
	}

	c.Header("ETag", etagFor(project.Revision))
	c.JSON(http.StatusOK, project)
}

func (h *Handler) deleteProject(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}

	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		apiError(c, http.StatusBadRequest, "invalid_id", "invalid project id")
		return
	}

	expected, hasIfMatch, ok := parseIfMatch(c)
	if !ok {
		return
	}
	if !hasIfMatch {
		apiError(c, http.StatusPreconditionRequired, "precondition_required", "If-Match header is required to delete a project")
		return
	}
	if expected < 0 {
		expected = -1
	}

	err = h.store.DeleteProject(c.Request.Context(), id, user.ID, expected)
	if errors.Is(err, store.ErrConflict) {
		h.conflict(c, user.ID, id)
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		apiError(c, http.StatusNotFound, "not_found", "project not found")
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "delete_failed", "failed to delete project")
		return
	}
	c.Status(http.StatusNoContent)
}

func (h *Handler) conflict(c *gin.Context, userID, projectID uuid.UUID) {
	current, err := h.store.GetProjectForUser(c.Request.Context(), projectID, userID)
	if err != nil {
		apiError(c, http.StatusConflict, "conflict", "project was modified")
		return
	}
	h.writeConflict(c, current)
}

func (h *Handler) writeConflict(c *gin.Context, current store.Project) {
	c.JSON(http.StatusConflict, gin.H{
		"error":   "conflict",
		"message": "project was modified by another client",
		"current": current,
	})
}

func normalizeProjectPayload(req projectRequest) (normalizedProject, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = "Untitled"
	}
	if len(name) > 200 {
		return normalizedProject{}, errors.New("project name is too long")
	}
	if len(req.Data) == 0 || !json.Valid(req.Data) {
		return normalizedProject{}, errors.New("data must be valid JSON")
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(req.Data, &obj); err != nil || obj == nil {
		return normalizedProject{}, errors.New("data must be a JSON object")
	}

	var meta struct {
		SchemaVersion int `json:"schemaVersion"`
	}
	_ = json.Unmarshal(req.Data, &meta)
	schemaVersion := meta.SchemaVersion
	if schemaVersion == 0 {
		schemaVersion = 1 // legacy clients that predate schemaVersion
	}
	if schemaVersion < 1 || schemaVersion > currentSchemaVersion {
		return normalizedProject{}, fmt.Errorf("unsupported schemaVersion %d", schemaVersion)
	}

	return normalizedProject{name: name, data: req.Data, schemaVersion: schemaVersion}, nil
}

func etagFor(revision int) string {
	return fmt.Sprintf("\"%d\"", revision)
}

// parseIfMatch returns the expected revision, whether the header was present,
// and whether parsing succeeded. "*" is represented as -1.
func parseIfMatch(c *gin.Context) (revision int, present bool, ok bool) {
	raw := strings.TrimSpace(c.GetHeader("If-Match"))
	if raw == "" {
		return 0, false, true
	}
	raw = strings.TrimPrefix(raw, "W/")
	raw = strings.Trim(raw, "\"")
	if raw == "*" {
		return -1, true, true
	}
	value, err := strconv.Atoi(raw)
	if err != nil || value < 0 {
		apiError(c, http.StatusBadRequest, "invalid_if_match", "If-Match must be a revision number or *")
		return 0, true, false
	}
	return value, true, true
}
