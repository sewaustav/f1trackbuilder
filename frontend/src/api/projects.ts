/*
 * Copyright (C) 2026 Vsevolod Ustav
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { normalizeTrackProject } from "../export/import";
import type { TrackProject } from "../model/types";
import {
  deleteProject,
  getProject,
  listProjects,
  putProject,
  type ProjectList,
  type ServerProject,
} from "./client";

/** If-Match value: `"0"` means create-only, otherwise the known revision. */
export function ifMatchFor(revision: number | null): string {
  return revision === null ? '"0"' : `"${revision}"`;
}

export async function saveCloudProject(
  project: TrackProject,
  revision: number | null,
): Promise<ServerProject> {
  return putProject(project.id, project, ifMatchFor(revision));
}

export interface LoadedCloudProject {
  project: TrackProject;
  revision: number;
}

export async function loadCloudProject(id: string): Promise<LoadedCloudProject> {
  const server = await getProject(id);
  return {
    project: normalizeTrackProject(server.data, server.name),
    revision: server.revision,
  };
}

export async function deleteCloudProject(
  id: string,
  revision: number | null,
): Promise<void> {
  await deleteProject(id, ifMatchFor(revision));
}

export async function listCloudProjects(
  limit = 50,
  offset = 0,
): Promise<ProjectList> {
  return listProjects(limit, offset);
}
