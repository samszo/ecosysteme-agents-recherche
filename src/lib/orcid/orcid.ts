// Lecture de la fiche publique d'un chercheur dans ORCID (API publique v3.0, sans clé) et mise en texte pour un agent
const API = "https://pub.orcid.org/v3.0";

// identifiant ORCID à partir d'un identifiant ou d'une URL (https://orcid.org/0000-…), clé de contrôle vérifiée (ISO 7064 11,2)
export function normalizeOrcid(input: string): string | null {
  const m = /(\d{4})-?(\d{4})-?(\d{4})-?(\d{3}[\dX])\s*$/i.exec(String(input ?? "").trim());
  if (!m) return null;
  const digits = m.slice(1).join("").toUpperCase();
  let total = 0;
  for (const c of digits.slice(0, 15)) total = (total + Number(c)) * 2;
  const r = (12 - (total % 11)) % 11;
  if ((r === 10 ? "X" : String(r)) !== digits[15]) return null;
  return `${m[1]}-${m[2]}-${m[3]}-${m[4]!.toUpperCase()}`;
}

export async function fetchOrcidRecord(orcid: string): Promise<any> {
  const res = await fetch(`${API}/${orcid}/record`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) throw new Error(`ORCID ${orcid} introuvable`);
  if (!res.ok) throw new Error(`ORCID ${orcid} : HTTP ${res.status}`);
  return res.json();
}

const v = (x: any): string => String(x?.value ?? "").trim();
const year = (d: any) => v(d?.year);
const period = (s: any) => { const a = year(s["start-date"]), b = year(s["end-date"]); return a || b ? ` (${a || "?"}–${b})` : ""; };

// nom affichable d'une fiche
export function orcidName(record: any): string {
  const n = record?.person?.name;
  return v(n?.["credit-name"]) || [v(n?.["given-names"]), v(n?.["family-name"])].filter(Boolean).join(" ");
}

// affiliations (emplois, formations, fonctions invitées, distinctions…) : un résumé par ligne
function affiliations(group: any, kind: string): string[] {
  return (group?.["affiliation-group"] ?? []).flatMap((g: any) => g.summaries ?? []).map((s: any) => s[`${kind}-summary`]).filter(Boolean)
    .map((s: any) => [s["role-title"], s["department-name"], s.organization?.name].filter(Boolean).join(", ") + period(s));
}

// fiche ORCID en texte balisé : identité, biographie, mots-clés, liens, parcours, financements et travaux (les plus récents)
export function orcidDigest(record: any, worksLimit = 40): { text: string; works: number } {
  const p = record?.person ?? {};
  const a = record?.["activities-summary"] ?? {};
  const keywords = (p.keywords?.keyword ?? []).map((k: any) => String(k.content ?? "").trim()).filter(Boolean);
  const urls = (p["researcher-urls"]?.["researcher-url"] ?? []).map((u: any) => `${u["url-name"] ?? ""} ${v(u.url)}`.trim());
  const otherNames = (p["other-names"]?.["other-name"] ?? []).map((o: any) => String(o.content ?? "").trim()).filter(Boolean);
  const fundings = (a.fundings?.group ?? []).map((g: any) => g["funding-summary"]?.[0]).filter(Boolean)
    .map((f: any) => `${v(f.title?.title)}${f.organization?.name ? `, ${f.organization.name}` : ""}${period(f)}`);
  const works = (a.works?.group ?? []).map((g: any) => g["work-summary"]?.[0]).filter(Boolean)
    .map((w: any) => ({ y: year(w["publication-date"]), line: [v(w.title?.title), v(w["journal-title"]), w.type?.toLowerCase().replace(/-/g, " ")].filter(Boolean).join(" — ") }))
    .sort((x: any, y: any) => y.y.localeCompare(x.y));
  const section = (tag: string, lines: string[], attrs = "") => (lines.length ? `<${tag}${attrs}>\n${lines.map(l => `- ${l}`).join("\n")}\n</${tag}>` : "");
  const bio = String(p.biography?.content ?? "").trim();
  const text = [
    `Nom : ${orcidName(record) || "(non public)"}${otherNames.length ? ` (aussi : ${otherNames.join(", ")})` : ""}`,
    bio ? `<biographie>\n${bio}\n</biographie>` : "",
    section("mots_cles", keywords),
    section("liens", urls),
    section("emplois", affiliations(a.employments, "employment")),
    section("formation", [...affiliations(a.educations, "education"), ...affiliations(a.qualifications, "qualification")]),
    section("fonctions_et_distinctions", [...affiliations(a["invited-positions"], "invited-position"), ...affiliations(a.distinctions, "distinction"), ...affiliations(a.memberships, "membership"), ...affiliations(a.services, "service")]),
    section("financements", fundings),
    section("travaux", works.slice(0, worksLimit).map((w: any) => `${w.y || "s.d."} : ${w.line}`), ` description="${Math.min(works.length, worksLimit)} plus récents sur ${works.length}"`),
  ].filter(Boolean).join("\n\n");
  return { text, works: works.length };
}
