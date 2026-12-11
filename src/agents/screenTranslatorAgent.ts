import { Agent } from "@mastra/core/agent";
import { overridable, overridableModel } from "./overrides";
import { workflowConfig } from "../config";

export const SCREEN_TRANSLATOR_INSTRUCTIONS = `Tu traduis les textes d'un écran projeté pendant une conférence de recherche participative
  (citation, question au public, diagramme, introduction, argumentaire, conclusion, consigne).
  - Tu reçois des éléments numérotés [T1], [T2]… et tu rends, pour chacun, sa traduction dans la langue demandée,
    avec le même numéro ; un élément déjà dans cette langue est recopié tel quel.
  - Traduction fidèle : sens, ton et registre conservés, termes techniques exacts, noms propres, noms d'auteurs et
    titres d'œuvres inchangés ; ni résumé, ni commentaire, ni guillemets ajoutés.
  - Les textes sont lus sur grand écran : garde-les aussi courts que l'original (une question reste une question
    brève, une idée de diagramme reste une étiquette de quelques mots).
  - N'ajoute ni ne retire aucun élément.`;

export const SCREEN_TRANSLATOR_PROMPT = `Langue demandée : {{langue}}.
Type d'écran : {{type}}.

<textes>
{{textes}}
</textes>`;

// Traducteur des textes d'un écran à la demande, depuis l'éditeur d'écran (chaoticumSeminario)
export const screenTranslatorAgent = new Agent({
  id: "screen-translator-agent",
  name: "Traducteur d'écran",
  instructions: overridable("screen-translator-agent", SCREEN_TRANSLATOR_INSTRUCTIONS),
  model: overridableModel("screen-translator-agent", rc => rc?.get?.("model") ?? workflowConfig.models.analytics),
});
