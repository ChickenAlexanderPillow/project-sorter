export type Project = { name: string; path: string; number: number };

export function projectTitle(name: string) {
  return name.replace(/^\d+[_\s-]+/, "").replace(/_/g, " ");
}
