import { Agent } from "@mastra/core/agent";
import { z } from "zod";
import { overridable, overridableModel } from "./overrides";
import { workflowConfig } from "../config";

export const RESEARCHER_PROFILE_INSTRUCTIONS = `Tu rédiges la présentation d'un chercheur destinée à d'autres agents IA, qui s'en serviront pour
répondre à ses mails ou lui écrire de façon pertinente.
À partir de sa fiche ORCID, tu dégages :
- sa discipline, ses champs et objets de recherche, ses méthodes ou approches ;
- son parcours et son rattachement actuel (établissement, laboratoire) ;
- les thèmes récurrents de ses travaux récents, avec deux ou trois titres représentatifs ;
- les questions sur lesquelles une discussion contradictoire pourrait porter.
Règles :
- écris en français, en un paragraphe dense de 120 à 200 mots, à la troisième personne, sans liste ni titre ;
- n'utilise que la fiche fournie : n'invente ni fonction, ni publication, ni position théorique ; si la fiche est pauvre,
  dis-le en une phrase plutôt que de compléter ;
- ne reproduis pas de coordonnées personnelles (adresse, téléphone, courriel).`;

// demande ; variables : {{orcid}} (identifiant), {{fiche}} (fiche ORCID mise en texte), {{existant}} (présentation déjà saisie)
export const RESEARCHER_PROFILE_PROMPT = `Identifiant ORCID : {{orcid}}

<fiche_orcid>
{{fiche}}
</fiche_orcid>

<presentation_existante description="saisie par l'administrateur ; garde ses indications (ton des échanges, positions connues) si elles ne contredisent pas la fiche">
{{existant}}
</presentation_existante>

Rédige la présentation du chercheur pour les agents.`;

export const researcherProfileSchema = z.object({
  name: z.string().describe("Nom du chercheur tel qu'il figure dans la fiche"),
  description: z.string().describe("Présentation pour les agents, un paragraphe"),
});

// Présentation d'un chercheur pour les agents à partir de sa fiche ORCID publique (mailbot, Réglages › Profils)
export const researcherProfileAgent = new Agent({
  id: "researcher-profile-agent",
  name: "Portraitiste ORCID",
  instructions: overridable("researcher-profile-agent", RESEARCHER_PROFILE_INSTRUCTIONS),
  model: overridableModel("researcher-profile-agent", rc => rc?.get?.("model") ?? workflowConfig.models.analytics),
});
