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
