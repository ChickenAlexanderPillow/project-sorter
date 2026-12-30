// Keep the existing pin, season and sort order. Each contiguous run counts visible companies.
export function clientSections<Group extends object>(
  groups: Group[], isPublished: (group: Group) => boolean,
) {
  const rows = groups.map(group => ({
    ...group, published: isPublished(group), sectionCount: 0,
  }));
  for (let start = 0; start < rows.length;) {
    const first = rows[start];
    let end = start + 1;
    while (end < rows.length && rows[end].published === first.published) end++;
    if (start > 0 || first.published) first.sectionCount = end - start;
    start = end;
  }
  return rows;
}
