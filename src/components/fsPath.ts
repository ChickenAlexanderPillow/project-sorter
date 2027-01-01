/** Join a client path using the separator already present on that path. */
export function joinFsPath(root: string, ...parts: string[]) {
  const separator = root.startsWith("/") ? "/" : "\\";
  const trimmed = root.replace(/[\\/]+$/, "");
  const rest = parts.flatMap((part) => part.split(/[\\/]+/).filter(Boolean));
  return [trimmed, ...rest].join(separator);
}
