// Traduction des citations dans la langue de la partition (translatorAgent) : la langue d'origine est notée sur la
// citation (lang) pour ne pas refaire la détection ; la traduction n'existe que si cette langue diffère
import { z } from "zod";
import { translatorAgent } from "../../agents/translatorAgent";
import { askAgent } from "../../agents/ask";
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
