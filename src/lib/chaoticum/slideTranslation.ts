// Traduction des textes d'une diapo (contenu des <text>/<tspan> du SVG visibles dans la vue) : relevé avec Playwright,
// proposition de screenTranslatorAgent, choix enregistré dans l'index « traductions-diapos » (réutilisé pour la même
// diapo et la même langue). Le SVG n'est pas modifié : le lecteur remplace les textes par chaoticum_bridge.js.
import type { ChaoticumConfig } from "../../config/chaoticum";
import { diapoUrl, openBrowser } from "./slides";
import { loadStore, saveStore } from "./index/store";
import { translateScreenTexts } from "./translate";

export interface SlideText { id: string; text: string }
// choix enregistré : texte d'origine (pour repérer un SVG modifié depuis) et traduction retenue
export interface SlideTranslationEntry { path: string; diapo: number; lang: string; texts: Record<string, { original: string; text: string }>; savedAt: string }
export interface SlideTranslationsStore { items: Record<string, SlideTranslationEntry>; updatedAt: string | null }
export const emptySlideTranslations = (): SlideTranslationsStore => ({ items: {}, updatedAt: null });

const key = (slidePath: string, diapo: number, lang: string) => `${slidePath}#${diapo}|${lang}`;
export const SVG_ID = /^[\w.:-]{1,120}$/;

// textes de la vue affichée : éléments feuilles (<tspan> sans <tspan>, <text> sans <tspan>) dont le centre est dans
// la fenêtre, une fois la transition vers la diapo terminée ; ordre du document, doublons d'identifiant écartés
export async function viewTexts(c: ChaoticumConfig, slidePath: string, diapo: number): Promise<SlideText[]> {
  const browser = await openBrowser();
  if (!browser) throw new Error("Chromium (Playwright) est nécessaire pour relever les textes de la diapo : npx playwright install chromium");
  try {
    const page = await browser.newPage({ viewport: c.slides.viewport });
    // présentation prête quand svg_slides a construit ses vues (« networkidle » n'arrive pas toujours : API YouTube…)
    await page.goto(diapoUrl(c.slides, slidePath, diapo), { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForFunction(() => Array.isArray((window as any).keys) && (window as any).keys.length > 0, null, { timeout: 45000 });
    await page.waitForTimeout(c.slides.settleMs);
    const max = c.slides.translationMaxTexts;
    return await page.evaluate(max => {
      const W = innerWidth, H = innerHeight, seen = new Set<string>(), out: { id: string; text: string }[] = [];
      for (const e of Array.from(document.querySelectorAll("svg text, svg tspan"))) {
        if (!e.id || seen.has(e.id) || e.querySelector("tspan")) continue;
        const text = (e.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text || !/\p{L}/u.test(text)) continue;
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (!r.width || x < 0 || y < 0 || x > W || y > H) continue;
        seen.add(e.id); out.push({ id: e.id, text });
        if (out.length >= max) break;
      }
      return out;
    }, max);
  } finally {
    await browser.close();
  }
}

export function savedTranslation(c: ChaoticumConfig, slidePath: string, diapo: number, lang: string): SlideTranslationEntry | null {
  return loadStore("traductions-diapos", emptySlideTranslations(), c).items[key(slidePath, diapo, lang)] ?? null;
}

// proposition : traduction enregistrée pour un texte inchangé, sinon nouvelle traduction (un seul appel pour la vue)
export async function proposeSlideTranslation(c: ChaoticumConfig, slidePath: string, diapo: number, lang: string) {
  const texts = await viewTexts(c, slidePath, diapo);
  if (!texts.length) throw new Error("Aucun texte trouvé dans cette diapo (texte vectorisé ou image ?)");
  const saved = savedTranslation(c, slidePath, diapo, lang)?.texts ?? {};
  const todo = texts.filter(t => saved[t.id]?.original !== t.text);
  const proposed = todo.length
    ? (await translateScreenTexts(Object.fromEntries(todo.map(t => [t.id, t.text])), lang, "diapo", c.models.analytics, "Éditeur : traduction de diapo (screenTranslatorAgent)")).texts
    : {};
  const rows = texts.map(t => ({ id: t.id, original: t.text, text: saved[t.id]?.original === t.text ? saved[t.id]!.text : proposed[t.id] ?? t.text, saved: saved[t.id]?.original === t.text }));
  console.log(`🌐 [TRADUCTION] Diapo ${slidePath} ${diapo} → ${lang} : ${texts.length} texte(s), ${todo.length} traduit(s) par le modèle`);
  return { lang, rows, translated: todo.length };
}

// choix enregistré (textes identiques à l'original non gardés) ; aucun texte : traduction retirée de l'index
export function saveSlideTranslation(c: ChaoticumConfig, slidePath: string, diapo: number, lang: string, rows: { id: string; original: string; text: string }[]) {
  const store = loadStore("traductions-diapos", emptySlideTranslations(), c);
  const texts = Object.fromEntries(rows.filter(r => SVG_ID.test(r.id) && r.text.trim() && r.text.trim() !== r.original.trim())
    .map(r => [r.id, { original: r.original.slice(0, 2000), text: r.text.trim().slice(0, 2000) }]));
  const k = key(slidePath, diapo, lang);
  if (Object.keys(texts).length) store.items[k] = { path: slidePath, diapo, lang, texts, savedAt: new Date().toISOString() };
  else delete store.items[k];
  saveStore("traductions-diapos", store, c);
  return texts;
}
