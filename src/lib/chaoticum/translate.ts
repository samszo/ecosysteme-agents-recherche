// Traduction des citations dans la langue de la partition (translatorAgent) : la langue d'origine est notée sur la
// citation (lang) pour ne pas refaire la détection ; la traduction n'existe que si cette langue diffère
import { z } from "zod";
import { translatorAgent } from "../../agents/translatorAgent";
import { screenTranslatorAgent, SCREEN_TRANSLATOR_PROMPT } from "../../agents/screenTranslatorAgent";
import { askAgent } from "../../agents/ask";
import { agentText } from "../../agents/overrides";
import { LANGUAGES, languageCode } from "./language";
import type { Citation } from "./citations";
import type { Screen } from "./partition";

const Schema = z.object({
  langue: z.string().describe("langue de la citation, code ISO 639-1 (fr, en, es…)"),
  traduction: z.string().describe("traduction dans la langue demandée ; vide si la citation y est déjà"),
});

// citation complétée de sa langue et, au besoin, de sa traduction (inchangée si le modèle échoue)
export async function translateCitation(ci: Citation, language: unknown, model: string, source = "Traduction des citations (translatorAgent)"): Promise<Citation> {
  const target = languageCode(language), l = LANGUAGES[target]!;
  if (!ci.text?.trim()) return ci;
  try {
    const { object } = await askAgent(translatorAgent, {
      model, source, schema: Schema,
      prompt: `Langue demandée : ${l.fr} (${target}).\n\n<citation>\n${ci.text}\n</citation>`,
    });
    const lang = String(object.langue ?? "").trim().toLowerCase().slice(0, 2);
    const text = String(object.traduction ?? "").trim();
    const { translation: _old, ...rest } = ci;
    return { ...rest, lang: /^[a-z]{2}$/.test(lang) ? lang : undefined, ...(lang !== target && text ? { translation: { lang: target, text } } : {}) };
  } catch (e) {
    console.warn("⚠️ [TRADUCTION] Citation non traduite :", (e as Error).message.split("\n")[0]);
    return ci;
  }
}

// citations des écrans dont la langue n'a pas encore été déterminée pour cette langue de partition
export async function translateCitations(screens: Screen[], language: unknown, model: string) {
  const target = languageCode(language);
  for (const s of screens.filter(x => x.citation && (!x.citation.lang || (x.citation.lang !== target && x.citation.translation?.lang !== target)))) {
    s.citation = await translateCitation(s.citation!, target, model);
    if (s.citation.translation) console.log(`🌐 [TRADUCTION] ${s.citation.lang} → ${target} : ${s.citation.translation.text.slice(0, 90)}…`);
  }
}

const ScreenSchema = z.object({
  traductions: z.array(z.object({ n: z.number().describe("numéro de l'élément (T1 → 1)"), texte: z.string().describe("traduction") })),
});

// textes d'un écran traduits à la demande (éditeur) : mêmes clés, texte traduit ; un texte non rendu par le modèle est
// gardé tel quel (erreur levée seulement si rien n'a pu être traduit)
export async function translateScreenTexts(texts: Record<string, string>, language: unknown, type: string, model: string, source = "Éditeur : traduction de l'écran (screenTranslatorAgent)") {
  const target = languageCode(language), l = LANGUAGES[target]!;
  const keys = Object.keys(texts).filter(k => texts[k]!.trim());
  if (!keys.length) throw new Error("Aucun texte à traduire sur cet écran");
  const vars: Record<string, string> = {
    langue: `${l.fr} (${l.native}, ${target})`, type: type || "(aucun)",
    textes: keys.map((k, i) => `[T${i + 1}] ${texts[k]!.trim()}`).join("\n\n"),
  };
  const prompt = agentText("screen-translator-agent", "prompt", SCREEN_TRANSLATOR_PROMPT).replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k] ?? m);
  const { object } = await askAgent(screenTranslatorAgent, { model, source, schema: ScreenSchema, prompt });
  const out: Record<string, string> = {};
  for (const t of object.traductions ?? []) {
    const k = keys[Math.round(Number(t.n)) - 1];
    if (k && typeof t.texte === "string" && t.texte.trim()) out[k] = t.texte.trim();
  }
  if (!Object.keys(out).length) throw new Error("Le modèle n'a rendu aucune traduction");
  return { lang: target, texts: out, missing: keys.filter(k => !out[k]) };
}
