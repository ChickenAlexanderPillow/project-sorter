import type { WorkspaceClientType, WorkspaceConfig, WorkspaceFolderTemplate, WorkspaceProfile, WorkspaceProject } from "./workspaceTypes";

/** Compare workspace and project paths with either separator, ignoring case. */
export function normalizeProjectPath(path: string) {
  return path
    .replace(/^\\\\\?\\UNC\\/i, "//")
    .replace(/^\\\\\?\\/i, "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

export function projectFolderName(path: string) {
  return normalizeProjectPath(path).split("/").filter(Boolean).pop() ?? "";
}

export function projectRelativePath(workspaceRoot: string, projectRoot: string) {
  const workspace = normalizeProjectPath(workspaceRoot);
  const project = normalizeProjectPath(projectRoot);
  const prefix = workspace ? `${workspace}/` : "";
  if (prefix && project.startsWith(prefix)) return project.slice(prefix.length);
  return projectFolderName(projectRoot);
}

export function findWorkspaceProject(config: WorkspaceConfig | null | undefined, workspaceRoot: string, projectRoot: string) {
  if (!config || !projectRoot) return undefined;
  const relative = projectRelativePath(workspaceRoot, projectRoot);
  const folder = projectFolderName(projectRoot);
  const catalogued = config.projects.find((item) => item.relativePath.replace(/[\\/]+/g, "/").toLowerCase() === relative)
    ?? config.projects.find((item) => item.name.toLowerCase() === folder);
  if (catalogued) return catalogued;
  if (!folder) return undefined;
  const displayName = projectRoot.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() ?? folder;
  return { id: `project:${folder}`, name: displayName, relativePath: displayName };
}

export function findProjectProfile(config: WorkspaceConfig | null | undefined, project: WorkspaceProject | undefined) {
  if (!config) return undefined;
  if (project) {
    const assigned = config.profiles.find((profile) => profile.projectIds.some((id) => id.toLowerCase() === project.id.toLowerCase()));
    if (assigned) return assigned;
  }
  return config.profiles.find((profile) => profile.id.toLowerCase() === "fallback")
    ?? config.profiles.find((profile) => profile.id.toLowerCase() === "standard")
    ?? config.profiles.find((profile) => profile.allowedClientTypeIds.length > 0);
}

export function profileClientTypes(config: WorkspaceConfig | null | undefined, profile: WorkspaceProfile | undefined) {
  if (!config || !profile) return [] as WorkspaceClientType[];
  return profile.allowedClientTypeIds
    .map((id) => config.clientTypes.find((type) => type.id.toLowerCase() === id.toLowerCase()))
    .filter((type): type is WorkspaceClientType => Boolean(type));
}

/** Enabled folder paths for a client type, with either separator shown as `/`. */
export function enabledFolderPaths(templates: WorkspaceFolderTemplate[] | undefined, type: WorkspaceClientType | undefined) {
  if (!templates || !type) return [] as string[];
  const template = templates.find((item) => item.id.toLowerCase() === type.folderTemplateId.toLowerCase());
  return (template?.folders ?? [])
    .filter((folder) => folder.enabled)
    .map((folder) => folder.path.replace(/\\/g, "/"));
}

export function joinWorkspacePath(root: string, ...parts: string[]) {
  const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  const trimmed = root.replace(/[\\/]+$/, "");
  const rest = parts
    .flatMap((part) => part.replace(/\\/g, "/").split("/"))
    .filter(Boolean);
  return [trimmed, ...rest].join(separator);
}
