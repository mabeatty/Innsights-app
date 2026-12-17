// Which project a bill belongs to, from what the bill itself says. Pure, so it can be unit tested.
// The billed entity decides; the property named on the bill is the fallback. A brand or a city alone never decides.
export interface Project {
  id: string; name: string; hotel_name: string | null; brand: string | null; city: string | null; street: string | null;
  property_name: string | null; entity_name: string | null; owner_name: string | null; contractor: string | null;
}

const norm = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ")
    .replace(/\btps\b/g, "towneplace suites").replace(/\bhgi\b/g, "hilton garden inn").replace(/\bshs\b/g, "springhill suites")
    .replace(/\s+/g, " ").trim();
const entity = (s: string | null | undefined) =>
  norm(s).split(" ").filter((w) => !["llc", "l", "c", "inc", "co", "corp", "company", "ltd", "lp", "the", "tbd"].includes(w)).join("");
const has = (text: string, phrase: string) => phrase !== "" && ` ${text} `.includes(` ${phrase} `);

/** Whether the text names this property: its street address, its own name, or its brand together with its city. */
function names(text: string, p: Project): boolean {
  const city = norm(p.city) || norm(p.name), brand = norm(p.brand), street = norm(p.street);
  const numbered = /^(\d+ [a-z0-9]+)/.exec(street)?.[1];
  if (numbered ? has(text, numbered) : has(text, street) && has(text, city)) return true;
  if ([p.property_name, p.hotel_name].some((n) => { const x = norm(n); return x.includes(" ") && x !== brand && has(text, x); })) return true;
  return has(text, city) && has(text, brand);
}

export function projectFor(billTo: string | null, property: string | null, projects: Project[]): string | null {
  // Our own companies are billed for many projects, so their name says nothing about which one.
  const billed = /witness|mira development/i.test(billTo ?? "") ? "" : entity(billTo);
  const text = norm(`${property ?? ""} | ${billTo ?? ""}`);
  const owned = billed ? projects.filter((p) => [p.entity_name, p.owner_name].some((n) => entity(n) === billed)) : [];
  if (owned.length === 1) return owned[0].id;
  if (owned.length > 1) { const one = owned.filter((p) => names(text, p)); return one.length === 1 ? one[0].id : null; }

  const at = projects.filter((p) => names(text, p));
  if (at.length !== 1) return null;
  const p = at[0];
  // Billed to someone else although this project has an owning entity on file: the bill disagrees with itself, so a person decides.
  const onFile = entity(p.entity_name) || entity(p.owner_name);
  if (billed && onFile && billed !== entity(p.contractor) && !names(norm(billTo), p)) return null;
  return p.id;
}
