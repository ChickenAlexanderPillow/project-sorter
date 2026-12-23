// Fixtures stand in for the selected Pepper client's project-relative path.
const clients = {
  "1_Remote/Kambi_HUDDLE": { sponsored: false },
  "2_ICE_2026/Kambi_HUDDLE": { sponsored: true },
};
export const samples = [
  "1_Remote/Kambi_HUDDLE",
  "11_SBC_Lisbon_2026/Digitain_EXHIBITOR",
  "2_ICE_2026/Digitain_EXHIBITOR",
  "3_G2E_2026/Northstar_PRODUCT",
  "2_ICE_2026/Kambi_HUDDLE",
];
export function context(path, info = clients[path]) {
  const [project, folder] = path.replaceAll("\\", "/").split("/").slice(-2);
  const match = folder.match(/^(.+)_(HUDDLE|EXHIBITOR|PRODUCT)$/i);
  if (!project || !match) return null;
  const company = match[1].replaceAll("_", " "),
    type = match[2].toUpperCase();
  const [mode, logo] = {
    HUDDLE: ["Interviews", "brand"],
    EXHIBITOR: ["Spotlight", "spotlight"],
    PRODUCT: ["Product", "product"],
  }[type];
  const show =
    [
      [/ICE/i, "ICE Barcelona"],
      [/G2E/i, "G2E"],
      [/LISBON/i, "SBC Summit"],
      [/SIGMA.*MALTA/i, "SiGMA Malta"],
      [/SIGMA.*EURO/i, "SiGMA Euro-Med"],
      [/SIGMA.*CENTRAL/i, "SiGMA Central Europe"],
    ].find(([pattern]) => pattern.test(project))?.[1] ??
    project
      .replace(/^\d+_/, "")
      .replace(/_\d{4}$/, "")
      .replace(/[_-]+/g, " ")
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
  return {
    company,
    sponsored: type === "HUDDLE" && info?.sponsored === true,
    mode,
    type,
    show,
    logo: "/" + logo + ".png",
    stem: company + "_" + type[0] + type.slice(1).toLowerCase(),
  };
}
export const redesign = typeof __REDESIGN__ !== "undefined" && __REDESIGN__;
const requested = new URLSearchParams(location.search).get("client");
export const sample = samples.includes(requested) ? requested : samples[0];
export const client = context(sample);
export const product = client.type === "PRODUCT";
export const exhibitor = client.type === "EXHIBITOR";
