export type Company = { id: string; name: string };
export type Person = {
  id: string;
  name: string;
  title: string;
  company_id: string;
};
export type Identity = { companies: Company[]; people: Person[] };
export type Portrait = {
  headshotUrl?: string;
  headshot_file?: string;
  layer?: number;
  scale?: number;
  x?: number;
  y?: number;
  verticalX?: number;
  verticalY?: number;
  showCompany?: boolean;
  flip?: boolean;
  showName?: boolean;
  showTitle?: boolean;
  showHeadshot?: boolean;
};
export type Portraits = Record<string, Portrait>;
export type CompanyVisibility = Record<string, boolean>;
export function companyLabel(identity: Identity) {
  return identity.companies.map((c) => c.name).join(" & ");
}
export function participantsLabel(identity: Identity) {
  return identity.companies
    .map((c) => {
      const people = identity.people.filter((p) => p.company_id === c.id);
      return people.length
        ? `${people.map((p) => `${p.name}${p.title ? `, ${p.title}` : ""}`).join(" and ")} at ${c.name}`
        : c.name;
    })
    .join("; ");
}
export function identityFromLegacy(
  name: string,
  title: string,
  company: string,
): Identity {
  const id = crypto.randomUUID();
  return {
    companies: [{ id, name: company }],
    people: name
      ? [{ id: crypto.randomUUID(), name, title, company_id: id }]
      : [],
  };
}
export function applyIdentityTokens(
  template: string,
  identity: Identity | null,
) {
  if (!identity) return template;
  return template.replace(/\{Participants\}/gi, participantsLabel(identity));
}

// Explicit ranks only affect drawing order. Preserve the existing stack for
// projects saved before layer controls, and put new guests behind ranked ones.
export function portraitLayers(identity: Identity, portraits: Portraits) {
  return identity.companies
    .flatMap((c) => identity.people.filter((p) => p.company_id === c.id))
    .reverse()
    .sort(
      (a, b) =>
        (portraits[a.id]?.layer ?? Infinity) -
        (portraits[b.id]?.layer ?? Infinity),
    );
}

export function compactGuestLabel(identity: Identity) {
  return (
    compactNames(identity.people.map((p) => p.name.trim()).filter(Boolean)) ||
    companyLabel(identity)
  );
}
export function compactNames(names: string[]) {
  return names.length <= 2
    ? names.join(" & ")
    : names.slice(0, 2).join(", ") + " +" + (names.length - 2);
}
