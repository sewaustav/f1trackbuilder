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

package httpapi

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	projectsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/project"
)

type projectRequest struct {
	ID   *uuid.UUID      `json:"id"`
	Name string          `json:"name"`
	Data json.RawMessage `json:"data"`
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
	projectID := uuid.Nil
	if req.ID != nil {
		projectID = *req.ID
	}
	result, err := h.projects.Create(
		c.Request.Context(), user.ID, projectID, req.Name, req.Data,
	)
	if err != nil {
		writeError(c, err)
		return
	}
	c.Header("ETag", etagFor(result.Project.Revision))
	c.Header("Location", "/api/v1/projects/"+result.Project.ID.String())
	c.JSON(http.StatusCreated, result.Project)
}

func (h *Handler) listProjects(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}

	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))

	result, err := h.projects.List(c.Request.Context(), user.ID, limit, offset)
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"projects": result.Projects,
		"total":    result.Total,
		"limit":    result.Limit,
		"offset":   result.Offset,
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

	project, err := h.projects.Get(c.Request.Context(), user.ID, id)
	if err != nil {
		writeError(c, err)
		return
	}
	c.Header("ETag", etagFor(project.Revision))
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, project)
}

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

	expected, hasIfMatch, ok := parseIfMatch(c)
	if !ok {
		return
	}
	var expectedPtr *int
	if hasIfMatch {
		expectedPtr = &expected
	}

	result, err := h.projects.Save(c.Request.Context(), projectsvc.SaveCommand{
		ActorID:          user.ID,
		ProjectID:        id,
		Name:             req.Name,
		Data:             req.Data,
		ExpectedRevision: expectedPtr,
	})
	if err != nil {
		writeError(c, err)
		return
	}

	c.Header("ETag", etagFor(result.Project.Revision))
	if result.Created {
		c.Header("Location", "/api/v1/projects/"+result.Project.ID.String())
		c.JSON(http.StatusCreated, result.Project)
		return
	}
	c.JSON(http.StatusOK, result.Project)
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

	expected, present, ok := parseIfMatch(c)
	if !ok {
		return
	}
	if !present {
		apiError(c, http.StatusPreconditionRequired, "precondition_required",
			"If-Match header is required to delete a project")
		return
	}

	if err := h.projects.Delete(c.Request.Context(), user.ID, id, expected); err != nil {
		writeError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func etagFor(revision int) string {
	return `"` + strconv.Itoa(revision) + `"`
}

// parseIfMatch returns the expected revision, whether the header was present,
// and whether parsing succeeded. "*" is represented as -1.
func parseIfMatch(c *gin.Context) (revision int, present bool, ok bool) {
	raw := strings.TrimSpace(c.GetHeader("If-Match"))
	if raw == "" {
		return 0, false, true
	}
	raw = strings.TrimPrefix(raw, "W/")
	raw = strings.Trim(raw, `"`)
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
