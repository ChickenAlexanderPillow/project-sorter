export type Company = { id: string; name: string };
export type Person = { id: string; name: string; title: string; company_id: string };
export type ClientIdentity = { companies: Company[]; people: Person[] };
export const companyLabel = (identity?: ClientIdentity | null) => identity?.companies.map(c => c.name).join(" & ") || "";
export const newCompany = (name = ""): Company => ({ id: crypto.randomUUID(), name });
export const identityFromName = (name: string): ClientIdentity => ({ companies: [newCompany(name)], people: [] });
export function identityError(value: ClientIdentity): string | null {
  if (!value.companies.length || value.companies.some(c => !c.name.trim())) return "Enter a name for each company.";
  if (new Set(value.companies.map(c => c.name.trim().toLowerCase())).size !== value.companies.length) return "Use one company entry for people sharing a company.";
  if (value.people.length > 4) return "Add up to four people.";
  if (value.people.some(p => !p.name.trim() || !value.companies.some(c => c.id === p.company_id))) return "Enter each person's name and company.";
  return null;
}

// Match the approval watcher's order and case-insensitive deduplication.
export function approvalCompanyLabel(identity: ClientIdentity) {
  return [...new Map(identity.companies.map(({name}) => [name.trim().toLocaleLowerCase('en-GB'), name.trim()])).values()].join(' & ');
}
