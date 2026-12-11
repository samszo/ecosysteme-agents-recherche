// Langue des textes générés pour les écrans de la partition (questions, diagrammes, écrans de cadre)
// Les citations et les diapos restent dans leur langue d'origine.

// code ISO 639-1 → nom de la langue en français (consigne au modèle) et dans la langue elle-même (liste de la page)
export const LANGUAGES: Record<string, { fr: string; native: string }> = {
  fr: { fr: "français", native: "Français" },
  en: { fr: "anglais", native: "English" },
  es: { fr: "espagnol", native: "Español" },
  de: { fr: "allemand", native: "Deutsch" },
  it: { fr: "italien", native: "Italiano" },
  pt: { fr: "portugais", native: "Português" },
  ar: { fr: "arabe", native: "العربية" },
  zh: { fr: "chinois (simplifié)", native: "中文" },
  ja: { fr: "japonais", native: "日本語" },
  ru: { fr: "russe", native: "Русский" },
  el: { fr: "grec", native: "Ελληνικά" },
};

export const languageCode = (code: unknown) => (typeof code === "string" && LANGUAGES[code] ? code : "fr");

// consigne ajoutée à chaque demande de génération
export function languageLine(code: unknown) {
  const l = LANGUAGES[languageCode(code)]!;
  return `Langue de rédaction : écris tous les textes de ta réponse en ${l.fr} (${l.native}), quelle que soit la langue des citations, des diapositives et de la description de la conférence ; les citations elles-mêmes ne sont pas traduites.`;
}
