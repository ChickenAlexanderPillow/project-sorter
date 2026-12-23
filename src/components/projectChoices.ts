import type { ClientAsset } from './clientFileGroups';

export const premiere = (file: Pick<ClientAsset, 'name'>) => /\.prproj$/i.test(file.name);

export function projectChoices<T extends Pick<ClientAsset, 'name' | 'modified_ms'>>(files: T[]) {
  const projects = [...files].sort((a, b) =>
    (b.modified_ms ?? -1) - (a.modified_ms ?? -1) ||
    a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { projects, primary: projects.find(premiere) ?? projects[0] };
}

export function projectAge(modified: number | null, now = Date.now()) {
  if (modified == null) return '';
  const minutes = Math.floor((now - modified) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return Math.floor(minutes) + 'm ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ago';
  return Math.floor(minutes / 1440) + 'd ago';
}
