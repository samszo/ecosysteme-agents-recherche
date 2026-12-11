import { Agent } from "@mastra/core/agent";
import { overridable, overridableModel } from "./overrides";
import { workflowConfig } from "../config";

export const TRANSLATOR_INSTRUCTIONS = `Tu traduis des citations projetées pendant une conférence de recherche.
  - Tu indiques d'abord la langue de la citation (code ISO 639-1 : fr, en, es, de…).
  - Si elle est déjà dans la langue demandée, la traduction est vide.
  - Sinon tu la traduis fidèlement dans la langue demandée : sens, ton et registre de l'auteur, termes techniques
    exacts, noms propres et titres d'œuvres conservés ; ni résumé, ni commentaire, ni guillemets ajoutés.`;

// Traducteur des citations dont la langue diffère de celle de la partition (chaoticumSeminario) :
// la traduction est affichée en grand, l'original en plus petit
export const translatorAgent = new Agent({
  id: "translator-agent",
  name: "Traducteur de citations",
  instructions: overridable("translator-agent", TRANSLATOR_INSTRUCTIONS),
  model: overridableModel("translator-agent", rc => rc?.get?.("model") ?? workflowConfig.models.analytics),
});
