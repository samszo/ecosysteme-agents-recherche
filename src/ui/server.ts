// Serveur d'une application cliente : paramètres (.env + configuration), lancement, suivi et résultats
// Un serveur par application, chacun avec son port, ses connexions, sa configuration et son traitement en cours :
//   npm run ui          → Atelier d'articles (academic-paper-factory), http://127.0.0.1:PORT (7272)
//   npm run ui:explo    → exploZoteroAnno, http://127.0.0.1:EXPLO_PORT (7273)
//   npm run ui:chaoticum → chaoticumSeminario, http://127.0.0.1:CHAOTICUM_PORT (7276)
//   npm run ui:mailbot  → mailbot, http://127.0.0.1:MAILBOT_PORT (7278)
import http from "http";
import fs from "fs";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import dotenv from "dotenv";
import { defaultWorkflowConfig } from "../config";
import { defaultExploConfig, EXPLO_CONFIG_FILE, RUNS_DIR } from "../config/explo";
import { defaultChaoticumConfig, CHAOTICUM_CONFIG_FILE } from "../config/chaoticum";
import { chaoticumRoutes } from "./chaoticumRoutes";
import { addressList, defaultMailbotConfig, historyEnvPrefix, historyRange, normalizeMailbotConfig, MAILBOT_CONFIG_FILE } from "../config/mailbot";
import { mailbotRoutes } from "./mailbotRoutes";
import { checkImap, historyBox } from "../lib/mail/imap";
import { checkSmtp } from "../lib/mail/smtp";
import { buildGuide } from "../workflow/reports/annotationGuide";
import { tensionMatrix } from "../lib/analysis/colorTension";
import { AGENTS, DIAGRAMS, type AgentInfo } from "../workflow/diagrams";
import { readAgentOverrides, writeAgentOverride, agentModelId, AGENTS_CONFIG_FILE } from "../agents/overrides";
import { agentEstimate, otherUsage, usageMatcher, usageRuns } from "../lib/metrics/usageHistory";
import { mergeConfig, readConfigOverride, writeConfigOverride, CONFIG_FILE } from "../config/store";
import { Zotero } from "../lib/zotero/zotero";
import { Omk, containerUrl } from "../lib/omeka/omk";
import crypto from "crypto";
import { readHistory, removeHistory, type HistoryEntry } from "../workflow/runs/history";
import { Albert } from "../lib/albert/albert";
import { albertCollectionByName, createDefaultPrompts, listAnswers, listPrompts, queryRag, saveAnswer, savePrompt, type RagAnswer } from "../lib/rag/ragQuery";

// ROOT : répertoire de données (.env, workflow.config.json, résultats) = répertoire courant
// APP_DIR : code du projet (identique à ROOT en local, distinct dans le conteneur Docker)
const ROOT = process.cwd();
const APP_DIR = path.resolve(__dirname, "..", "..");
const PUBLIC_DIR = path.join(__dirname, "public");
const TSX = path.join(APP_DIR, "node_modules", ".bin", "tsx");

// ==========================================
// Applications et paramétrage propre à chaque serveur
// ==========================================
const EXPLO_ENV_FILE = process.env.EXPLO_ENV_FILE || ".env.explo";
const CHAOTICUM_ENV_FILE = process.env.CHAOTICUM_ENV_FILE || ".env.chaoticum";
const MAILBOT_ENV_FILE = process.env.MAILBOT_ENV_FILE || ".env.mailbot";
const APPS = {
  paper: {
    label: "Atelier d'articles (academic-paper-factory)",
    script: path.join(APP_DIR, "src", "runners", "paper.ts"),
    page: "paper.html",
    // fichiers de connexion : le dernier reçoit les modifications, les précédents fournissent les valeurs héritées
    envFiles: [".env"],
    portKey: "PORT", hostKey: "HOST", defaultPort: 7272,
    // adresse publique de cette application (liens depuis l'autre application)
    urlKey: "PAPER_URL",
  },
  explo: {
    label: "exploZoteroAnno",
    script: path.join(APP_DIR, "src", "runners", "explo.ts"),
    page: "explo.html",
    // .env.explo surcharge .env : connexions propres à l'annotation collective (autre groupe Zotero, autre Omeka…)
    envFiles: [".env", EXPLO_ENV_FILE],
    portKey: "EXPLO_PORT", hostKey: "EXPLO_HOST", defaultPort: 7273,
    urlKey: "EXPLO_URL",
  },
  chaoticum: {
    label: "chaoticumSeminario",
    script: path.join(APP_DIR, "src", "runners", "chaoticum.ts"),
    page: "chaoticum.html",
    // .env.chaoticum surcharge .env (connexions propres, clé Grist)
    envFiles: [".env", CHAOTICUM_ENV_FILE],
    portKey: "CHAOTICUM_PORT", hostKey: "CHAOTICUM_HOST", defaultPort: 7276,
    urlKey: "CHAOTICUM_URL",
  },
  mailbot: {
    label: "mailbot",
    script: path.join(APP_DIR, "src", "runners", "mailbot.ts"),
    page: "mailbot.html",
    // .env.mailbot surcharge .env (boîte mail IMAP/SMTP, autres connexions propres)
    envFiles: [".env", MAILBOT_ENV_FILE],
    portKey: "MAILBOT_PORT", hostKey: "MAILBOT_HOST", defaultPort: 7278,
    urlKey: "MAILBOT_URL",
  },
} as const;
type AppName = keyof typeof APPS;

const APP_ARG = process.argv[2] || process.env.WORKFLOW_APP || "paper";
if (!(APP_ARG in APPS)) {
  console.error(`Application inconnue : ${APP_ARG} (attendu : ${Object.keys(APPS).join(", ")})`);
  process.exit(1);
}
const APP = APP_ARG as AppName;
const APP_DEF = APPS[APP];
const ENV_PATHS = APP_DEF.envFiles.map(f => path.join(ROOT, f));
const ENV_FILE = ENV_PATHS[ENV_PATHS.length - 1]!;

// variables d'environnement gérées par l'interface
const ENV_FIELDS = [
  { key: "ALBERT_API_KEY", label: "Clé API Albert", secret: true, group: "Albert", help: "Clé de l'API Albert (Etalab) pour les modèles de langage." },
  { key: "ZOTERO_API_KEY", label: "Clé API Zotero", secret: true, group: "Zotero", help: "À créer sur https://www.zotero.org/settings/keys (lecture de la bibliothèque)." },
  { key: "ZOTERO_USER_ID", label: "Identifiant utilisateur Zotero", group: "Zotero", help: "Visible sur la page des clés Zotero (« Your userID for use in API calls »)." },
  { key: "ZOTERO_GROUP_ID", label: "Identifiant du groupe Zotero", group: "Zotero", help: "Facultatif : bibliothèque de groupe (annotations de plusieurs juges). Vide = bibliothèque personnelle." },
  { key: "OMKS_API_URL", label: "URL de l'API Omeka S", group: "Omeka S", help: "Ex. https://mon-omeka.fr/api" },
  { key: "OMKS_KEY_IDENTITY", label: "Identité de la clé Omeka S", group: "Omeka S", help: "Clé API d'un utilisateur Omeka S (Utilisateur > Clés API)." },
  { key: "OMKS_KEY_CREDENTIAL", label: "Secret de la clé Omeka S", secret: true, group: "Omeka S" },
  ...(APP === "chaoticum" ? [
    { key: "GRIST_API_KEY", label: "Clé API Grist", secret: true, group: "Grist", help: "Facultatif : nécessaire seulement si la table des réponses du formulaire n'est pas publique (Profil › Clé API sur Grist)." },
    // suivi de la présentation sur un autre appareil (pages /public/suivre) : connexion Google, GitHub, GitLab, fédération académique, CAS ou compte local
    { key: "GOOGLE_CLIENT_ID", label: "Identifiant client Google", group: "Suivi de la présentation", help: "Console Google Cloud › Identifiants › ID client OAuth (application Web) ; URI de redirection : <adresse publique>/public/auth/google/callback." },
    { key: "GOOGLE_CLIENT_SECRET", label: "Secret client Google", secret: true, group: "Suivi de la présentation" },
    { key: "GITHUB_CLIENT_ID", label: "Identifiant client GitHub", group: "Suivi de la présentation", help: "GitHub › Settings › Developer settings › OAuth Apps ; Authorization callback URL : <adresse publique>/public/auth/github/callback." },
    { key: "GITHUB_CLIENT_SECRET", label: "Secret client GitHub", secret: true, group: "Suivi de la présentation" },
    { key: "GITLAB_CLIENT_ID", label: "Identifiant d'application GitLab", group: "Suivi de la présentation", help: "GitLab › Préférences › Applications (portée read_user, application confidentielle) ; URI de redirection : <adresse publique>/public/auth/gitlab/callback." },
    { key: "GITLAB_CLIENT_SECRET", label: "Secret d'application GitLab", secret: true, group: "Suivi de la présentation" },
    { key: "GITLAB_URL", label: "Instance GitLab", group: "Suivi de la présentation", help: "Vide : https://gitlab.com. Sinon l'adresse https d'une instance (ex. https://gitlab.huma-num.fr)." },
    { key: "GITLAB_LABEL", label: "Nom affiché de GitLab", group: "Suivi de la présentation", help: "Texte du bouton « Continuer avec … » (par défaut : GitLab, ou le nom de l'instance)." },
    { key: "EDU_ISSUER", label: "Fédération académique : émetteur OpenID Connect", group: "Suivi de la présentation", help: "Adresse https de l'émetteur OIDC d'un mandataire de la fédération (eduGAIN / Fédération Éducation-Recherche RENATER, ex. eduTEAMS, MyAcademicID), qui publie /.well-known/openid-configuration. Vide : connexion désactivée." },
    { key: "EDU_CLIENT_ID", label: "Fédération académique : identifiant client", group: "Suivi de la présentation", help: "Donné à l'enregistrement du service auprès du mandataire ; URI de redirection : <adresse publique>/public/auth/edu/callback." },
    { key: "EDU_CLIENT_SECRET", label: "Fédération académique : secret client", secret: true, group: "Suivi de la présentation" },
    { key: "EDU_LABEL", label: "Fédération académique : nom affiché", group: "Suivi de la présentation", help: "Texte du bouton (par défaut : Fédération Éducation-Recherche (eduGAIN))." },
    { key: "DIIGO_OMKS_KEY_IDENTITY", label: "Identité de la clé Omeka S (annotations Diigo)", group: "Annotations Diigo", help: "Facultatif : seulement si les items Diigo de l'Omeka S source ne sont pas publics." },
    { key: "DIIGO_OMKS_KEY_CREDENTIAL", label: "Secret de la clé Omeka S (annotations Diigo)", secret: true, group: "Annotations Diigo" },
    { key: "CAS_URL", label: "Serveur CAS", group: "Suivi de la présentation", help: "Connexion avec le compte de l'établissement (protocole CAS). Vide : CAS de l'université Paris 8 (https://cas.univ-paris8.fr/cas) ; « non » pour le désactiver." },
    { key: "CAS_LABEL", label: "Nom affiché du CAS", group: "Suivi de la présentation", help: "Texte du bouton « Se connecter avec … » (par défaut : Université Paris 8)." },
    { key: "AUTH_ALLOWED", label: "Comptes autorisés", group: "Suivi de la présentation", help: "Facultatif : adresses, domaines (@univ-paris8.fr) ou comptes GitHub et GitLab (github:identifiant, gitlab:identifiant), séparés par des virgules. Vide : tout compte connecté. Les comptes locaux et CAS sont toujours autorisés." },
  ] : []),
  ...(APP === "mailbot" ? [
    // boîte du mailbot : lecture (IMAP) et envoi (SMTP) avec le même compte
    { key: "BOT_IMAP_HOST", label: "Serveur IMAP", group: "Boîte du mailbot", help: "Boîte propre au mailbot (ex. mail.infomaniak.com) : réponses des chercheurs et copies des envois." },
    { key: "BOT_IMAP_PORT", label: "Port IMAP", group: "Boîte du mailbot", help: "993 par défaut (TLS) ; 143 avec STARTTLS." },
    { key: "BOT_IMAP_SECURE", label: "IMAP chiffré (TLS)", group: "Boîte du mailbot", help: "Vide : TLS sur 993, STARTTLS sur 143." },
    { key: "BOT_IMAP_USER", label: "Identifiant IMAP", group: "Boîte du mailbot", help: "Vide : identifiant SMTP." },
    { key: "BOT_IMAP_PASSWORD", label: "Mot de passe IMAP", secret: true, group: "Boîte du mailbot", help: "Vide : mot de passe SMTP." },
    { key: "SMTP_HOST", label: "Serveur SMTP", group: "Boîte du mailbot", help: "Envoi des réponses validées et des mails au groupe (ex. mail.infomaniak.com)." },
    { key: "SMTP_PORT", label: "Port SMTP", group: "Boîte du mailbot", help: "465 par défaut (TLS) ; 587 avec STARTTLS. Ne pas reprendre le port IMAP (993)." },
    { key: "SMTP_SECURE", label: "SMTP chiffré (TLS)", group: "Boîte du mailbot", help: "Vide : TLS sur le port 465, STARTTLS sinon." },
    { key: "SMTP_USER", label: "Identifiant SMTP", group: "Boîte du mailbot", help: "Vide : identifiant IMAP du mailbot." },
    { key: "SMTP_PASSWORD", label: "Mot de passe SMTP", secret: true, group: "Boîte du mailbot", help: "Vide : mot de passe IMAP du mailbot." },
    { key: "MAIL_FROM", label: "Adresse d'expédition", group: "Boîte du mailbot", help: "Vide : identifiant SMTP." },
    { key: "MAIL_FROM_NAME", label: "Nom de l'expéditeur", group: "Boîte du mailbot" },
    { key: "MAILBOT_URL", label: "Adresse publique de mailbot", group: "Boîte du mailbot", help: "Lien vers l'onglet Brouillons dans la notification de l'administrateur (vide : adresse locale)." },
  ] : []),
  { key: APP_DEF.portKey, label: "Port de cette interface", group: "Interface", help: `Pris en compte au prochain lancement du serveur (${APP_DEF.defaultPort} par défaut).` },
];
// mailbot : connexion de la boîte historique de chaque profil (HISTORY_<PROFIL>_IMAP_*), selon la configuration en vigueur
// (un profil ajouté dans Réglages apparaît sur la page Paramètres sans redémarrer le serveur)
function historyFields() {
  return currentMailbotConfig().profiles.flatMap(p => {
    const k = historyEnvPrefix(p.id);
    const group = `Boîte historique « ${p.id} »${p.researcher.email ? ` (${p.researcher.email})` : ""}`;
    return [
      { key: `${k}HOST`, label: "Serveur IMAP", group, help: "Boîte du chercheur, lue sans modification (ex. imap.gmail.com, imap.univ-paris8.fr)." },
      { key: `${k}PORT`, label: "Port IMAP", group, help: "993 par défaut (TLS) ; 143 avec STARTTLS." },
      { key: `${k}SECURE`, label: "IMAP chiffré (TLS)", group, help: "Vide : TLS sur 993, STARTTLS sur 143." },
      { key: `${k}USER`, label: "Identifiant", group, help: "Adresse complète." },
      { key: `${k}PASSWORD`, label: "Mot de passe", secret: true, group, help: "Gmail : mot de passe d'application obligatoire (compte Google › Sécurité › Validation en deux étapes › Mots de passe des applications)." },
    ];
  });
}
// champs de connexion de ce serveur (ceux de mailbot dépendent des profils)
const envFields = (): typeof ENV_FIELDS => (APP === "mailbot" ? [...historyFields(), ...ENV_FIELDS] : ENV_FIELDS);

// ==========================================
// .env et configuration
// ==========================================

const parseEnv = (file: string): Record<string, string> => (fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {});

// connexions de ce serveur : fichiers fusionnés dans l'ordre (le dernier l'emporte)
function readEnv(): Record<string, string> {
  return Object.assign({}, ...ENV_PATHS.map(parseEnv));
}

// connexions de ce serveur dans son environnement (appels directs aux agents : éditeur d'écran, correction des index)
// (les variables déjà fixées au lancement — ports, adresses de débogage, Docker — gardent leur valeur)
const LAUNCH_ENV = new Set(Object.keys(process.env));
const syncEnv = () => { for (const [k, v] of Object.entries(readEnv())) if (v && !LAUNCH_ENV.has(k)) process.env[k] = v; };
syncEnv();
// valeurs héritées des fichiers précédents (exploZoteroAnno : .env)
const inheritedEnv = (): Record<string, string> => Object.assign({}, ...ENV_PATHS.slice(0, -1).map(parseEnv));

// met à jour le fichier de connexion de ce serveur en conservant les commentaires et les autres variables ;
// une valeur identique à la valeur héritée n'est pas recopiée (elle suit alors les modifications du fichier commun)
function writeEnv(input: Record<string, string>) {
  const base = inheritedEnv();
  const own = parseEnv(ENV_FILE);
  const values = Object.fromEntries(Object.entries(input).filter(([k, v]) => k in own || (base[k] ?? "") !== v));
  // rien de propre à écrire : on ne crée pas de fichier vide
  if (!Object.keys(values).length && !fs.existsSync(ENV_FILE)) return;
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf-8").split("\n") : [];
  const done = new Set<string>();
  const format = (v: string) => (/[\s#"'=]/.test(v) ? JSON.stringify(v) : v);
  const out = lines.map(line => {
    const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
    if (m && m[1]! in values) {
      done.add(m[1]!);
      return `${m[1]}=${format(values[m[1]!]!)}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(values)) if (!done.has(k)) out.push(`${k}=${format(v)}`);
  fs.writeFileSync(ENV_FILE, out.join("\n").replace(/\n*$/, "\n"), "utf-8");
}

const currentConfig = () => mergeConfig(defaultWorkflowConfig, readConfigOverride());
const currentExploConfig = () => mergeConfig(defaultExploConfig, readConfigOverride(EXPLO_CONFIG_FILE));

// configuration propre à l'application de ce serveur
const currentChaoticumConfig = () => mergeConfig(defaultChaoticumConfig, readConfigOverride(CHAOTICUM_CONFIG_FILE));
const currentMailbotConfig = () => normalizeMailbotConfig(mergeConfig(defaultMailbotConfig, readConfigOverride(MAILBOT_CONFIG_FILE)));
const APP_CONFIG = ({
  paper: { current: currentConfig, defaults: defaultWorkflowConfig as any, file: CONFIG_FILE },
  explo: { current: currentExploConfig, defaults: defaultExploConfig as any, file: EXPLO_CONFIG_FILE },
  chaoticum: { current: currentChaoticumConfig, defaults: defaultChaoticumConfig as any, file: CHAOTICUM_CONFIG_FILE },
  mailbot: { current: currentMailbotConfig, defaults: defaultMailbotConfig as any, file: MAILBOT_CONFIG_FILE },
} as Record<AppName, { current: () => any; defaults: any; file: string }>)[APP];

// adresses des applications (liens entre elles) : adresse publique si définie, sinon port local
function appUrls() {
  const env = Object.assign({}, ...[".env", EXPLO_ENV_FILE, CHAOTICUM_ENV_FILE, MAILBOT_ENV_FILE].map(f => parseEnv(path.join(ROOT, f))));
  return Object.fromEntries((Object.keys(APPS) as AppName[]).map(a => {
    const d = APPS[a];
    return [a, { label: d.label, url: env[d.urlKey] || process.env[d.urlKey] || `http://127.0.0.1:${env[d.portKey] || d.defaultPort}` }];
  }));
}

// ==========================================
// Exécution du workflow (processus enfant : configuration et connexions relues à chaque lancement)
// ==========================================

// traitements secondaires d'une application (lanceur et arguments) : indexation RAG de chaoticumSeminario
const TASKS: Partial<Record<AppName, Record<string, { label: string; args: string[] }>>> = {
  chaoticum: {
    "index-diapos": { label: "Indexation des diapos", args: [path.join(APP_DIR, "src", "runners", "chaoticumIndex.ts"), "diapos"] },
    "index-bibliotheque": { label: "Indexation de la bibliothèque", args: [path.join(APP_DIR, "src", "runners", "chaoticumIndex.ts"), "bibliotheque"] },
    "index-diigo": { label: "Indexation des annotations Diigo", args: [path.join(APP_DIR, "src", "runners", "chaoticumIndex.ts"), "diigo"] },
  },
  // mail rédigé à l'initiative de mailbot (précédé d'une synchronisation) ; aussi lancé par la planification
  mailbot: {
    envoi: { label: "Synchronisation et mail planifié", args: [path.join(APP_DIR, "src", "runners", "mailbot.ts"), "envoi"] },
  },
};

interface Run {
  id: number;
  app: AppName;
  task?: string | undefined;
  status: "running" | "success" | "failed" | "stopped";
  startedAt: number;
  endedAt?: number;
  logs: string[];
  child?: ChildProcess | undefined;
}
let run: Run | null = null;
let runCounter = 0;
const listeners = new Set<http.ServerResponse>();
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

function broadcast(event: string, data: unknown) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) res.write(payload);
}

function runState() {
  return run && { id: run.id, app: run.app, task: run.task ?? null, label: run.task ? TASKS[run.app]?.[run.task]?.label ?? run.task : APPS[run.app].label, status: run.status, startedAt: run.startedAt, endedAt: run.endedAt, lines: run.logs.length };
}

function startRun(app: AppName = APP, task?: string): Run {
  const r: Run = { id: ++runCounter, app, task, status: "running", startedAt: Date.now(), logs: [] };
  run = r;
  const child = spawn(TSX, task ? TASKS[app]![task]!.args : [APPS[app].script], {
    cwd: ROOT,
    env: { ...process.env, ...readEnv(), FORCE_COLOR: "0", NO_COLOR: "1" },
  });
  r.child = child;
  let partial = "";
  const onData = (chunk: Buffer) => {
    const text = partial + stripAnsi(chunk.toString("utf-8"));
    const lines = text.split("\n");
    partial = lines.pop() ?? "";
    for (const line of lines) {
      r.logs.push(line);
      if (r.logs.length > 20000) r.logs.shift();
      broadcast("log", line);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("close", code => {
    if (partial) {
      r.logs.push(partial);
      broadcast("log", partial);
    }
    if (r.status === "running") {
      // index.ts ne quitte pas en erreur si le workflow échoue : on lit le statut dans les logs
      const failed = code !== 0 || r.logs.some(l => l.includes("❌ Le workflow a échoué"));
      r.status = failed ? "failed" : "success";
    }
    r.endedAt = Date.now();
    r.child = undefined;
    broadcast("status", runState());
  });
  broadcast("status", runState());
  return r;
}

// ==========================================
// Tests de connexion
// ==========================================

async function checkConnections() {
  const env = readEnv();
  const result: Record<string, { ok: boolean; message: string; label?: string }> = {};

  try {
    const res = await fetch(`${currentConfig().models.provider}/models`, { headers: { Authorization: `Bearer ${env.ALBERT_API_KEY}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: any = await res.json();
    result.albert = { ok: true, message: `${data.data?.length ?? 0} modèle(s) disponible(s)` };
  } catch (e) {
    result.albert = { ok: false, message: (e as Error).message };
  }

  try {
    if (!env.ZOTERO_API_KEY || !(env.ZOTERO_USER_ID || env.ZOTERO_GROUP_ID)) throw new Error("clé ou identifiant manquant");
    const collections = await new Zotero(env.ZOTERO_USER_ID ?? "", env.ZOTERO_API_KEY, env.ZOTERO_GROUP_ID || undefined).collections();
    result.zotero = { ok: true, message: `${collections.length} collection(s) dans la bibliothèque ${env.ZOTERO_GROUP_ID ? `du groupe ${env.ZOTERO_GROUP_ID}` : "personnelle"}` };
  } catch (e) {
    result.zotero = { ok: false, message: (e as Error).message };
  }

  try {
    if (!env.OMKS_API_URL) throw new Error("URL manquante");
    if (!env.OMKS_KEY_IDENTITY || !env.OMKS_KEY_CREDENTIAL) throw new Error("clé d'API incomplète (identité et secret requis)");
    const omk = new Omk({ api: env.OMKS_API_URL, ident: env.OMKS_KEY_IDENTITY, key: env.OMKS_KEY_CREDENTIAL, vocabs: [] });
    const vocabs = await omk.request(omk.url("vocabularies", { per_page: 100 }));
    const prefixes = vocabs.map((v: any) => v["o:prefix"]);
    const missing = currentConfig().omeka.vocabs.filter(v => !prefixes.includes(v));

    // Vérification de la clé sans aucun effet : Omeka ignore une clé invalide en lecture (requête traitée comme
    // anonyme), on demande donc la modification d'un item qui ne peut pas exister. Omeka contrôle les droits avant
    // de chercher l'item : 403 = clé refusée ou droits insuffisants, 404 = clé valide avec droit d'écriture.
    let keyStatus = "";
    try {
      await omk.request(omk.url("items/2147483647"), "PATCH", {});
      keyStatus = "clé valide";
    } catch (e) {
      const msg = (e as Error).message;
      if (/ : 404 /.test(msg)) keyStatus = "clé valide, droits d'écriture";
      else if (/ : 403 /.test(msg)) {
        throw new Error("clé d'API refusée ou droits insuffisants : vérifier l'identité et le secret de la clé, et que son utilisateur a au moins le rôle Auteur");
      } else throw e;
    }
    result.omeka = {
      ok: missing.length === 0,
      message: missing.length
        ? `${keyStatus} ; vocabulaire(s) manquant(s) : ${missing.join(", ")}`
        : `${keyStatus} ; vocabulaires : ${prefixes.join(", ")}`,
    };
  } catch (e) {
    result.omeka = { ok: false, message: (e as Error).message };
  }

  // mailbot : lecture des deux boîtes (messages avec les adresses suivies) et authentification SMTP, sans envoi
  if (APP === "mailbot") {
    const mc = currentMailbotConfig();
    for (const p of mc.profiles) {
      const label = `Boîte historique « ${p.id} » (IMAP)`;
      try { result[`imapHistory-${p.id}`] = { ok: true, label, message: await checkImap(env, historyBox(p.id), addressList(p.recipients), p.folders, historyRange(p)) }; }
      catch (e) { result[`imapHistory-${p.id}`] = { ok: false, label, message: (e as Error).message }; }
    }
    try { result.imapBot = { ok: true, message: await checkImap(env, "bot", addressList([...mc.bot.allowed, ...mc.bot.group]), mc.bot.folders) }; }
    catch (e) { result.imapBot = { ok: false, message: (e as Error).message }; }
    try { result.smtp = { ok: true, message: await checkSmtp(env) }; }
    catch (e) { result.smtp = { ok: false, message: (e as Error).message }; }
  }
  return result;
}

// ==========================================
// Appels traités : historique local + configurations d'exécution enregistrées dans Omeka S
// ==========================================

// clé d'un appel : lien, sinon fichier, sinon empreinte du texte
const cfpKey = (input: any) =>
  input?.cfpUrl || input?.cfpFile || `texte:${crypto.createHash("sha1").update(String(input?.cfpText ?? "")).digest("hex").slice(0, 12)}`;

async function omekaRuns(): Promise<{ runs: HistoryEntry[]; error?: string }> {
  const env = readEnv();
  if (!env.OMKS_API_URL) return { runs: [], error: "Omeka S non configuré" };
  try {
    const omk = new Omk({ api: env.OMKS_API_URL, ident: env.OMKS_KEY_IDENTITY ?? "", key: env.OMKS_KEY_CREDENTIAL ?? "", vocabs: [] });
    const items = await omk.getAllItems("property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=Configuration de workflow&sort_by=created&sort_order=desc");
    const val = (it: any, t: string) => it[t]?.[0]?.["@value"] ?? null;
    // items des appels à propositions (identifiant = lien ou empreinte) : titre et item de l'appel
    const aapItems = await omk.getAllItems("property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=Appel à propositions");
    const aapByIdentifier = new Map(aapItems.map((it: any) => [val(it, "dcterms:identifier"), { title: it["o:title"] ?? null, itemId: it["o:id"] }]));
    const runs: HistoryEntry[] = [];
    for (const it of items) {
      let config: any = {};
      try { config = JSON.parse(val(it, "dcterms:description") ?? "{}"); } catch { /* description illisible */ }
      if (!config.input) continue;
      // les analyses d'exploZoteroAnno ont leur propre liste (onglet Analyses de cette application)
      if (config.workflowId && config.workflowId !== defaultWorkflowConfig.workflowId) continue;
      let data: any = null;
      try { data = JSON.parse(val(it, "curation:data") ?? "null"); } catch { /* pas de consommation */ }
      const tokens = data?.tokens ?? null;
      runs.push({
        runId: val(it, "dcterms:identifier") ?? `omeka-${it["o:id"]}`,
        startedAt: val(it, "curation:dateStart") ?? val(it, "dcterms:date") ?? it["o:created"]?.["@value"],
        endedAt: val(it, "curation:dateEnd") ?? "",
        status: val(it, "curation:status") ?? "inconnu",
        input: config.input,
        aap: { ...(aapByIdentifier.get(config.input.cfpUrl) ?? { title: null, itemId: null }), url: config.input.cfpUrl || null },
        collectionItemId: it["dcterms:isPartOf"]?.[0]?.value_resource_id ?? null,
        configItemId: it["o:id"],
        proposalTitle: null,
        tokens,
        impact: data?.impact ?? null,
      });
    }
    return { runs };
  } catch (e) {
    return { runs: [], error: (e as Error).message };
  }
}

async function history() {
  const [local, omeka] = await Promise.all([readHistory(), omekaRuns()]);
  // fusion par identifiant d'exécution : l'historique local est plus complet (titre de l'appel, proposition)
  const byRun = new Map<string, HistoryEntry & { source: string }>();
  for (const r of omeka.runs) byRun.set(r.runId, { ...r, source: "omeka" });
  for (const r of local) byRun.set(r.runId, { ...byRun.get(r.runId), ...r, tokens: r.tokens ?? byRun.get(r.runId)?.tokens ?? null, impact: r.impact ?? byRun.get(r.runId)?.impact ?? null, source: byRun.has(r.runId) ? "local+omeka" : "local" });

  const omekaAdmin = readEnv().OMKS_API_URL?.replace(/\/api\/?$/, "/admin/item/") ?? "";
  const calls = new Map<string, any>();
  for (const r of [...byRun.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))) {
    const key = cfpKey(r.input);
    if (!calls.has(key)) {
      calls.set(key, {
        key,
        title: (r.aap?.title && r.aap.title.length >= 12 && /\p{L}{3}/u.test(r.aap.title) ? r.aap.title : null) || r.input.cfpUrl || r.input.cfpFile || String(r.input.cfpText ?? "").slice(0, 120),
        url: r.input.cfpUrl || null,
        file: r.input.cfpFile || null,
        fileExists: r.input.cfpFile ? fs.existsSync(path.resolve(ROOT, r.input.cfpFile)) : null,
        aapItemId: r.aap?.itemId ?? null,
        runs: [],
      });
    }
    const call = calls.get(key);
    if (!call.aapItemId && r.aap?.itemId) call.aapItemId = r.aap.itemId;
    // titre enregistré exploitable (les premiers appels ont parfois « 1 » ou « Call for Papers »), sinon le lien
    const goodTitle = (t: string | null | undefined) => !!t && t.length >= 12 && /\p{L}{3}/u.test(t);
    if (!goodTitle(call.title) && goodTitle(r.aap?.title)) call.title = r.aap!.title;
    call.runs.push(r);
  }
  return { calls: [...calls.values()], omekaAdmin, omekaError: omeka.error ?? null };
}

// suppression d'un appel traité : items de configuration de ses exécutions et item de l'appel (avec leurs médias :
// rapports, AttenduAPP, PropAPP…) dans Omeka S si demandé, puis ses entrées de l'historique local.
// Omeka S d'abord, pour ne rien retirer de l'historique si la suppression y échoue ; concepts et annotations sont conservés.
async function deleteCall(key: string, withOmeka: boolean) {
  if (!key || key.length > 2000) throw new Error("Appel invalide");
  if (run?.status === "running") throw new Error("Un traitement est en cours : attendre sa fin avant de supprimer un appel.");
  const { calls } = await history();
  const call = calls.find(c => c.key === key);
  if (!call) throw new Error("Appel introuvable dans la liste des appels traités");
  const runIds: string[] = call.runs.map((r: HistoryEntry) => r.runId);
  const deleted: number[] = [];
  if (withOmeka) {
    const omk = await serverOmk();
    const val = (it: any, t: string) => it?.[t]?.[0]?.["@value"] ?? null;
    // seulement des items de configuration de l'Atelier d'articles (vérifiés avant suppression)
    for (const id of new Set(call.runs.map((r: HistoryEntry) => r.configItemId).filter(Boolean) as number[])) {
      const it = await omk.getItem(id).catch(() => null);
      if (!it || val(it, "dcterms:type") !== "Configuration de workflow") continue;
      let wf: string | undefined;
      try { wf = JSON.parse(val(it, "dcterms:description") ?? "{}").workflowId; } catch { /* description illisible */ }
      if (wf && wf !== defaultWorkflowConfig.workflowId) continue;
      await omk.deleteResource(id);
      deleted.push(id);
    }
    // l'item de l'appel, s'il n'est pas partagé avec un autre appel de la liste
    const shared = calls.some(c => c.key !== key && c.aapItemId === call.aapItemId);
    if (call.aapItemId && !shared) {
      const it = await omk.getItem(call.aapItemId).catch(() => null);
      if (it?.["dcterms:type"]?.some((v: any) => v["@value"] === "Appel à propositions")) {
        await omk.deleteResource(call.aapItemId);
        deleted.push(call.aapItemId);
      }
    }
  }
  const local = await removeHistory(runIds);
  return { runs: runIds.length, local, omekaItems: deleted };
}

// ==========================================
// RAG Albert (exploZoteroAnno) : clients construits avec les connexions de ce serveur
// ==========================================

async function serverOmk() {
  const env = readEnv();
  if (!env.OMKS_API_URL || !env.OMKS_KEY_IDENTITY || !env.OMKS_KEY_CREDENTIAL) throw new Error("Connexion Omeka S incomplète (page Paramètres)");
  const omk = new Omk({ api: env.OMKS_API_URL, ident: env.OMKS_KEY_IDENTITY, key: env.OMKS_KEY_CREDENTIAL, vocabs: currentConfig().omeka.vocabs });
  await omk.init();
  return omk;
}
const serverAlbert = () => new Albert(currentConfig().models.provider, readEnv().ALBERT_API_KEY ?? "");
async function zoteroCollection(key: string) {
  const env = readEnv();
  const c = await new Zotero(env.ZOTERO_USER_ID ?? "", env.ZOTERO_API_KEY ?? "", env.ZOTERO_GROUP_ID || undefined).collection(key);
  return { key, name: String(c?.data?.name ?? key) };
}
// réponses récentes, en attente d'un éventuel enregistrement dans Omeka S
const ragAnswers = new Map<string, RagAnswer>();

// fichiers produits par exploZoteroAnno
const EXPLO_FILES = [
  { name: "rapport_explo.md", title: "Rapport" },
  { name: "themes_discussion.md", title: "Thèmes de discussion" },
  { name: "reseau_collaborations.html", title: "Réseau des collaborations" },
  { name: "guide_annotation.md", title: "Guide d'annotation" },
  { name: "participation.json", title: "Participation (données)" },
  { name: "collaborations.json", title: "Collaborations (données)" },
  { name: "rag_indexation.json", title: "Indexation RAG Albert (données)" },
];
const validRunId = (id: string) => /^[\w-]{1,80}$/.test(id);
// dossier de la dernière analyse (outputDir) ou archive d'une analyse (outputDir/analyses/<run>)
const exploDir = (runId?: string | null) => path.join(ROOT, currentExploConfig().outputDir, ...(runId ? [RUNS_DIR, runId] : []));

function localExploFiles(runId?: string | null) {
  const dir = exploDir(runId);
  return EXPLO_FILES
    .map(f => {
      const full = path.join(dir, f.name);
      return fs.existsSync(full) ? { ...f, size: fs.statSync(full).size, mtime: fs.statSync(full).mtimeMs } : null;
    })
    .filter(Boolean) as { name: string; title: string; size: number; mtime: number }[];
}

// ==========================================
// Analyses déjà effectuées (exploZoteroAnno) : archive locale + configurations d'exécution dans Omeka S
// ==========================================

interface ExploRun {
  runId: string;
  status: string;
  startedAt: string;
  endedAt: string;
  collection: { key: string; name: string | null };
  configItemId: number | null;
  tokens: any;
  impact: any;
  totals: any;
  // réglages de l'analyse (grille, analyse, thèmes) pour les reprendre
  config: any;
  source: string;
}
const runSettings = (c: any) => (c ? { grid: c.grid, tension: c.tension, analysis: c.analysis, themes: c.themes } : null);

function localExploRuns(): ExploRun[] {
  const dir = path.join(ROOT, currentExploConfig().outputDir, RUNS_DIR);
  if (!fs.existsSync(dir)) return [];
  const runs: ExploRun[] = [];
  for (const id of fs.readdirSync(dir)) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, id, "analyse.json"), "utf-8"));
      runs.push({ runId: m.runId ?? id, status: m.status, startedAt: m.startedAt, endedAt: m.endedAt, collection: m.collection, configItemId: m.configItemId ?? null, tokens: m.tokens ?? null, impact: m.impact ?? null, totals: m.totals ?? null, config: runSettings(m.config), source: "local" });
    } catch { /* dossier sans description : ignoré */ }
  }
  return runs;
}

async function omekaExploRuns(): Promise<{ runs: ExploRun[]; error?: string }> {
  const env = readEnv();
  if (!env.OMKS_API_URL) return { runs: [], error: "Omeka S non configuré" };
  try {
    const omk = new Omk({ api: env.OMKS_API_URL, ident: env.OMKS_KEY_IDENTITY ?? "", key: env.OMKS_KEY_CREDENTIAL ?? "", vocabs: [] });
    const items = await omk.getAllItems("property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=Configuration de workflow&sort_by=created&sort_order=desc");
    const val = (it: any, t: string) => it[t]?.[0]?.["@value"] ?? null;
    const runs: ExploRun[] = [];
    for (const it of items) {
      let config: any = {};
      try { config = JSON.parse(val(it, "dcterms:description") ?? "{}"); } catch { /* description illisible */ }
      if (config.workflowId !== defaultExploConfig.workflowId || !config.input?.zoteroCollection) continue;
      let data: any = null;
      try { data = JSON.parse(val(it, "curation:data") ?? "null"); } catch { /* pas de consommation */ }
      runs.push({
        runId: val(it, "dcterms:identifier") ?? `omeka-${it["o:id"]}`,
        status: val(it, "curation:status") ?? "inconnu",
        startedAt: val(it, "curation:dateStart") ?? val(it, "dcterms:date") ?? it["o:created"]?.["@value"],
        endedAt: val(it, "curation:dateEnd") ?? "",
        collection: { key: config.input.zoteroCollection, name: config.collectionName ?? null },
        configItemId: it["o:id"],
        tokens: data?.tokens ?? null,
        impact: data?.impact ?? null,
        totals: null,
        config: runSettings(config),
        source: "omeka",
      });
    }
    return { runs };
  } catch (e) {
    return { runs: [], error: (e as Error).message };
  }
}

async function exploRuns() {
  const [local, omeka] = [localExploRuns(), await omekaExploRuns()];
  // l'archive locale est plus complète (nom de la collection, totaux) ; Omeka apporte les analyses faites ailleurs
  const byRun = new Map<string, ExploRun>();
  for (const r of omeka.runs) byRun.set(r.runId, r);
  for (const r of local) {
    const o = byRun.get(r.runId);
    byRun.set(r.runId, { ...o, ...r, configItemId: r.configItemId ?? o?.configItemId ?? null, source: o ? "local+omeka" : "local" });
  }
  return {
    runs: [...byRun.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))),
    omekaAdmin: readEnv().OMKS_API_URL?.replace(/\/api\/?$/, "/admin/item/") ?? "",
    omekaError: omeka.error ?? null,
  };
}

// médias d'une analyse dans Omeka S : nom du fichier (fin de dcterms:identifier « <run>/<fichier> ») → adresse du fichier
const omekaRunMedia = new Map<string, Map<string, string>>();
async function omekaExploFiles(runId: string) {
  if (!omekaRunMedia.has(runId)) {
    const omk = await serverOmk();
    const item = (await omk.searchItemsByProp("dcterms:identifier", runId))[0];
    if (!item) throw new Error(`Analyse ${runId} introuvable (ni archive locale, ni configuration dans Omeka S)`);
    const files = new Map<string, string>();
    for (const m of await omk.request(omk.url("media", { item_id: item["o:id"], per_page: 100 }))) {
      const name = path.basename(String(m["dcterms:identifier"]?.[0]?.["@value"] ?? ""));
      if (EXPLO_FILES.some(f => f.name === name) && m["o:original_url"]) files.set(name, m["o:original_url"]);
    }
    omekaRunMedia.set(runId, files);
  }
  return omekaRunMedia.get(runId)!;
}

// suppression d'une analyse : item de configuration dans Omeka S (avec ses médias), puis archive locale ;
// Omeka S d'abord, pour ne rien supprimer si la suppression y échoue
async function deleteExploRun(runId: string, withOmeka: boolean) {
  if (!validRunId(runId)) throw new Error("Identifiant d'analyse invalide");
  const dir = exploDir(runId);
  const local = fs.existsSync(dir);
  let omekaItem: number | null = null;
  if (withOmeka) {
    const omk = await serverOmk();
    // seulement un item de configuration d'exploZoteroAnno portant cet identifiant d'analyse
    const item = (await omk.searchItemsByProp("dcterms:identifier", runId)).find((it: any) => {
      try { return JSON.parse(it["dcterms:description"]?.[0]?.["@value"] ?? "{}").workflowId === defaultExploConfig.workflowId; } catch { return false; }
    });
    if (item) { await omk.deleteResource(item["o:id"]); omekaItem = item["o:id"]; }
    omekaRunMedia.delete(runId);
  }
  if (local) fs.rmSync(dir, { recursive: true, force: true });
  if (!local && !omekaItem) throw new Error(`Analyse ${runId} introuvable${withOmeka ? "" : " dans l'archive locale"}`);
  return { local, omekaItem };
}

// fichiers d'une analyse : dernière analyse (sans run), archive locale, sinon médias Omeka S
async function exploResultFiles(runId?: string | null) {
  if (!runId) return localExploFiles();
  if (!validRunId(runId)) throw new Error("Identifiant d'analyse invalide");
  if (fs.existsSync(exploDir(runId))) return localExploFiles(runId);
  const media = await omekaExploFiles(runId);
  return EXPLO_FILES.filter(f => media.has(f.name)).map(f => ({ ...f, size: null, mtime: null, omeka: true }));
}

async function readExploFile(name: string, runId?: string | null): Promise<Buffer> {
  if (!EXPLO_FILES.some(f => f.name === name)) throw new Error("Fichier inconnu");
  if (runId && !validRunId(runId)) throw new Error("Identifiant d'analyse invalide");
  const local = path.join(exploDir(runId), name);
  if (fs.existsSync(local)) return fs.readFileSync(local);
  if (!runId) throw new Error("Fichier inconnu");
  const url = (await omekaExploFiles(runId)).get(name);
  if (!url) throw new Error("Fichier absent de cette analyse");
  const r = await fetch(containerUrl(url));
  if (!r.ok) throw new Error(`Omeka S ${r.status} sur le fichier de l'analyse`);
  return Buffer.from(await r.arrayBuffer());
}

// ==========================================
// Page publique des analyses : seulement les résultats et les réglages (ni coût détaillé, ni liens d'administration)
// ==========================================

// liste des analyses gardée une minute : la page publique ne doit pas interroger Omeka S à chaque visite
let publicRunsCache: { at: number; runs: ExploRun[] } | null = null;
async function publicRuns() {
  if (!publicRunsCache || Date.now() - publicRunsCache.at > 60_000) publicRunsCache = { at: Date.now(), runs: (await exploRuns()).runs };
  return publicRunsCache.runs;
}
async function findPublicRun(runId: string) {
  if (!validRunId(runId)) throw new Error("Identifiant d'analyse invalide");
  let r = (await publicRuns()).find(x => x.runId === runId);
  // analyse terminée depuis la mise en cache
  if (!r) { publicRunsCache = null; r = (await publicRuns()).find(x => x.runId === runId); }
  // seules les analyses réussies sont publiées
  if (!r || r.status !== "success") throw new Error("Analyse introuvable");
  return r;
}
const publicRunSummary = (r: ExploRun) => ({
  runId: r.runId, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt,
  collection: { key: r.collection?.key, name: r.collection?.name ?? null }, totals: r.totals ?? null,
  impact: r.impact ? { energyWh: r.impact.energyWh, co2g: r.impact.co2g ?? null } : null,
});
// adresse web d'une collection (zotero.org) et visibilité de sa bibliothèque, gardées une heure ; null si introuvable
// (collection d'une autre bibliothèque que celle des Paramètres, Zotero indisponible)
type ZoteroLink = { url: string; name: string | null; library: string | null; visibility: "public" | "members" | "personal" } | null;
const zoteroLinks = new Map<string, { at: number; link: ZoteroLink }>();
async function zoteroCollectionLink(key: string): Promise<ZoteroLink> {
  const cached = zoteroLinks.get(key);
  if (cached && Date.now() - cached.at < 3_600_000) return cached.link;
  let link: ZoteroLink = null;
  try {
    const env = readEnv();
    if (!env.ZOTERO_API_KEY || !/^[A-Z0-9]{8}$/.test(key)) throw new Error("clé ou collection invalide");
    const c: any = await new Zotero(env.ZOTERO_USER_ID ?? "", env.ZOTERO_API_KEY, env.ZOTERO_GROUP_ID || undefined).collection(key);
    const url = c?.links?.alternate?.href;
    if (typeof url === "string" && url.startsWith("https://www.zotero.org/")) {
      let visibility: "public" | "members" | "personal" = "personal";
      if (c.library?.type === "group") {
        // groupe : bibliothèque lisible par tous (libraryReading = all) ou par ses seuls membres
        const g: any = await (await fetch(`https://api.zotero.org/groups/${c.library.id}`, { headers: { "Zotero-API-Key": env.ZOTERO_API_KEY, "Zotero-API-Version": "3" } })).json();
        visibility = g?.data?.libraryReading === "all" ? "public" : "members";
      }
      link = { url, name: c.data?.name ?? null, library: c.library?.name ?? null, visibility };
    }
  } catch (e) { console.warn("⚠️ Lien de la collection Zotero indisponible :", (e as Error).message); }
  zoteroLinks.set(key, { at: Date.now(), link });
  return link;
}

async function publicRunDetail(runId: string) {
  const r = await findPublicRun(runId);
  // grille de l'analyse ; analyses antérieures sans réglages archivés : grille reprise des données de participation
  let grid = r.config?.grid ?? null;
  if (!grid) {
    try { grid = { title: "Grille de couleurs", introduction: "", positions: JSON.parse((await readExploFile("participation.json", runId)).toString("utf-8")).grid, tolerance: null }; }
    catch { /* pas de données de participation */ }
  }
  const tension = mergeConfig(defaultExploConfig.tension, r.config?.tension ?? {});
  const zotero = r.collection?.key ? await zoteroCollectionLink(r.collection.key) : null;
  const summary = publicRunSummary(r);
  // analyses relues d'Omeka S sans nom de collection : nom actuel de la collection dans Zotero
  if (!summary.collection.name && zotero?.name) summary.collection.name = zotero.name;
  return {
    ...summary,
    zotero,
    grid,
    tension: grid?.positions?.length ? tensionMatrix({ positions: grid.positions, tolerance: grid.tolerance ?? defaultExploConfig.grid.tolerance }, tension) : null,
    analysis: r.config?.analysis ? { unitSimilarity: r.config.analysis.unitSimilarity, minPassagesForKappa: r.config.analysis.minPassagesForKappa, mergeDuplicates: r.config.analysis.mergeDuplicates } : null,
    files: (await exploResultFiles(runId).catch(() => [])).map((f: any) => ({ name: f.name, title: f.title })),
  };
}
// questions RAG publiques : quotas en mémoire, par visiteur (heure glissante) et pour tous (jour glissant)
const publicRagHits = new Map<string, number[]>();
let publicRagDay: number[] = [];
// adresse du visiteur : dernière entrée de X-Forwarded-For (ajoutée par le proxy, les précédentes viennent du client)
function clientIp(req: http.IncomingMessage) {
  const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",").map(s => s.trim()).filter(Boolean);
  return fwd[fwd.length - 1] || req.socket.remoteAddress || "inconnu";
}
// null si la question est acceptée (et comptée), sinon le message de refus
function takePublicRagQuota(ip: string, perHour: number, perDay: number): string | null {
  const now = Date.now();
  publicRagDay = publicRagDay.filter(t => now - t < 86_400_000);
  if (publicRagDay.length >= perDay) return "Nombre maximum de questions atteint pour aujourd'hui : réessayer demain.";
  const hits = (publicRagHits.get(ip) ?? []).filter(t => now - t < 3_600_000);
  if (hits.length >= perHour) {
    const wait = Math.ceil((3_600_000 - (now - hits[0]!)) / 60_000);
    return `Limite de ${perHour} questions par heure atteinte : réessayer dans ${wait} min.`;
  }
  hits.push(now); publicRagHits.set(ip, hits); publicRagDay.push(now);
  // visiteurs inactifs depuis plus d'une heure oubliés
  if (publicRagHits.size > 5000) for (const [k, v] of publicRagHits) if (!v.some(t => now - t < 3_600_000)) publicRagHits.delete(k);
  return null;
}
const sendModule = (res: http.ServerResponse, name: string) => {
  res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
  res.end(fs.readFileSync(path.join(PUBLIC_DIR, name)));
};

// ==========================================
// Résultats
// ==========================================

function resultFiles() {
  const config = currentConfig();
  const files = [
    { name: config.proposal.proposalFile, title: "PropAPP – Proposition d'article" },
    { name: config.proposal.expectationsFile, title: "AttenduAPP – Attendus de l'appel" },
    { name: "rapport_traitement.md", title: "Rapport de traitement" },
    { name: config.proposal.bibtexFile, title: "Références BibTeX" },
    { name: "relecture_article.md", title: "Relecture épistémologique" },
    { name: "visualisation_graphe.html", title: "Graphe de concepts (sigma.js)" },
    { name: config.kappa.csvPath, title: "Désaccords d'annotation entre juges" },
  ];
  return files
    .map(f => {
      const full = path.resolve(ROOT, config.outputDir, f.name);
      return fs.existsSync(full) ? { ...f, size: fs.statSync(full).size, mtime: fs.statSync(full).mtimeMs } : null;
    })
    .filter(Boolean);
}

// ==========================================
// Serveur HTTP
// ==========================================

function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2_000_000) throw new Error("Requête trop volumineuse");
  }
  return body ? JSON.parse(body) : {};
}

// textes par défaut d'un agent ; ceux de l'assistant RAG sont les instructions de la configuration RAG de exploZoteroAnno
function agentDefaults(id: string): AgentInfo {
  const a = AGENTS[id]!;
  return id === "rag-assistant" ? { ...a, instructions: currentExploConfig().rag.system } : a;
}

const routes: Record<string, (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => Promise<void> | void> = {
  "GET /": (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, APP_DEF.page)));
  },

  // page des paramètres de connexion (commune aux deux applications, connexions du serveur qui la sert)
  "GET /parametres": (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, "settings.html")));
  },

  // ==========================================
  // Workflow de l'application : diagramme des étapes et agents, textes des agents (agents.config.json)
  // ==========================================
  "GET /api/workflow": (_req, res) => {
    const diagram = DIAGRAMS[APP as keyof typeof DIAGRAMS];
    if (!diagram) return sendJson(res, 404, { error: "Pas de workflow pour cette application" });
    const ids = [...new Set([...diagram.stages.flat(), ...diagram.outside].flatMap(s => s.agents ?? []))];
    const overrides = readAgentOverrides();
    const wf = currentConfig();
    const chao = APP === "chaoticum" ? currentChaoticumConfig() : null;
    const mail = APP === "mailbot" ? currentMailbotConfig() : null;
    const allModels = { analytique: chao?.models.analytics ?? mail?.models.analytics ?? wf.models.analytics, rapide: wf.models.fast, vision: chao?.models.vision ?? wf.models.fast };
    // modèles utilisés par les agents et les étapes de ce workflow
    const roles = new Set([...ids.map(id => AGENTS[id]!.model), ...[...diagram.stages.flat(), ...diagram.outside].flatMap(s => (s.model ? [s.model] : []))]);
    const models = Object.fromEntries(Object.entries(allModels).filter(([role]) => roles.has(role as keyof typeof allModels)));
    // modèle par défaut d'un agent : celui de son rôle (l'analyse des images Diigo a son propre modèle de vision)
    const defaultModel = (id: string) => (id === "image-describer-agent" && chao?.diigo.visionModel) || allModels[AGENTS[id]!.model];
    // coût estimé : consommation des exécutions passées (historique et rapports), sinon estimation par défaut
    const runs = usageRuns(path.join(ROOT, "resultats"));
    const workflowAgents = new Set(diagram.stages.flat().flatMap(s => s.agents ?? []));
    sendJson(res, 200, {
      ...diagram,
      models,
      configFile: path.relative(ROOT, AGENTS_CONFIG_FILE),
      costs: wf.costs,
      // traitements sans agent d'une exécution du workflow (extraction, vectorisation…) : consommation moyenne
      other: otherUsage(runs, APP, src => Object.values(AGENTS).some(a => usageMatcher(a.usageTag, a.legacyUsage)(src))),
      agents: Object.fromEntries(ids.map(id => {
        const a = agentDefaults(id);
        const o = overrides[id] ?? {};
        return [id, {
          ...a, defaults: { instructions: a.instructions, prompt: a.prompt, model: defaultModel(id) },
          instructions: o.instructions || a.instructions, prompt: a.prompt === undefined ? undefined : o.prompt || a.prompt,
          modelId: o.model || defaultModel(id), inWorkflow: workflowAgents.has(id),
          usage: agentEstimate(runs, usageMatcher(a.usageTag, a.legacyUsage), a.estimate),
          modified: !!(o.instructions || o.prompt || o.model),
        }];
      })),
    });
  },

  // enregistre les textes et le modèle d'un agent ({ id, instructions, prompt, model }) ; reset:true rétablit ceux par défaut
  "POST /api/workflow/agent": async (req, res) => {
    const { id, instructions, prompt, model, reset } = await readBody(req);
    if (!AGENTS[id]) return sendJson(res, 404, { error: `Agent inconnu : ${id}` });
    const a = agentDefaults(id);
    const chao = APP === "chaoticum" ? currentChaoticumConfig() : null;
    const wf = currentConfig();
    const mail = APP === "mailbot" ? currentMailbotConfig() : null;
    const roleModel = { analytique: chao?.models.analytics ?? mail?.models.analytics ?? wf.models.analytics, rapide: wf.models.fast, vision: chao?.models.vision ?? wf.models.fast }[a.model];
    const defModel = (id === "image-describer-agent" && chao?.diigo.visionModel) || roleModel;
    const kept = writeAgentOverride(id, reset ? {} : { instructions, prompt, model: String(model ?? "").trim() || undefined }, { instructions: a.instructions, prompt: a.prompt, model: defModel });
    sendJson(res, 200, { ok: true, modified: Object.keys(kept).length > 0 });
  },

  // grille de couleurs d'exploZoteroAnno (reprise comme grille d'annotation des séances de chaoticumSeminario)
  "GET /api/chaoticum/explo-grid": (_req, res) => sendJson(res, 200, { grid: currentExploConfig().grid.positions }),

  // module du diagramme (partagé par les pages des trois applications)
  "GET /workflowDiagram.js": (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, "workflowDiagram.js")));
  },

  // application de ce serveur et adresses des deux applications
  "GET /api/apps": (_req, res) => sendJson(res, 200, { current: APP, apps: appUrls(), envFiles: APP_DEF.envFiles }),

  "GET /api/settings": (_req, res) => {
    const env = readEnv();
    const own = parseEnv(ENV_FILE);
    sendJson(res, 200, {
      // inherited : valeur reprise du fichier commun (.env) et non définie dans le fichier de ce serveur
      env: envFields().map(f => ({ ...f, value: f.secret ? "" : env[f.key] ?? "", isSet: !!env[f.key], inherited: ENV_PATHS.length > 1 && !(f.key in own) && !!env[f.key] })),
      envFile: path.relative(ROOT, ENV_FILE),
      config: APP_CONFIG.current(),
      defaults: APP_CONFIG.defaults,
      configFile: path.relative(ROOT, APP_CONFIG.file),
    });
  },

  "POST /api/settings": async (req, res) => {
    const { env = {}, config } = await readBody(req);
    // un secret laissé vide n'est pas modifié ; clear:true l'efface
    const values: Record<string, string> = {};
    for (const f of envFields()) {
      const v = env[f.key];
      if (v === undefined) continue;
      if (f.secret && v.value === "" && !v.clear) continue;
      values[f.key] = String(v.value ?? "").trim();
    }
    writeEnv(values);
    syncEnv();
    const saved = config ? writeConfigOverride(APP_CONFIG.defaults, config, APP_CONFIG.file) : undefined;
    sendJson(res, 200, { ok: true, override: saved });
  },

  // import du fichier de l'appel à propositions (enregistré depuis un navigateur quand le site bloque les robots)
  "POST /api/cfp-file": async (req, res, url) => {
    const name = path.basename(url.searchParams.get("name") ?? "appel").replace(/[^\w.\-]+/g, "_");
    if (!/\.(pdf|html?|txt|md|docx|odt)$/i.test(name)) return sendJson(res, 400, { error: "Formats acceptés : PDF, HTML, TXT, MD, DOCX, ODT." });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 50_000_000) return sendJson(res, 413, { error: "Fichier trop volumineux (50 Mo maximum)." });
      chunks.push(chunk);
    }
    const dir = path.join(ROOT, "aap");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), Buffer.concat(chunks));
    sendJson(res, 200, { path: `aap/${name}` });
  },

  "POST /api/check": async (_req, res) => sendJson(res, 200, await checkConnections()),

  "GET /api/zotero/collections": async (_req, res) => {
    const env = readEnv();
    try {
      const zotero = new Zotero(env.ZOTERO_USER_ID ?? "", env.ZOTERO_API_KEY ?? "", env.ZOTERO_GROUP_ID || undefined);
      const collections = (await zotero.collections()).map((c: any) => ({
        key: c.key, name: c.data.name, parent: c.data.parentCollection || null, items: c.meta?.numItems ?? null,
      }));
      sendJson(res, 200, collections);
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message });
    }
  },

  // collections d'une bibliothèque en cours de saisie (valeurs du formulaire non encore enregistrées) :
  // identifiant utilisateur, groupe, et clé si une nouvelle clé a été tapée ; sinon valeurs enregistrées
  "POST /api/zotero/collections": async (req, res) => {
    const env = readEnv();
    const body = await readBody(req);
    const userId = String(body.userId ?? env.ZOTERO_USER_ID ?? "").trim();
    const groupId = String(body.groupId ?? env.ZOTERO_GROUP_ID ?? "").trim();
    const apiKey = String(body.apiKey || env.ZOTERO_API_KEY || "").trim();
    const library = groupId ? `du groupe ${groupId}` : userId ? `personnelle (utilisateur ${userId})` : "";
    try {
      if (!apiKey || !(userId || groupId)) throw new Error("clé ou identifiant Zotero manquant");
      const zotero = new Zotero(userId, apiKey, groupId || undefined);
      const collections = (await zotero.collections()).map((c: any) => ({
        key: c.key, name: c.data.name, parent: c.data.parentCollection || null, items: c.meta?.numItems ?? null,
      }));
      sendJson(res, 200, { collections, library });
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message, library });
    }
  },

  "GET /api/albert/models": async (_req, res) => {
    const env = readEnv();
    try {
      const r = await fetch(`${currentConfig().models.provider}/models`, { headers: { Authorization: `Bearer ${env.ALBERT_API_KEY}` } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data: any = await r.json();
      sendJson(res, 200, (data.data ?? []).map((m: any) => ({ id: m.id, type: m.type ?? null })));
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message });
    }
  },

  "POST /api/run": (_req, res, url) => {
    const app = url.searchParams.get("app") ?? APP;
    if (app !== APP) return sendJson(res, 400, { error: `Ce serveur lance ${APP_DEF.label} ; ${APPS[app as AppName]?.label ?? app} a son propre serveur.` });
    if (run?.status === "running") return sendJson(res, 409, { error: "Un traitement est déjà en cours." });
    const task = url.searchParams.get("task") ?? undefined;
    if (task && !TASKS[APP]?.[task]) return sendJson(res, 400, { error: `Traitement inconnu : ${task}` });
    startRun(APP, task);
    sendJson(res, 200, runState());
  },

  // ==========================================
  // Application exploZoteroAnno
  // ==========================================
  // ancienne adresse de l'application (servie par le serveur de l'Atelier) : renvoi vers le serveur dédié
  "GET /explo": (_req, res) => {
    res.writeHead(302, { Location: APP === "explo" ? "/" : appUrls().explo!.url });
    res.end();
  },

  "GET /api/explo/settings": (_req, res) => {
    sendJson(res, 200, { config: currentExploConfig(), defaults: defaultExploConfig, configFile: path.relative(ROOT, EXPLO_CONFIG_FILE) });
  },

  "POST /api/explo/settings": async (req, res) => {
    const { config } = await readBody(req);
    sendJson(res, 200, { ok: true, override: writeConfigOverride(defaultExploConfig, config, EXPLO_CONFIG_FILE) });
  },

  // guide d'annotation à partir de la grille (enregistrée ou en cours d'édition)
  "POST /api/explo/guide": async (req, res) => {
    const { config, collectionName } = await readBody(req);
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(buildGuide(mergeConfig(defaultExploConfig, config ?? {}), collectionName));
  },

  // tensions entre les significations de la grille (réglages enregistrés ou en cours d'édition)
  "POST /api/explo/tension": async (req, res) => {
    const { config } = await readBody(req);
    const c = mergeConfig(defaultExploConfig, config ?? {});
    sendJson(res, 200, tensionMatrix({ positions: c.grid.positions, tolerance: c.grid.tolerance }, c.tension));
  },

  // graphe d3.js (module partagé avec la page autonome du réseau)
  "GET /forceGraph.js": (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, "forceGraph.js")));
  },

  "GET /api/explo/results": async (_req, res, url) => {
    try { sendJson(res, 200, await exploResultFiles(url.searchParams.get("run"))); }
    catch (e) { sendJson(res, 404, { error: (e as Error).message }); }
  },

  // analyses déjà effectuées (archive locale et Omeka S)
  // publicUrl : adresse de la page publique des analyses (liens à partager), null si elle est désactivée
  "GET /api/explo/runs": async (_req, res) => sendJson(res, 200, { ...(await exploRuns()), publicUrl: currentExploConfig().public.enabled ? `${appUrls().explo!.url.replace(/\/+$/, "")}/public/analyses` : null }),

  // supprime une analyse ({ runId, omeka }) : archive locale et, si omeka, son item de configuration dans Omeka S
  "POST /api/explo/runs/delete": async (req, res) => {
    const { runId, omeka } = await readBody(req);
    try { sendJson(res, 200, { ok: true, ...(await deleteExploRun(String(runId ?? ""), !!omeka)) }); }
    catch (e) { sendJson(res, 400, { error: (e as Error).message }); }
  },

  // collection Albert de la collection Zotero (même nom) : existence et nombre de documents
  "GET /api/explo/rag/status": async (_req, res, url) => {
    const key = url.searchParams.get("collection") || currentExploConfig().input.zoteroCollection;
    try {
      const collection = await zoteroCollection(key);
      const albert = await albertCollectionByName(serverAlbert(), collection.name);
      sendJson(res, 200, { collection, albert: albert && { id: albert.id, documents: albert.documents ?? null, size: albert.size ?? null } });
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message });
    }
  },

  // modèles de prompt enregistrés dans Omeka S
  "GET /api/explo/rag/prompts": async (_req, res) => {
    try { sendJson(res, 200, await listPrompts(await serverOmk(), currentExploConfig().rag)); }
    catch (e) { sendJson(res, 502, { error: (e as Error).message }); }
  },
  "POST /api/explo/rag/prompts": async (req, res) => {
    const body = await readBody(req);
    try { sendJson(res, 200, await savePrompt(await serverOmk(), currentExploConfig().rag, body)); }
    catch (e) { sendJson(res, 502, { error: (e as Error).message }); }
  },
  "POST /api/explo/rag/prompts/defaults": async (_req, res) => {
    try { sendJson(res, 200, await createDefaultPrompts(await serverOmk(), currentExploConfig().rag)); }
    catch (e) { sendJson(res, 502, { error: (e as Error).message }); }
  },

  // consultation : recherche dans la collection Albert, réponse du modèle avec le modèle de prompt choisi, coût
  "POST /api/explo/rag/query": async (req, res) => {
    const body = await readBody(req);
    try {
      const config = currentExploConfig();
      const omk = await serverOmk();
      const prompt = (await listPrompts(omk, config.rag)).find(p => p.id === Number(body.promptId));
      if (!prompt) throw new Error("Modèle de prompt introuvable dans Omeka S");
      const answer = await queryRag({
        albert: serverAlbert(), rag: config.rag, costs: currentConfig().costs,
        // modèle choisi dans l'onglet RAG, sinon celui de l'assistant (onglet Workflow), sinon le modèle analytique
        model: String(body.model || agentModelId("rag-assistant", currentConfig().models.analytics)),
        collection: await zoteroCollection(String(body.collection || config.input.zoteroCollection)),
        question: String(body.question ?? ""),
        prompt,
        ...(body.limit ? { limit: Number(body.limit) } : {}),
        ...(body.method ? { method: body.method } : {}),
        ...(body.scoreThreshold !== undefined && body.scoreThreshold !== "" ? { scoreThreshold: Number(body.scoreThreshold) } : {}),
      });
      const id = crypto.randomUUID();
      ragAnswers.set(id, answer);
      while (ragAnswers.size > 30) ragAnswers.delete(ragAnswers.keys().next().value!);
      sendJson(res, 200, { id, ...answer });
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message });
    }
  },

  // enregistrement d'une réponse dans Omeka S, à la demande de l'utilisateur
  "POST /api/explo/rag/save": async (req, res) => {
    const { id } = await readBody(req);
    const answer = ragAnswers.get(String(id));
    if (!answer) return sendJson(res, 404, { error: "Réponse introuvable (serveur redémarré ?) : relancer la question" });
    try {
      const itemId = await saveAnswer(await serverOmk(), currentExploConfig().rag, answer);
      sendJson(res, 200, { itemId, adminUrl: `${readEnv().OMKS_API_URL?.replace(/\/api\/?$/, "")}/admin/item/${itemId}` });
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message });
    }
  },

  "GET /api/explo/rag/answers": async (_req, res, url) => {
    try {
      const key = url.searchParams.get("collection") || currentExploConfig().input.zoteroCollection;
      sendJson(res, 200, { answers: await listAnswers(await serverOmk(), currentExploConfig().rag, key), omekaAdmin: readEnv().OMKS_API_URL?.replace(/\/api\/?$/, "/admin/item/") ?? "" });
    } catch (e) {
      sendJson(res, 502, { error: (e as Error).message });
    }
  },

  // run : analyse archivée (sinon la dernière analyse)
  "GET /api/explo/file": async (_req, res, url) => {
    const name = url.searchParams.get("name") ?? "";
    let content: Buffer;
    try { content = await readExploFile(name, url.searchParams.get("run")); }
    catch (e) { return sendJson(res, 404, { error: (e as Error).message }); }
    const raw = url.searchParams.get("raw") === "1" && name.endsWith(".html");
    const type = name.endsWith(".json") ? "application/json" : raw ? "text/html" : "text/plain";
    res.writeHead(200, { "Content-Type": `${type}; charset=utf-8` });
    res.end(content);
  },

  // module des résultats (participation, collaborations, grille), partagé avec la page publique
  "GET /exploResults.js": (_req, res) => sendModule(res, "exploResults.js"),

  // ==========================================
  // Page publique des analyses (lecture seule, sans authentification : exempter /public/ dans le proxy)
  // ==========================================
  "GET /public/analyses": (_req, res) => {
    if (!currentExploConfig().public.enabled) return sendJson(res, 404, { error: "Introuvable" });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" });
    res.end(fs.readFileSync(path.join(PUBLIC_DIR, "explo-public.html")));
  },
  "GET /public/exploResults.js": (_req, res) => sendModule(res, "exploResults.js"),
  "GET /public/forceGraph.js": (_req, res) => sendModule(res, "forceGraph.js"),

  // analyses réussies (vide si la liste n'est pas publique : une analyse s'ouvre alors par son lien)
  "GET /public/api/explo/runs": async (_req, res) => {
    const pub = currentExploConfig().public;
    if (!pub.enabled) return sendJson(res, 404, { error: "Introuvable" });
    const runs = pub.listRuns ? (await publicRuns()).filter(r => r.status === "success").map(publicRunSummary) : [];
    sendJson(res, 200, { listed: pub.listRuns, ragAnswers: pub.ragAnswers, runs });
  },

  // une analyse : réglages (grille, tensions entre ses significations), fichiers disponibles
  "GET /public/api/explo/run": async (_req, res, url) => {
    if (!currentExploConfig().public.enabled) return sendJson(res, 404, { error: "Introuvable" });
    try { sendJson(res, 200, await publicRunDetail(url.searchParams.get("run") ?? "")); }
    catch (e) { sendJson(res, 404, { error: (e as Error).message }); }
  },

  // fichier d'une analyse (liste blanche EXPLO_FILES) ; la page HTML du réseau est isolée (CSP sandbox)
  "GET /public/api/explo/file": async (_req, res, url) => {
    if (!currentExploConfig().public.enabled) return sendJson(res, 404, { error: "Introuvable" });
    const name = url.searchParams.get("name") ?? "";
    let content: Buffer;
    try {
      await findPublicRun(url.searchParams.get("run") ?? "");
      content = await readExploFile(name, url.searchParams.get("run"));
    } catch (e) { return sendJson(res, 404, { error: (e as Error).message }); }
    const raw = url.searchParams.get("raw") === "1" && name.endsWith(".html");
    const type = name.endsWith(".json") ? "application/json" : raw ? "text/html" : "text/plain";
    res.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "X-Robots-Tag": "noindex", ...(raw ? { "Content-Security-Policy": "sandbox allow-scripts allow-popups" } : {}) });
    res.end(content);
  },

  // réponses RAG enregistrées dans Omeka S pour la collection de l'analyse (consultation seulement)
  "GET /public/api/explo/rag": async (_req, res, url) => {
    const pub = currentExploConfig().public;
    if (!pub.enabled) return sendJson(res, 404, { error: "Introuvable" });
    if (!pub.ragAnswers) return sendJson(res, 200, { enabled: false, answers: [] });
    try {
      const r = await findPublicRun(url.searchParams.get("run") ?? "");
      const answers = await listAnswers(await serverOmk(), currentExploConfig().rag, r.collection.key);
      sendJson(res, 200, { enabled: true, answers: answers.map(a => ({ title: a.title, question: a.question, answer: a.answer, date: a.date })) });
    } catch (e) { sendJson(res, 502, { error: (e as Error).message }); }
  },

  // questions publiques : modèles de prompt proposés et limites en vigueur
  "GET /public/api/explo/rag/prompts": async (_req, res) => {
    const pub = currentExploConfig().public;
    if (!pub.enabled || !pub.ragQuery) return sendJson(res, 200, { enabled: false, prompts: [] });
    try {
      const prompts = await listPrompts(await serverOmk(), currentExploConfig().rag);
      sendJson(res, 200, { enabled: true, perHour: pub.ragPerHour, maxQuestion: pub.ragMaxQuestion, prompts: prompts.map(p => ({ id: p.id, title: p.title, description: p.description })) });
    } catch (e) { sendJson(res, 502, { error: (e as Error).message }); }
  },

  // question à la collection de l'analyse ({ run, promptId, question }) : réponse et extraits, rien n'est enregistré
  "POST /public/api/explo/rag/query": async (req, res) => {
    const pub = currentExploConfig().public;
    if (!pub.enabled || !pub.ragQuery) return sendJson(res, 404, { error: "Introuvable" });
    const body = await readBody(req);
    const question = String(body.question ?? "").trim();
    if (!question) return sendJson(res, 400, { error: "Question vide" });
    if (question.length > pub.ragMaxQuestion) return sendJson(res, 400, { error: `Question trop longue (${pub.ragMaxQuestion} caractères au plus)` });
    let r: ExploRun;
    try { r = await findPublicRun(String(body.run ?? "")); }
    catch (e) { return sendJson(res, 404, { error: (e as Error).message }); }
    // décompté seulement pour une question recevable
    const quota = takePublicRagQuota(clientIp(req), pub.ragPerHour, pub.ragPerDay);
    if (quota) return sendJson(res, 429, { error: quota });
    try {
      const config = currentExploConfig();
      const prompt = (await listPrompts(await serverOmk(), config.rag)).find(p => p.id === Number(body.promptId));
      if (!prompt) throw new Error("Modèle de prompt introuvable");
      // collection de l'analyse, modèle et réglages de recherche de l'application (non modifiables depuis la page publique)
      const answer = await queryRag({
        albert: serverAlbert(), rag: config.rag, costs: currentConfig().costs,
        model: agentModelId("rag-assistant", currentConfig().models.analytics),
        collection: { key: r.collection.key, name: r.collection.name ?? (await zoteroCollection(r.collection.key)).name },
        question, prompt,
      });
      console.log(`🔎 [RAG public] ${r.collection.name ?? r.collection.key} : ${answer.usage.totalTokens} tokens`);
      sendJson(res, 200, {
        question: answer.question, prompt: answer.prompt.title, model: answer.model, answer: answer.answer, durationMs: answer.durationMs,
        sources: answer.sources.map(x => ({ n: x.n, title: x.title, creators: x.creators, year: x.year, score: x.score, content: x.content.trim().slice(0, 1500) })),
        tokens: answer.usage.totalTokens, impact: { energyWh: answer.impact.energyWh, co2g: answer.impact.co2g },
      });
    } catch (e) { sendJson(res, 502, { error: (e as Error).message }); }
  },

  "POST /api/run/stop": (_req, res) => {
    if (run?.child) {
      run.status = "stopped";
      run.child.kill("SIGTERM");
    }
    sendJson(res, 200, runState());
  },

  "GET /api/run": (_req, res) => sendJson(res, 200, runState()),

  // flux des logs (Server-Sent Events) : historique du traitement en cours puis lignes en direct
  "GET /api/run/events": (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`event: status\ndata: ${JSON.stringify(runState())}\n\n`);
    for (const line of run?.logs ?? []) res.write(`event: log\ndata: ${JSON.stringify(line)}\n\n`);
    listeners.add(res);
    req.on("close", () => listeners.delete(res));
  },

  "GET /api/results": (_req, res) => sendJson(res, 200, resultFiles()),

  "GET /api/history": async (_req, res) => sendJson(res, 200, await history()),
  // supprime un appel traité ({ key, omeka }) : historique local et, si omeka, ses items dans Omeka S
  "POST /api/history/delete": async (req, res) => {
    const { key, omeka } = await readBody(req);
    try { sendJson(res, 200, { ok: true, ...(await deleteCall(String(key ?? ""), !!omeka)) }); }
    catch (e) { sendJson(res, 400, { error: (e as Error).message }); }
  },

  "GET /api/file": (_req, res, url) => {
    const name = url.searchParams.get("name") ?? "";
    // seuls les fichiers de résultats connus sont servis
    if (!resultFiles().some((f: any) => f.name === name)) return sendJson(res, 404, { error: "Fichier inconnu" });
    // raw=1 : page HTML servie telle quelle (ouverture du graphe en plein écran)
    const raw = url.searchParams.get("raw") === "1" && name.endsWith(".html");
    res.writeHead(200, { "Content-Type": `${raw ? "text/html" : "text/plain"}; charset=utf-8` });
    res.end(fs.readFileSync(path.resolve(ROOT, currentConfig().outputDir, name)));
  },
};

// chaoticumSeminario : routes dans un module dédié
const CHAOTICUM_ROUTES = chaoticumRoutes({
  root: ROOT, publicDir: PUBLIC_DIR, readEnv, config: currentChaoticumConfig, serverOmk, sendJson, readBody,
  publicBase: () => readEnv().CHAOTICUM_URL || process.env.CHAOTICUM_URL || "",
  albert: serverAlbert,
});
Object.assign(routes, CHAOTICUM_ROUTES);

// mailbot : routes et planification dans un module dédié
const MAILBOT = mailbotRoutes({
  root: ROOT, readEnv, config: currentMailbotConfig, serverOmk, sendJson, readBody,
  isRunning: () => run?.status === "running",
  startRun: task => { startRun("mailbot", task); },
});
Object.assign(routes, MAILBOT.routes);
if (APP === "mailbot") MAILBOT.startScheduler();

// routes propres à une application (les autres sont communes à tous les serveurs)
const APP_ONLY: Record<string, AppName> = {
  ...Object.fromEntries(Object.keys(CHAOTICUM_ROUTES).map(k => [k, "chaoticum" as AppName])),
  ...Object.fromEntries(Object.keys(MAILBOT.routes).map(k => [k, "mailbot" as AppName])),
  "POST /api/cfp-file": "paper", "GET /api/results": "paper", "GET /api/history": "paper", "POST /api/history/delete": "paper", "GET /api/file": "paper",
  "GET /api/explo/settings": "explo", "POST /api/explo/settings": "explo", "POST /api/explo/guide": "explo",
  "POST /api/explo/tension": "explo", "GET /api/chaoticum/explo-grid": "chaoticum",
  "GET /api/explo/results": "explo", "GET /api/explo/file": "explo", "GET /api/explo/runs": "explo", "POST /api/explo/runs/delete": "explo",
  "GET /api/explo/rag/status": "explo", "GET /api/explo/rag/prompts": "explo", "POST /api/explo/rag/prompts": "explo",
  "POST /api/explo/rag/prompts/defaults": "explo", "POST /api/explo/rag/query": "explo", "POST /api/explo/rag/save": "explo",
  "GET /api/explo/rag/answers": "explo", "GET /exploResults.js": "explo",
  "GET /public/analyses": "explo", "GET /public/exploResults.js": "explo", "GET /public/forceGraph.js": "explo",
  "GET /public/api/explo/runs": "explo", "GET /public/api/explo/run": "explo", "GET /public/api/explo/file": "explo", "GET /public/api/explo/rag": "explo",
  "GET /public/api/explo/rag/prompts": "explo", "POST /public/api/explo/rag/query": "explo",
};

// documentation HTML générée par npm run docs (docs/html)
const DOCS_DIR = path.join(APP_DIR, "docs", "html");
// copies d'écran du guide (docs/img, produites par npm run docs:captures)
const DOCS_IMG_DIR = path.join(APP_DIR, "docs", "img");
function serveDocs(res: http.ServerResponse, pathname: string) {
  const img = /^\/docs\/img\/([\w-]{1,80})\.png$/.exec(pathname);
  if (img) {
    const file = path.join(DOCS_IMG_DIR, `${img[1]}.png`);
    if (!fs.existsSync(file)) return sendJson(res, 404, { error: "Image introuvable" });
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "max-age=3600" });
    return res.end(fs.readFileSync(file));
  }
  const name = path.basename(pathname.replace(/^\/docs\/?/, "") || "index.html");
  const file = path.join(DOCS_DIR, name);
  if (!name.endsWith(".html") || !fs.existsSync(file)) return sendJson(res, 404, { error: "Page de documentation introuvable (lancer npm run docs)" });
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(publicDocAddresses(name, fs.readFileSync(file, "utf-8")));
}

// documentation servie : dans les pages destinées aux utilisateurs (accueil, guide), les adresses locales des
// applications (http://127.0.0.1:7272…) remplacées par leurs adresses publiques (PAPER_URL, EXPLO_URL, CHAOTICUM_URL).
// Le guide d'installation garde les adresses locales : elles y désignent les serveurs vus de la machine (Apache, Docker).
const PUBLIC_DOC_PAGES = new Set(["index.html", "utilisateur.html", "explo.html"]);
function publicDocAddresses(page: string, html: string) {
  if (!PUBLIC_DOC_PAGES.has(page)) return html;
  const urls = appUrls();
  for (const a of Object.keys(APPS) as AppName[]) {
    const url = urls[a]?.url?.replace(/\/+$/, "");
    if (!url || /\/\/(127\.|localhost|\[::1\])/.test(url)) continue;
    html = html.replace(new RegExp(`https?://(?:127\\.0\\.0\\.1|localhost):${APPS[a].defaultPort}(?![0-9])`, "g"), url);
  }
  return html;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "GET" && (url.pathname === "/docs" || url.pathname.startsWith("/docs/"))) {
    if (url.pathname === "/docs") { res.writeHead(302, { Location: "/docs/" }); return res.end(); }
    return serveDocs(res, url.pathname);
  }
  // même documentation sous /public/docs/ : accessible sans authentification (exception /public/ du proxy) ;
  // elle ne contient aucun secret (elle est aussi dans le dépôt public)
  if (req.method === "GET" && (url.pathname === "/public/docs" || url.pathname.startsWith("/public/docs/"))) {
    if (url.pathname === "/public/docs") { res.writeHead(302, { Location: "/public/docs/" }); return res.end(); }
    return serveDocs(res, url.pathname.replace(/^\/public/, ""));
  }
  const key = `${req.method} ${url.pathname}`;
  const handler = routes[key];
  if (!handler || (APP_ONLY[key] && APP_ONLY[key] !== APP)) return sendJson(res, 404, { error: "Introuvable" });
  try {
    await handler(req, res, url);
  } catch (e) {
    if (!res.headersSent) sendJson(res, 500, { error: (e as Error).message });
  }
});

const port = Number(process.env[APP_DEF.portKey] || readEnv()[APP_DEF.portKey]) || APP_DEF.defaultPort;
// écoute locale par défaut : l'interface manipule des clés d'API
// (dans le conteneur Docker, HOST=0.0.0.0 et le port n'est publié que sur 127.0.0.1 de l'hôte)
const host = process.env[APP_DEF.hostKey] || process.env.HOST || "127.0.0.1";
server.listen(port, host, () => {
  console.log(`🖥️  ${APP_DEF.label} : http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port} (connexions : ${APP_DEF.envFiles.join(" + ")})`);
});
