// Routes du serveur chaoticumSeminario : partitions (archive locale et Omeka S), lecteur, contributions Grist, séances
import http from "http";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { Omk } from "../lib/omeka/omk";
import type { Albert } from "../lib/albert/albert";
import { captureSlideNav, captureName } from "../lib/chaoticum/slideCaptures";
import { containerUrl } from "../lib/omeka/omk";
import { PARTITIONS_DIR, type ChaoticumConfig } from "../config/chaoticum";
import { deleteContribution, frameable, readContributions, updateContribution } from "../lib/chaoticum/grist";
import { uploadWithFallback } from "../workflow/runs/importSynthesis";
import { listSlides } from "../lib/chaoticum/slides";
import { emptyImages, emptySlides, emptyZotero, indexDir, loadStore } from "../lib/chaoticum/index/store";
import { diigoMediaImages, diigoPageImages } from "../lib/chaoticum/diigoMedia";
import { analyzeSlide, correctSlide } from "../lib/chaoticum/index/slidesIndex";
import { analyzeDiigoImage, correctDiigoImage, QuotaError } from "../lib/chaoticum/index/diigoIndex";
import { regenerate } from "../lib/chaoticum/regenerate";
import { retime, spreadDuration, type EditCost } from "../lib/chaoticum/partition";
import { applyFrame, composeFrame, frameDefaults, insertFrames, isFrame } from "../lib/chaoticum/frame";
import { renderPdf, sessionHtml } from "../lib/chaoticum/pdfExport";
import { captureUsage, type UsageSummary } from "../lib/metrics/usage";
import { translateCitation, translateScreenTexts } from "../lib/chaoticum/translate";
import { proposeSlideTranslation, saveSlideTranslation, SVG_ID } from "../lib/chaoticum/slideTranslation";
import { languageCode, LANGUAGES } from "../lib/chaoticum/language";
import { estimateImpact } from "../lib/metrics/impact";
import { workflowConfig } from "../config";
import { createAuth } from "./auth";
import { createLive } from "./liveRoutes";

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => Promise<void> | void;
interface Ctx {
  root: string;
  publicDir: string;
  readEnv: () => Record<string, string>;
  config: () => ChaoticumConfig;
  serverOmk: () => Promise<Omk>;
  sendJson: (res: http.ServerResponse, status: number, data: unknown) => void;
  readBody: (req: http.IncomingMessage) => Promise<any>;
  // adresse publique de l'application (CHAOTICUM_URL), vide si non configurée
  publicBase: () => string;
  // client de l'API Albert (transcription de la parole du présentateur)
  albert: () => Albert;
}

const validId = (id: string | null): id is string => !!id && /^[\w-]{1,80}$/.test(id);
// copies d'écran : diapo_NN.png (génération) ou diapo_<identifiant>.png (éditeur d'écran)
const FILE_NAME = /^(partition\.json|rapport_chaoticum\.md|diapo_[\w-]{1,40}\.png)$/;
const SCREEN_TYPES = ["citation", "diapo", "question", "contribution", "diagramme", "introduction", "argumentaire", "conclusion"];
const TYPES: Record<string, string> = { ".json": "application/json", ".md": "text/markdown", ".png": "image/png" };
const val = (it: any, t: string) => it?.[t]?.[0]?.["@value"] ?? null;

// formats audio acceptés pour la transcription (MediaRecorder : webm/opus sous Chrome et Firefox, mp4 sous Safari)
const AUDIO_EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav" };
// phrases inventées par les modèles de type Whisper sur du silence ou du bruit (génériques de sous-titrage, remerciements)
const HALLUCINATIONS = [/amara\.org/i, /sous-titr(age|es) (réalisés|par|ST)/i, /merci d'avoir regardé/i, /abonnez-vous/i, /^[\s\p{P}]*(merci[\s\p{P}]*)?$/iu];

// voix de la séance : partie <n> d'une séance (clé = début de la séance), morceaux mis bout à bout dans l'ordre
const AUDIO_KEY = /^[\w-]{1,80}$/;
const audioName = (part: number, ext: string) => `part${String(part).padStart(2, "0")}.${ext}`;
// prochain morceau attendu par fichier (un morceau perdu ou en double rendrait la suite illisible)
const nextChunk = new Map<string, number>();

// envoi d'un fichier audio avec prise en charge des requêtes partielles (Range : le navigateur s'en sert pour se déplacer)
function sendAudio(req: http.IncomingMessage, res: http.ServerResponse, data: Buffer, type: string) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" };
  if (!range || (!range[1] && !range[2])) { res.writeHead(200, { ...headers, "Content-Length": data.length }); return res.end(data); }
  let start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]));
  let end = range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
  if (start >= data.length || start > end) { res.writeHead(416, { "Content-Range": `bytes */${data.length}` }); return res.end(); }
  res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${data.length}`, "Content-Length": end - start + 1 });
  res.end(data.subarray(start, end + 1));
}

const headerText = (h: string | string[] | undefined) => { try { return decodeURIComponent(String(h ?? "")); } catch { return ""; } };

// texte de la transcription d'une séance (média dans Omeka S) : horodatage, écran, texte
function transcriptMarkdown(p: any) {
  const t0 = new Date(p.startedAt).getTime();
  const at = (iso: string) => { const s = Math.max(0, Math.round((new Date(iso).getTime() - t0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  return [`# Transcription – ${p.title ?? "séance"}`, "", `Séance du ${new Date(p.startedAt).toLocaleString("fr-FR")}.`, "",
    ...(p.transcript ?? []).map((x: any) => `**[${at(x.at)}] écran ${x.screen + 1}** — ${x.text}`), ""].join("\n");
}

export function chaoticumRoutes(ctx: Ctx): Record<string, Handler> {
  const base = () => path.join(ctx.root, ctx.config().outputDir, PARTITIONS_DIR);
  const partDir = (runId: string) => path.join(base(), runId);
  const adminUrl = () => ctx.readEnv().OMKS_API_URL?.replace(/\/api\/?$/, "/admin/item/") ?? "";

  // ==========================================
  // Partitions : archive locale + items de configuration Omeka S (workflowId chaoticum-seminario)
  // ==========================================

  function localPartitions() {
    if (!fs.existsSync(base())) return [];
    return fs.readdirSync(base()).flatMap(id => {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(base(), id, "partition.json"), "utf-8"));
        return [{ runId: p.runId ?? id, title: p.title, createdAt: p.createdAt, status: p.status, screens: p.screens?.length ?? 0, durationSeconds: p.durationSeconds, seed: p.seed, configItemId: p.configItemId ?? null, tokens: p.tokens ?? null, impact: p.impact ?? null, editCost: p.editCost ?? null, source: "local" }];
      } catch { return []; }
    });
  }

  async function omekaPartitions(): Promise<{ list: any[]; error?: string }> {
    try {
      const omk = await ctx.serverOmk();
      const items = await omk.getAllItems("property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=Configuration de workflow&sort_by=created&sort_order=desc");
      const list = [];
      for (const it of items) {
        let config: any = {};
        try { config = JSON.parse(val(it, "dcterms:description") ?? "{}"); } catch { /* description illisible */ }
        if (config.workflowId !== ctx.config().workflowId) continue;
        let data: any = null;
        try { data = JSON.parse(val(it, "curation:data") ?? "null"); } catch { /* pas de consommation */ }
        list.push({ runId: val(it, "dcterms:identifier") ?? `omeka-${it["o:id"]}`, title: config.title, createdAt: val(it, "curation:dateStart") ?? val(it, "dcterms:date"), status: val(it, "curation:status") ?? "inconnu", screens: config.screens, durationSeconds: (config.durationMinutes ?? 0) * 60, seed: config.seed, configItemId: it["o:id"], tokens: data?.tokens ?? null, impact: data?.impact ?? null, editCost: data?.edition ?? null, source: "omeka" });
      }
      return { list };
    } catch (e) {
      return { list: [], error: (e as Error).message };
    }
  }

  // médias d'une exécution dans Omeka S : nom du fichier (fin de dcterms:identifier « <run>/<fichier> ») → adresse
  const mediaCache = new Map<string, Map<string, string>>();
  async function omekaFiles(runId: string) {
    if (!mediaCache.has(runId)) {
      const omk = await ctx.serverOmk();
      const item = (await omk.searchItemsByProp("dcterms:identifier", runId))[0];
      if (!item) throw new Error(`Partition ${runId} introuvable (ni archive locale, ni Omeka S)`);
      const files = new Map<string, string>();
      for (const m of await omk.request(omk.url("media", { item_id: item["o:id"], per_page: 200 }))) {
        const name = path.basename(String(val(m, "dcterms:identifier") ?? ""));
        if (FILE_NAME.test(name) && m["o:original_url"]) files.set(name, m["o:original_url"]);
      }
      mediaCache.set(runId, files);
    }
    return mediaCache.get(runId)!;
  }

  async function readFile(runId: string, name: string): Promise<Buffer> {
    if (!validId(runId) || !FILE_NAME.test(name)) throw new Error("Fichier inconnu");
    const local = path.join(partDir(runId), name);
    if (fs.existsSync(local)) return fs.readFileSync(local);
    const url = (await omekaFiles(runId)).get(name);
    if (!url) throw new Error("Fichier absent de cette partition");
    const r = await fetch(containerUrl(url));
    if (!r.ok) throw new Error(`Omeka S ${r.status} sur le fichier`);
    return Buffer.from(await r.arrayBuffer());
  }
  // partition ; les adresses des diapos sur un ancien site (slides.previousSiteUrls) pointent vers slides.siteUrl
  const readPartition = async (runId: string) => {
    let json = (await readFile(runId, "partition.json")).toString("utf-8");
    const { siteUrl, previousSiteUrls = [] } = ctx.config().slides;
    const site = String(siteUrl).replace(/\/?$/, "/");
    for (const old of previousSiteUrls) {
      const from = String(old).replace(/\/?$/, "/");
      // adresses écrites avec et sans « / » final (champ siteUrl de la partition)
      if (from !== site) json = json.split(JSON.stringify(from).slice(1, -1)).join(site).split(`"${from.slice(0, -1)}"`).join(`"${site}"`);
    }
    return JSON.parse(json);
  };

  // suivi en direct par des personnes authentifiées (Google, GitHub, comptes locaux) et annotations collectives
  const auth = createAuth(ctx);
  const live = createLive({ ...ctx, currentUser: auth.currentUser, partDir, readPartition, readFile });

  // ==========================================
  // Modification d'un écran de la partition (archive locale + nouveau média partition.json dans Omeka S)
  // ==========================================

  const str = (v: unknown, max = 5000) => String(v ?? "").slice(0, max);
  // erreur d'un appel au modèle de vision : quota quotidien d'Albert expliqué (statut 429)
  const visionError = (res: http.ServerResponse, e: unknown) => {
    const err = e as any, text = [err?.message, err?.responseBody, err?.cause?.responseBody].filter(Boolean).join(" ");
    const quota = e instanceof QuotaError || /per day exceeded/i.test(text);
    ctx.sendJson(res, quota ? 429 : 502, { error: quota ? `Quota quotidien du modèle de vision atteint (${/\d+ requests per day/i.exec(text)?.[0] ?? "Albert"}) : réessayer demain, ou choisir un autre modèle pour l'agent dans l'onglet Workflow.` : String(err?.message ?? e) });
  };
  function applyScreenChanges(p: any, index: number, ch: any) {
    const s = p.screens?.[index];
    if (!s) throw new Error(`Écran ${index + 1} introuvable`);
    const changed: string[] = [];
    if (ch.type && ch.type !== s.type) {
      if (!SCREEN_TYPES.includes(ch.type)) throw new Error(`Type d'écran inconnu : ${ch.type}`);
      // le contenu de l'ancien type est retiré
      for (const k of ["citation", "diapo", "question", "diagramme", "contribution", "cadre"]) delete s[k];
      s.type = ch.type;
      // écran de cadre : hors des cycles, titres et remerciements par défaut
      if (isFrame(s.type)) { s.cycle = -1; s.cadre = frameDefaults(s.type, ctx.config(), p.title); }
      else if (s.cycle < 0) s.cycle = Math.max(0, ...p.screens.map((x: any) => x.cycle));
      changed.push("type");
    }
    if (isFrame(s.type) && ch.cadre) {
      const f = ch.cadre;
      s.cadre = { title: str(f.title, 200), subtitle: str(f.subtitle, 300), text: str(f.text, 1500),
        points: (Array.isArray(f.points) ? f.points : []).map((x: unknown) => str(x, 200).trim()).filter(Boolean).slice(0, 8),
        ...(str(f.credits, 300).trim() ? { credits: str(f.credits, 300).trim() } : {}), ...(str(f.thanks, 300).trim() ? { thanks: str(f.thanks, 300).trim() } : {}) };
      changed.push("texte");
    }
    if (ch.duration !== undefined) { s.duration = Math.max(5, Math.round(Number(ch.duration) || s.duration)); changed.push("durée"); }
    if (s.type === "contribution" && ch.contribution) { s.contribution = { instruction: str(ch.contribution.instruction, 300) }; changed.push("consigne"); }
    if (s.type === "citation" && ch.citation) {
      const c = ch.citation;
      // citation reprise de l'index (pick) : sa clé, sa source, son lien et son image ; sinon modification du texte
      const pick = c.pick && typeof c.pick === "object" ? c.pick : null;
      const http = (u: unknown) => (typeof u === "string" && /^https?:\/\//.test(u) ? u.slice(0, 1000) : null);
      const base = pick
        ? { key: str(pick.key, 40), kind: ["annotation", "note", "image"].includes(pick.kind) ? pick.kind : "annotation", color: pick.color ? str(pick.color, 20) : null, author: pick.author ? str(pick.author, 200) : null, date: pick.date ? str(pick.date, 40) : null,
            source: { key: pick.source?.key ? str(pick.source.key, 40) : null, url: http(pick.source?.url) },
            image: pick.image && http(pick.image.url) ? { url: http(pick.image.url)!, original: http(pick.image.original) ?? undefined, mediaId: Number(pick.image.mediaId) || undefined, title: str(pick.image.title ?? "", 300) } : null }
        : (s.citation ?? { key: "manuel", kind: "note", color: null, author: null, date: null, source: { key: null, url: null } });
      // texte changé ou autre citation : langue et traduction à refaire (route d'enregistrement) ; sinon traduction
      // corrigée ou retirée à la main (champ « Traduction » de l'éditeur)
      const sameText = !pick && str(c.text) === (s.citation?.text ?? "");
      const { lang, translation, ...kept } = base as any;
      const tr = typeof c.translation === "string" ? str(c.translation, 5000).trim() : undefined;
      const lng = languageCode(p.language);
      const keepLang = sameText ? { ...(lang ? { lang } : {}), ...(tr === undefined ? (translation ? { translation } : {}) : tr ? { translation: { lang: LANGUAGES[c.translationLang] ? c.translationLang : (translation?.lang ?? lng), text: tr } } : { translation: null }) }
        // texte changé mais traduit dans l'éditeur (bouton Traduire) : la traduction demandée est gardée
        : LANGUAGES[c.translationLang] && tr ? { translation: { lang: c.translationLang, text: tr } } : {};
      s.citation = { ...kept, ...keepLang, text: str(c.text), comment: str(c.comment, 1000), page: str(c.page, 40),
        // lien et image retirés à la demande (éditeur)
        ...(c.dropImage ? { image: null } : {}),
        source: { ...(base.source ?? { key: null, url: null }), ...(c.dropLink ? { url: null } : {}), creators: str(c.creators, 300), year: str(c.year, 10), title: str(c.title, 500) } };
      changed.push("citation");
    }
    if (s.type === "diapo" && ch.diapo) {
      const slidePath = str(ch.diapo.path ?? s.diapo?.path, 200), n = Math.max(0, Math.round(Number(ch.diapo.diapo) || 0));
      if (!/^[\w.-]+\/slide\.html$/.test(slidePath)) throw new Error("Présentation invalide (dossier/slide.html)");
      const moved = slidePath !== s.diapo?.path || n !== s.diapo?.diapo;
      s.diapo = { ...(s.diapo ?? {}), path: slidePath, name: slidePath.replace(/\/slide\.html$/, ""), diapo: n,
        max: Math.max(n, Number(ch.diapo.max ?? s.diapo?.max ?? n) || n), url: `${String(p.siteUrl).replace(/\/?$/, "/")}${slidePath}?diapo=${n}`,
        // la copie d'écran et sa description ne correspondent plus à la nouvelle diapo : reprises de l'index si elle y est
        ...(moved ? fromIndex(p, slidePath, n) : {}) };
      // traduction des textes de la diapo (bouton Traduire) : propre à l'ancienne vue
      if (moved) delete s.diapo.translation;
      changed.push("diapo");
    }
    if (s.type === "question" && ch.question) { s.question = { text: str(ch.question.text, 600), intention: str(ch.question.intention, 1000) }; changed.push("question"); }
    if (s.type === "diagramme" && ch.diagramme) { s.diagramme = { title: str(ch.diagramme.title, 300), mermaid: str(ch.diagramme.mermaid, 20000) }; changed.push("diagramme"); }
    p.durationSeconds = retime(p.screens);
    p.modifiedAt = new Date().toISOString();
    (p.edits ??= []).push({ at: p.modifiedAt, index, changed });
    return changed;
  }

  // diapo de l'index RAG : description et copie d'écran recopiée dans le dossier de la partition
  const newFiles = new Map<string, string[]>();
  function fromIndex(p: any, slidePath: string, n: number) {
    const e = loadStore("diapos", emptySlides(), ctx.config()).items[`${slidePath}#${n}`];
    if (!e?.description) return { screenshot: null, description: "" };
    let screenshot: string | null = null;
    const src = e.screenshot ? path.join(indexDir(ctx.config()), e.screenshot) : "";
    if (src && fs.existsSync(src)) {
      screenshot = `diapo_e${Date.now().toString(36)}.png`;
      fs.mkdirSync(partDir(p.runId), { recursive: true });
      fs.copyFileSync(src, path.join(partDir(p.runId), screenshot));
      newFiles.set(p.runId, [...(newFiles.get(p.runId) ?? []), screenshot]);
    }
    return { screenshot, description: `${e.title}. ${e.description}`, max: e.max };
  }

  // suppression d'une partition : archive locale (partition, copies d'écran, séances) et, si demandé, Omeka S
  // (item de configuration avec ses médias, items des séances reliées)
  async function deletePartition(runId: string, inOmeka: boolean) {
    const p = await readPartition(runId).catch(() => null);
    const local = fs.existsSync(partDir(runId));
    if (local) fs.rmSync(partDir(runId), { recursive: true, force: true });
    mediaCache.delete(runId);
    let omeka: { partition: number; seances: number; error?: string } | null = null;
    if (inOmeka) {
      omeka = { partition: 0, seances: 0 };
      try {
        const omk = await ctx.serverOmk();
        const items = await omk.getAllItems(`property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=${encodeURIComponent(ctx.config().omeka.participationType)}`);
        for (const it of items) {
          let data: any = {};
          try { data = JSON.parse(val(it, "curation:data") ?? "{}"); } catch { /* données illisibles */ }
          if (data.runId === runId) { await omk.deleteResource(it["o:id"]); omeka.seances++; }
        }
        const item = p?.configItemId ? { "o:id": p.configItemId } : (await omk.searchItemsByProp("dcterms:identifier", runId))[0];
        if (item) { await omk.deleteResource(item["o:id"]); omeka.partition = 1; }
      } catch (e) { omeka.error = (e as Error).message; }
    }
    if (!local && !(omeka?.partition)) throw new Error("Partition introuvable");
    return { local, omeka };
  }

  // structure de la partition : insérer, dupliquer, déplacer, supprimer un écran
  function applyStructure(p: any, op: string, index: number, opts: any) {
    const n = p.screens.length;
    if (!Number.isInteger(index) || index < 0 || index >= n) throw new Error("Écran introuvable");
    const s = p.screens[index];
    if (op === "delete") { if (n <= 1) throw new Error("Une partition garde au moins un écran"); p.screens.splice(index, 1); }
    else if (op === "duplicate") p.screens.splice(index + 1, 0, JSON.parse(JSON.stringify(s)));
    else if (op === "insert") {
      const type = SCREEN_TYPES.includes(opts.type) ? opts.type : "contribution";
      p.screens.splice(index + 1, 0, { type, cycle: isFrame(type) ? -1 : Math.max(0, s.cycle), duration: Math.max(5, Math.round(Number(opts.duration) || 60)),
        ...(isFrame(type) ? { cadre: frameDefaults(type, ctx.config(), p.title) } : {}) });
    } else if (op === "move") {
      const to = Math.max(0, Math.min(n - 1, Number(opts.to)));
      p.screens.splice(to, 0, ...p.screens.splice(index, 1));
    } else throw new Error(`Opération inconnue : ${op}`);
    p.durationSeconds = retime(p.screens);
    p.modifiedAt = new Date().toISOString();
    (p.edits ??= []).push({ at: p.modifiedAt, op, index });
  }

  // réglages de la partition : durée totale, formulaire Grist ; recalcul du déroulé (durées et débuts des écrans)
  // mode « proportionnel » : chaque écran garde sa part de la durée actuelle (modifications manuelles comprises) ;
  // mode « poids » : durées réparties selon les poids des types d'écran de la configuration, comme à la génération
  function applySettings(p: any, o: { durationMinutes?: unknown; formUrl?: unknown; responsesUrl?: unknown; recompute?: unknown }) {
    const changed: string[] = [];
    const url = (v: unknown, label: string) => {
      const u = str(v, 1000).trim();
      if (u && !/^https?:\/\/[^\s]+$/.test(u)) throw new Error(`${label} : adresse http(s) attendue`);
      return u;
    };
    const grist = { ...ctx.config().grist, ...(p.grist ?? {}) };
    if (o.formUrl !== undefined && url(o.formUrl, "Formulaire Grist") !== grist.formUrl) { grist.formUrl = url(o.formUrl, "Formulaire Grist"); changed.push("formulaire Grist"); }
    if (o.responsesUrl !== undefined && url(o.responsesUrl, "Table des réponses") !== grist.responsesUrl) { grist.responsesUrl = url(o.responsesUrl, "Table des réponses"); changed.push("table des réponses"); }
    p.grist = grist;
    const current = retime(p.screens);
    let total = current;
    if (o.durationMinutes !== undefined && o.durationMinutes !== null && o.durationMinutes !== "") {
      const minutes = Number(o.durationMinutes);
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) throw new Error("Durée totale invalide (minutes, de 0 à 1440)");
      total = Math.round(minutes * 60);
    }
    if (total < 5 * p.screens.length) throw new Error(`Durée trop courte : ${p.screens.length} écran(s) de 5 s au moins`);
    const mode = o.recompute === "poids" ? "poids" : o.recompute === "proportionnel" || total !== current ? "proportionnel" : null;
    if (mode === "poids") {
      // écrans de cadre : durée de la configuration, le reste réparti selon les poids des types
      const frameDurations = ctx.config().frame.durations as Record<string, number>;
      const frames = p.screens.filter((x: any) => isFrame(x.type)), body = p.screens.filter((x: any) => !isFrame(x.type));
      for (const x of frames) x.duration = Math.max(5, Math.round(Number(frameDurations[x.type]) || x.duration));
      const rest = total - frames.reduce((n: number, x: any) => n + x.duration, 0);
      if (body.length && rest < 5 * body.length) throw new Error("Durée trop courte pour les écrans de cadre et les autres écrans");
      if (body.length) spreadDuration(body.map((x: any) => Math.max(0.1, Number((ctx.config().weights as Record<string, number>)[x.type]) || 1)), rest).forEach((d, i) => { body[i].duration = d; });
    } else if (mode) {
      spreadDuration(p.screens.map((x: any) => Math.max(1, Number(x.duration) || 1)), total).forEach((d, i) => { p.screens[i].duration = d; });
    }
    if (mode) {
      changed.push(`déroulé recalculé (${mode === "poids" ? "poids des types" : "proportionnel"})`);
    }
    p.durationSeconds = retime(p.screens);
    if (!changed.length) return changed;
    p.modifiedAt = new Date().toISOString();
    (p.edits ??= []).push({ at: p.modifiedAt, op: "settings", changed });
    return changed;
  }

  // ==========================================
  // Coût des traitements IA de l'éditeur : cumulé par écran et pour la partition (ajouté au coût de la génération)
  // ==========================================

  const addCost = (a: EditCost | undefined, b: Omit<EditCost, "treatments">): EditCost => ({
    treatments: (a?.treatments ?? 0) + 1, tokens: (a?.tokens ?? 0) + b.tokens, energyWh: (a?.energyWh ?? 0) + b.energyWh, co2g: (a?.co2g ?? 0) + b.co2g,
    electricityCost: (a?.electricityCost ?? 0) + b.electricityCost, apiCost: (a?.apiCost ?? 0) + b.apiCost, currency: b.currency,
  });

  // coût d'un traitement (consommation mesurée par captureUsage), enregistré si la partition (et l'écran, sauf index
  // null : coût de la partition seulement) sont connus :
  // archive locale, et coût cumulé dans curation:data (« edition ») de l'item de la partition dans Omeka S
  async function recordEditCost(runId: unknown, index: unknown, what: string, usage: UsageSummary) {
    const impact = estimateImpact(usage, workflowConfig.costs);
    const cost = { tokens: usage.totalTokens, energyWh: impact.energyWh, co2g: impact.co2g, electricityCost: impact.electricityCost, apiCost: impact.apiCost, currency: impact.currency };
    const i = index === null ? -1 : Number(index);
    if (!validId(typeof runId === "string" ? runId : null) || !Number.isInteger(i) || !usage.calls) return { cost, recorded: false };
    try {
      const p = await readPartition(runId as string);
      const s = i < 0 ? null : p.screens?.[i];
      if (i >= 0 && !s) return { cost, recorded: false };
      if (s) s.editCost = addCost(s.editCost, cost);
      p.editCost = addCost(p.editCost, cost);
      (p.editCosts ??= []).push({ at: new Date().toISOString(), index: i, what, ...cost });
      fs.mkdirSync(partDir(p.runId), { recursive: true });
      fs.writeFileSync(path.join(partDir(p.runId), "partition.json"), JSON.stringify(p, null, 2));
      try {
        const omk = await ctx.serverOmk();
        const item = p.configItemId ? await omk.request(omk.url(`items/${p.configItemId}`)) : (await omk.searchItemsByProp("dcterms:identifier", p.runId))[0];
        if (item && omk.getPropByTerm("curation:data")) {
          let data: any = {};
          try { data = JSON.parse(val(item, "curation:data") ?? "{}"); } catch { /* données illisibles */ }
          await omk.updateResource(item["o:id"], { "curation:data": JSON.stringify({ ...data, edition: p.editCost }) }, "items", "PATCH", item);
        }
      } catch (e) { console.warn("⚠️ Coût de l'éditeur non enregistré dans Omeka S :", (e as Error).message); }
      return { cost, recorded: true, screenCost: s?.editCost ?? null, partitionCost: p.editCost };
    } catch (e) {
      console.warn("⚠️ Coût de l'éditeur non enregistré :", (e as Error).message);
      return { cost, recorded: false };
    }
  }

  async function savePartition(p: any) {
    fs.mkdirSync(partDir(p.runId), { recursive: true });
    const json = JSON.stringify(p, null, 2);
    fs.writeFileSync(path.join(partDir(p.runId), "partition.json"), json);
    let omeka: string | null = null;
    try {
      const omk = await ctx.serverOmk();
      const item = p.configItemId ? { "o:id": p.configItemId } : (await omk.searchItemsByProp("dcterms:identifier", p.runId))[0];
      if (item) {
        const identifier = `${p.runId}/partition.json`;
        const previous = (await omk.request(omk.url("media", { item_id: item["o:id"], per_page: 200 }))).filter((m: any) => val(m, "dcterms:identifier") === identifier);
        await uploadWithFallback(omk, item["o:id"], { buffer: Buffer.from(json, "utf-8"), fileName: `partition_${p.modifiedAt.replace(/[:.]/g, "-")}.json`, type: "application/json" },
          { "dcterms:title": `Partition chaoticumSeminario (données) – modifiée le ${p.modifiedAt}`, "dcterms:identifier": identifier, "dcterms:date": p.modifiedAt, "dcterms:format": "application/json" });
        for (const m of previous) await omk.deleteResource(m["o:id"], "media").catch(() => {});
        for (const f of newFiles.get(p.runId) ?? []) {
          await uploadWithFallback(omk, item["o:id"], { buffer: fs.readFileSync(path.join(partDir(p.runId), f)), fileName: f, type: "image/png" },
            { "dcterms:title": `Copie d'écran ${f} (éditeur)`, "dcterms:identifier": `${p.runId}/${f}` }).catch(() => {});
        }
        newFiles.delete(p.runId);
        mediaCache.delete(p.runId);
        omeka = "ok";
      }
    } catch (e) { omeka = (e as Error).message; }
    return omeka;
  }

  // ==========================================
  // Séances (participations) : archive locale + Omeka S
  // ==========================================

  const partsDir = (runId: string) => path.join(partDir(runId), "participations");
  const audioDir = (runId: string, key: string) => path.join(partDir(runId), "audio", key);
  // copies d'écran de la navigation dans les diapos d'une séance (PDF)
  const capturesDir = (runId: string, id: string) => path.join(partsDir(runId), `${id}_captures`);
  const capturing = new Map<string, Promise<number[]>>();
  // copies manquantes faites une seule fois à la fois par séance ; renvoie les numéros d'action photographiés
  function navCaptures(partition: any, participation: any): Promise<number[]> {
    const c = ctx.config();
    if (c.recording?.pdfCaptures === false || !participation?.slideNav?.length || !validId(participation.id) || !validId(partition.runId)) return Promise.resolve([]);
    const dir = capturesDir(partition.runId, participation.id);
    if (!capturing.has(dir)) {
      capturing.set(dir, captureSlideNav(partition, participation, dir, {
        viewport: c.slides.viewport, settleMs: c.recording.captureSettleMs, webPageMs: c.recording.captureWebPageMs, max: c.recording.maxCaptures,
      }).finally(() => capturing.delete(dir)));
    }
    return capturing.get(dir)!;
  }

  // partie audio d'une séance : archive locale, sinon média Omeka S (identifiant <run>/audio_<clé>_partNN.<ext>)
  async function readAudio(runId: string, key: string, part: number): Promise<{ data: Buffer; type: string }> {
    const dir = audioDir(runId, key);
    const prefix = audioName(part, "");
    const local = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => f.startsWith(prefix)) : undefined;
    const typeOf = (f: string) => Object.entries(AUDIO_EXT).find(([, e]) => f.endsWith(`.${e}`))?.[0] ?? "audio/webm";
    if (local) return { data: fs.readFileSync(path.join(dir, local)), type: typeOf(local) };
    const omk = await ctx.serverOmk();
    const media = (await omk.request(omk.url("media", `property[0][property]=dcterms:identifier&property[0][type]=in&property[0][text]=${encodeURIComponent(`${runId}/audio_${key}_${prefix}`)}`)))[0];
    if (!media?.["o:original_url"]) throw new Error("Audio introuvable");
    const r = await fetch(containerUrl(media["o:original_url"]));
    if (!r.ok) throw new Error(`Omeka S ${r.status} sur l'audio`);
    return { data: Buffer.from(await r.arrayBuffer()), type: String(media["o:media_type"] ?? typeOf(String(media["o:source"] ?? ""))) };
  }

  function summary(p: any) {
    const contributions = p.contributions?.length ?? 0;
    const late = (p.events ?? []).filter((e: any) => e.status === "danger").length;
    return `Séance du ${new Date(p.startedAt).toLocaleString("fr-FR")} (${p.mode === "replay" ? "rejeu" : "en direct"}) : ${(p.events ?? []).length} passage(s) d'écran, ${Math.round((p.elapsedSeconds ?? 0) / 60)} min, ${contributions} contribution(s), ${late} écran(s) très dépassé(s)${p.transcript?.length ? `, transcription de ${p.transcript.length} passage(s)` : ""}${p.annotations?.length ? `, ${p.annotations.length} annotation(s) du public` : ""}${p.audio?.parts?.length ? `, ${Math.round(p.audio.parts.reduce((n: number, x: any) => n + (x.duration || 0), 0) / 60)} min d'audio` : ""}${p.slideNav?.length ? `, ${p.slideNav.length} action(s) dans les diapos` : ""}.`;
  }

  async function saveParticipation(p: any) {
    if (!validId(p.runId)) throw new Error("Partition invalide");
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`;
    // jeton du lien public de rejeu (lecture seule, accessible sans authentification sous /public/)
    // annotations des personnes qui ont suivi la séance (traits sur les écrans, surlignages de la transcription)
    const annotations = live.sessionAnnotations(p.runId, p.startedAt);
    const record: any = { ...p, ...(annotations.length ? { annotations } : {}), id, savedAt: new Date().toISOString(), shareToken: crypto.randomBytes(16).toString("hex") };
    fs.mkdirSync(partsDir(p.runId), { recursive: true });
    fs.writeFileSync(path.join(partsDir(p.runId), `${id}.json`), JSON.stringify(record, null, 2));
    live.endSession(p.runId);
    p = record;

    // Omeka S : item de la séance relié à la partition, données et fichier JSON complet
    let itemId: number | null = null, error: string | null = null;
    try {
      const omk = await ctx.serverOmk();
      const c = ctx.config();
      const partitionItem = p.configItemId ? { "o:id": p.configItemId } : (await omk.searchItemsByProp("dcterms:identifier", p.runId))[0];
      const item = await omk.createItem({
        ...(omk.getClassByTerm(c.omeka.participationClass) ? { "o:resource_class": c.omeka.participationClass } : {}),
        "dcterms:title": `Participation – ${p.title ?? c.title} – ${new Date(p.startedAt).toLocaleString("fr-FR")}`,
        "dcterms:type": c.omeka.participationType,
        "dcterms:identifier": id,
        "dcterms:date": p.startedAt,
        "dcterms:description": summary(p),
        ...(partitionItem ? { "dcterms:relation": { rid: partitionItem["o:id"] } } : {}),
        ...(omk.getPropByTerm("curation:data") ? { "curation:data": JSON.stringify({ runId: p.runId, mode: p.mode, elapsedSeconds: p.elapsedSeconds, events: (p.events ?? []).length, contributions: (p.contributions ?? []).length, share: record.shareToken }) } : {}),
      });
      itemId = item["o:id"];
      await uploadWithFallback(omk, itemId!, { buffer: Buffer.from(JSON.stringify(record, null, 2), "utf-8"), fileName: `participation_${id}.json`, type: "application/json" },
        { "dcterms:title": `Participation ${id}`, "dcterms:identifier": `${p.runId}/participation_${id}.json`, "dcterms:format": "application/json" });
      // voix de la séance : une partie par reprise ; un refus (taille, format) n'empêche pas l'enregistrement
      for (const a of p.audio?.parts ?? []) {
        try {
          const ext = AUDIO_EXT[a.mime] ?? "webm";
          const file = path.join(audioDir(p.runId, p.audio.key), audioName(a.part, ext));
          if (!fs.existsSync(file)) continue;
          await omk.uploadMedia(itemId!, { buffer: fs.readFileSync(file), fileName: `audio_${p.audio.key}_${audioName(a.part, ext)}`, type: a.mime },
            { "dcterms:title": `Voix de la séance ${id} (partie ${a.part + 1})`, "dcterms:identifier": `${p.runId}/audio_${p.audio.key}_${audioName(a.part, ext)}`, "dcterms:date": a.at, "dcterms:format": a.mime });
        } catch (e) { console.warn("⚠️ [OMEKA] audio de la séance non déposé :", (e as Error).message); }
      }
      if (p.transcript?.length) await uploadWithFallback(omk, itemId!, { buffer: Buffer.from(transcriptMarkdown(p), "utf-8"), fileName: `transcription_${id}.md`, type: "text/markdown" },
        { "dcterms:title": `Transcription ${id}`, "dcterms:identifier": `${p.runId}/transcription_${id}.md`, "dcterms:format": "text/markdown" });
      record.omekaItemId = itemId;
      fs.writeFileSync(path.join(partsDir(p.runId), `${id}.json`), JSON.stringify(record, null, 2));
    } catch (e) {
      error = (e as Error).message;
    }
    readPartition(p.runId).then(part => navCaptures(part, record))
      .then(n => n.length && console.log(`📸 ${n.length} copie(s) de la navigation dans les diapos (séance ${id})`))
      .catch(e => console.warn("⚠️ Copies de la navigation dans les diapos :", (e as Error).message));
    return { id, itemId, error, adminUrl: itemId ? adminUrl() + itemId : null, ...shareLink(record.shareToken) };
  }

  // ==========================================
  // Lien public de rejeu : jeton aléatoire, routes /public/ en lecture seule
  // ==========================================

  const shareLink = (token: string) => ({ shareToken: token, sharePath: `/public/rejeu?t=${token}`, publicBase: ctx.publicBase() });
  const validToken = (t: string | null): t is string => !!t && /^[a-f0-9]{32}$/.test(t);

  // séance d'un jeton : archive locale, sinon Omeka S (jeton dans curation:data)
  async function findByToken(token: string): Promise<{ partition: any; participation: any }> {
    if (fs.existsSync(base())) {
      for (const runId of fs.readdirSync(base())) {
        const dir = partsDir(runId);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".json"))) {
          try {
            const p = JSON.parse(fs.readFileSync(path.join(dir, f), "utf-8"));
            if (p.shareToken === token) return { participation: p, partition: await readPartition(p.runId) };
          } catch { /* fichier illisible */ }
        }
      }
    }
    const omk = await ctx.serverOmk();
    const item = (await omk.searchItemsByProp("curation:data", token, "", "in"))[0];
    let data: any = {};
    try { data = JSON.parse(val(item, "curation:data") ?? "{}"); } catch { /* données illisibles */ }
    if (!item || data.share !== token) throw new Error("Lien de rejeu inconnu");
    const participation = await readParticipation(data.runId, val(item, "dcterms:identifier"));
    return { participation, partition: await readPartition(data.runId) };
  }

  // lien public d'une séance déjà enregistrée (créé au besoin)
  async function shareParticipation(runId: string, id: string) {
    const p = await readParticipation(runId, id);
    if (p.shareToken) return shareLink(p.shareToken);
    p.shareToken = crypto.randomBytes(16).toString("hex");
    fs.mkdirSync(partsDir(runId), { recursive: true });
    fs.writeFileSync(path.join(partsDir(runId), `${id}.json`), JSON.stringify(p, null, 2));
    try {
      const omk = await ctx.serverOmk();
      const item = p.omekaItemId ? await omk.request(omk.url(`items/${p.omekaItemId}`)) : (await omk.searchItemsByProp("dcterms:identifier", id))[0];
      if (item && omk.getPropByTerm("curation:data")) {
        let data: any = {};
        try { data = JSON.parse(val(item, "curation:data") ?? "{}"); } catch { /* données illisibles */ }
        await omk.updateResource(item["o:id"], { "curation:data": JSON.stringify({ ...data, share: p.shareToken }) }, "items", "PATCH", item);
      }
    } catch { /* lien valable localement ; Omeka S indisponible */ }
    return shareLink(p.shareToken);
  }

  // données publiques d'un rejeu : sans liens d'administration, clés ni adresses du formulaire
  function publicReplay(partition: any, participation: any) {
    const { grist, configItemId, edits, ...part } = partition;
    const { omekaItemId, configItemId: _c, shareToken, audio, ...seance } = participation;
    // voix de la séance dans le rejeu public seulement si la configuration l'autorise
    if (audio && ctx.config().recording?.publicAudio !== false) seance.audio = audio;
    // rejeu public : annotations anonymisées (ni nom ni identifiant de compte)
    const ids = new Map<string, string>();
    const anon = (a: any) => ({ ...a, author: a.author?.id === "presentateur" ? a.author : { id: ids.get(a.author?.id) ?? (ids.set(a.author?.id, `p${ids.size + 1}`), ids.get(a.author?.id)), name: "" } });
    return { partition: { ...part, grist: null }, participation: { ...seance, ...(seance.annotations ? { annotations: seance.annotations.map(anon) } : {}) } };
  }

  async function listParticipations(runId: string) {
    const local = fs.existsSync(partsDir(runId))
      ? fs.readdirSync(partsDir(runId)).filter(f => f.endsWith(".json")).flatMap(f => {
          try { const p = JSON.parse(fs.readFileSync(path.join(partsDir(runId), f), "utf-8")); return [{ id: p.id, startedAt: p.startedAt, mode: p.mode, elapsedSeconds: p.elapsedSeconds, events: p.events?.length ?? 0, contributions: p.contributions?.length ?? 0, omekaItemId: p.omekaItemId ?? null, source: "local" }]; }
          catch { return []; }
        })
      : [];
    let omeka: any[] = [], error: string | null = null;
    try {
      const omk = await ctx.serverOmk();
      const items = await omk.getAllItems(`property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=${encodeURIComponent(ctx.config().omeka.participationType)}`);
      for (const it of items) {
        let data: any = {};
        try { data = JSON.parse(val(it, "curation:data") ?? "{}"); } catch { /* données illisibles */ }
        if (data.runId !== runId) continue;
        omeka.push({ id: val(it, "dcterms:identifier"), startedAt: val(it, "dcterms:date"), mode: data.mode, elapsedSeconds: data.elapsedSeconds, events: data.events, contributions: data.contributions, omekaItemId: it["o:id"], source: "omeka" });
      }
    } catch (e) { error = (e as Error).message; }
    const byId = new Map<string, any>();
    for (const p of omeka) byId.set(p.id, p);
    for (const p of local) byId.set(p.id, { ...byId.get(p.id), ...p, source: byId.has(p.id) ? "local+omeka" : "local" });
    return { participations: [...byId.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))), omekaAdmin: adminUrl(), omekaError: error };
  }

  async function readParticipation(runId: string, id: string) {
    const local = path.join(partsDir(runId), `${id}.json`);
    if (fs.existsSync(local)) return JSON.parse(fs.readFileSync(local, "utf-8"));
    const omk = await ctx.serverOmk();
    const item = (await omk.searchItemsByProp("dcterms:identifier", id))[0];
    if (!item) throw new Error("Séance introuvable");
    const media = (await omk.request(omk.url("media", { item_id: item["o:id"], per_page: 20 }))).find((m: any) => String(val(m, "dcterms:identifier") ?? "").endsWith(`participation_${id}.json`));
    if (!media?.["o:original_url"]) throw new Error("Fichier de la séance absent d'Omeka S");
    const r = await fetch(containerUrl(media["o:original_url"]));
    if (!r.ok) throw new Error(`Omeka S ${r.status} sur le fichier de la séance`);
    return r.json();
  }

  // suppression de séances d'une partition (ids, ou toutes) : fichier local, voix enregistrée et, si demandé,
  // item Omeka S de la séance avec ses médias (JSON, audio, transcription)
  async function deleteParticipations(runId: string, ids: string[] | null, inOmeka: boolean) {
    const files = fs.existsSync(partsDir(runId)) ? fs.readdirSync(partsDir(runId)).filter(f => f.endsWith(".json")) : [];
    const records = files.flatMap(f => { try { return [JSON.parse(fs.readFileSync(path.join(partsDir(runId), f), "utf-8"))]; } catch { return []; } });
    const wanted = (id: string) => !ids || ids.includes(id);
    let local = 0;
    const removed = new Set<string>();
    for (const p of records.filter(x => wanted(x.id))) {
      fs.rmSync(path.join(partsDir(runId), `${p.id}.json`), { force: true });
      fs.rmSync(capturesDir(runId, p.id), { recursive: true, force: true });
      local++; removed.add(p.id);
      // voix : la clé (début de la séance) n'appartient qu'à cette séance, sauf si une autre séance gardée la cite
      const key = p.audio?.key;
      if (key && AUDIO_KEY.test(key) && !records.some(x => !wanted(x.id) && x.audio?.key === key)) {
        fs.rmSync(audioDir(runId, key), { recursive: true, force: true });
        for (const f of [...nextChunk.keys()]) if (f.startsWith(audioDir(runId, key))) nextChunk.delete(f);
      }
    }
    let omeka: { seances: number; error?: string } | null = null;
    if (inOmeka) {
      omeka = { seances: 0 };
      try {
        const omk = await ctx.serverOmk();
        const items = await omk.getAllItems(`property[0][property]=dcterms:type&property[0][type]=eq&property[0][text]=${encodeURIComponent(ctx.config().omeka.participationType)}`);
        for (const it of items) {
          let data: any = {};
          try { data = JSON.parse(val(it, "curation:data") ?? "{}"); } catch { /* données illisibles */ }
          const id = val(it, "dcterms:identifier");
          if (data.runId !== runId || !id || !wanted(id)) continue;
          await omk.deleteResource(it["o:id"]);
          omeka.seances++; removed.add(id);
        }
      } catch (e) { omeka.error = (e as Error).message; }
    }
    if (!removed.size && !omeka?.error) throw new Error(ids?.length === 1 ? "Séance introuvable" : "Aucune séance à supprimer");
    console.log(`🗑️ Séances supprimées (${runId}) : ${local} locale(s)${omeka ? `, ${omeka.seances} dans Omeka S` : ""}`);
    return { local, omeka, removed: [...removed] };
  }

  // ==========================================
  // Routes
  // ==========================================

  return {
    ...auth.routes,
    ...live.routes,
    // lecteur de partition (plein écran)
    // éditeur d'écran (module partagé par la page de configuration et le lecteur)
    "GET /editeur-ecran.js": (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      res.end(fs.readFileSync(path.join(ctx.publicDir, "editeur-ecran.js")));
    },

    "GET /jouer": (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(path.join(ctx.publicDir, "jouer.html")));
    },

    "GET /api/chaoticum/partitions": async (_req, res) => {
      const [local, omeka] = [localPartitions(), await omekaPartitions()];
      const byRun = new Map<string, any>();
      for (const p of omeka.list) byRun.set(p.runId, p);
      for (const p of local) { const o = byRun.get(p.runId); byRun.set(p.runId, { ...o, ...p, configItemId: p.configItemId ?? o?.configItemId ?? null, source: o ? "local+omeka" : "local" }); }
      ctx.sendJson(res, 200, { partitions: [...byRun.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))), omekaAdmin: adminUrl(), omekaError: omeka.error ?? null });
    },

    "GET /api/chaoticum/partition": async (_req, res, url) => {
      const runId = url.searchParams.get("run");
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      try { ctx.sendJson(res, 200, await readPartition(runId)); }
      catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },

    "GET /api/chaoticum/file": async (_req, res, url) => {
      const runId = url.searchParams.get("run") ?? "", name = url.searchParams.get("name") ?? "";
      try {
        const content = await readFile(runId, name);
        res.writeHead(200, { "Content-Type": `${TYPES[path.extname(name)] ?? "application/octet-stream"}${name.endsWith(".png") ? "" : "; charset=utf-8"}` });
        res.end(content);
      } catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },

    // réponses du formulaire Grist de la partition (ou de la configuration courante)
    "GET /api/chaoticum/contributions": async (_req, res, url) => {
      try {
        const runId = url.searchParams.get("run");
        const grist = validId(runId) ? (await readPartition(runId).catch(() => null))?.grist ?? ctx.config().grist : ctx.config().grist;
        ctx.sendJson(res, 200, { contributions: await readContributions(grist.responsesUrl, grist, ctx.readEnv().GRIST_API_KEY || undefined), at: new Date().toISOString() });
      } catch (e) { ctx.sendJson(res, 502, { error: (e as Error).message }); }
    },

    // modification ou suppression d'une contribution : dans Grist si la clé le permet, sinon pour la séance seulement
    "POST /api/chaoticum/contribution": async (req, res) => {
      const { run: runId, rowId, url, remove } = await ctx.readBody(req);
      if (!remove && !/^https?:\/\//i.test(String(url ?? ""))) return ctx.sendJson(res, 400, { error: "Adresse invalide (http:// ou https://)" });
      const apiKey = ctx.readEnv().GRIST_API_KEY;
      if (!apiKey || !Number.isInteger(rowId)) return ctx.sendJson(res, 200, { applied: "session", reason: apiKey ? "réponse lue sans identifiant Grist" : "pas de clé Grist (GRIST_API_KEY)" });
      try {
        const grist = (validId(runId) ? (await readPartition(runId).catch(() => null))?.grist : null) ?? ctx.config().grist;
        if (remove) await deleteContribution(grist.responsesUrl, rowId, apiKey);
        else await updateContribution(grist.responsesUrl, grist, rowId, String(url).trim(), apiKey);
        ctx.sendJson(res, 200, { applied: "grist" });
      } catch (e) { ctx.sendJson(res, 200, { applied: "session", reason: (e as Error).message }); }
    },

    // suppression d'une partition (archive locale, et Omeka S si omeka: true)
    "POST /api/chaoticum/partition/delete": async (req, res) => {
      const { run: runId, omeka } = await ctx.readBody(req);
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      try { ctx.sendJson(res, 200, await deletePartition(runId, !!omeka)); }
      catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },

    // structure de la partition (insérer, dupliquer, déplacer, supprimer un écran)
    "POST /api/chaoticum/partition/structure": async (req, res) => {
      const { run: runId, op, index, ...opts } = await ctx.readBody(req);
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      try {
        const p = await readPartition(runId);
        applyStructure(p, String(op), Number(index), opts);
        ctx.sendJson(res, 200, { partition: p, omeka: await savePartition(p) });
      } catch (e) { ctx.sendJson(res, 400, { error: (e as Error).message }); }
    },

    // nouvelle proposition de question ou de diagramme pour un écran (non enregistrée : l'animateur valide)
    // le coût de la proposition est enregistré pour l'écran (même si l'animateur ne la retient pas)
    "POST /api/chaoticum/partition/regenerate": async (req, res) => {
      const { run: runId, index, what, hint } = await ctx.readBody(req);
      if (!validId(runId) || !["question", "diagramme", "cadre"].includes(what)) return ctx.sendJson(res, 400, { error: "Demande invalide" });
      try {
        const p = await readPartition(runId);
        const s = p.screens?.[Number(index)];
        if (what === "cadre" && !(s && isFrame(s.type))) throw new Error("Cet écran n'est pas un écran de cadre");
        // écran de cadre : nouveau texte à partir de toute la partition (titre, sous-titre, texte, points)
        const { result, usage } = await captureUsage(async () => what === "cadre"
          ? { cadre: { ...s.cadre, ...(await composeFrame(p, ctx.config(), [s.type], { hint: str(hint, 300), current: { [s.type]: s.cadre }, source: "Éditeur : cadre (frameAgent)" }))[s.type as "introduction"] } }
          : regenerate(p, Number(index), what, ctx.config(), str(hint, 300)));
        const c = await recordEditCost(runId, index, `Nouvelle proposition : ${what}`, usage);
        ctx.sendJson(res, 200, { ...result, tokens: usage.totalTokens, impact: c.cost, ...c });
      }
      catch (e) { ctx.sendJson(res, 502, { error: (e as Error).message }); }
    },

    // traduction à la demande des textes de l'écran affiché dans l'éditeur (texts : { clé: texte }) : proposition non
    // enregistrée, coût enregistré pour l'écran
    "POST /api/chaoticum/partition/translate": async (req, res) => {
      const { run: runId, index, lang, texts } = await ctx.readBody(req);
      const entries = texts && typeof texts === "object" ? Object.entries(texts).filter(([k, v]) => /^[\w.]{1,40}$/.test(k) && typeof v === "string") as [string, string][] : [];
      if (!validId(runId) || !LANGUAGES[lang] || !entries.length || entries.length > 60) return ctx.sendJson(res, 400, { error: "Demande invalide" });
      if (entries.reduce((n, [, v]) => n + v.length, 0) > 20000) return ctx.sendJson(res, 413, { error: "Textes trop longs pour une traduction (20 000 caractères au plus)" });
      try {
        const p = await readPartition(runId);
        const s = p.screens?.[Number(index)];
        if (!s) throw new Error("Écran introuvable");
        const { result, usage } = await captureUsage(() => translateScreenTexts(Object.fromEntries(entries), lang, s.type, ctx.config().models.analytics));
        const c = await recordEditCost(runId, index, `Traduction (${lang})`, usage);
        ctx.sendJson(res, 200, { ...result, tokens: usage.totalTokens, impact: c.cost, ...c });
      }
      // les erreurs de l'API du modèle arrivent parfois sans message (clé refusée, modèle indisponible)
      catch (e) { ctx.sendJson(res, 502, { error: `Traduction impossible : ${(e as Error).message || "le modèle Albert n'a pas répondu (clé d'API, modèle indisponible ?)"}` }); }
    },

    // traduction d'une diapo : textes de la vue relevés (Playwright), proposition du modèle ou choix déjà enregistré
    // (path et diapo : sélection de l'éditeur, enregistrée ou non) ; rien n'est enregistré
    "POST /api/chaoticum/diapo/translate": async (req, res) => {
      const { run: runId, index, path: slidePath, diapo, lang } = await ctx.readBody(req);
      const n = Number(diapo);
      if (!/^[\w.-]+\/slide\.html$/.test(String(slidePath)) || !Number.isInteger(n) || n < 0 || !LANGUAGES[lang]) return ctx.sendJson(res, 400, { error: "Demande invalide" });
      try {
        const { result, usage } = await captureUsage(() => proposeSlideTranslation(ctx.config(), slidePath, n, lang));
        const c = result.translated && validId(runId) ? await recordEditCost(runId, index, `Traduction de diapo (${lang})`, usage) : null;
        ctx.sendJson(res, 200, { ...result, tokens: usage.totalTokens, ...(c ? { impact: c.cost, ...c } : {}) });
      }
      catch (e) { ctx.sendJson(res, 502, { error: `Traduction impossible : ${(e as Error).message || "le modèle Albert n'a pas répondu (clé d'API, modèle indisponible ?)"}` }); }
    },

    // choix de traduction d'une diapo : index « traductions-diapos » (réutilisé) et écran de la partition (lecteur,
    // rejeu, Omeka S) ; rows vide ou sans changement : traduction retirée de l'écran
    "POST /api/chaoticum/diapo/translation": async (req, res) => {
      const { run: runId, index, lang, rows } = await ctx.readBody(req);
      if (!validId(runId) || !LANGUAGES[lang] || !Array.isArray(rows) || rows.length > 500) return ctx.sendJson(res, 400, { error: "Demande invalide" });
      try {
        const p = await readPartition(runId);
        const s = p.screens?.[Number(index)];
        if (s?.type !== "diapo" || !s.diapo?.path) throw new Error("Enregistrer d'abord l'écran comme diapo");
        const clean = rows.filter((r: any) => r && SVG_ID.test(String(r.id))).map((r: any) => ({ id: String(r.id), original: str(r.original, 2000), text: str(r.text, 2000) }));
        const texts = saveSlideTranslation(ctx.config(), s.diapo.path, Number(s.diapo.diapo) || 0, lang, clean);
        const n = Object.keys(texts).length;
        if (n) s.diapo.translation = { lang, texts: Object.fromEntries(Object.entries(texts).map(([id, t]) => [id, t.text])) };
        else delete s.diapo.translation;
        p.modifiedAt = new Date().toISOString();
        (p.edits ??= []).push({ at: p.modifiedAt, index: Number(index), changed: ["traduction de la diapo"] });
        const omeka = await savePartition(p);
        ctx.sendJson(res, 200, { partition: p, texts: n, omeka });
      } catch (e) { ctx.sendJson(res, 400, { error: (e as Error).message }); }
    },

    // écrans de cadre absents d'une partition (générée avant leur introduction) : insérés à leur place, durée totale
    // conservée (les autres écrans sont réduits en proportion), textes rédigés par le Rédacteur du cadre
    "POST /api/chaoticum/partition/frame": async (req, res) => {
      const { run: runId } = await ctx.readBody(req);
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      try {
        const p = await readPartition(runId);
        const c = ctx.config();
        const added = insertFrames(p.screens, c, p.title, true);
        if (!added.length) return ctx.sendJson(res, 200, { partition: p, added, omeka: null });
        let error: string | null = null;
        const { usage } = await captureUsage(async () => {
          try { applyFrame(p.screens, await composeFrame(p, c, added, { source: "Éditeur : écrans de cadre (frameAgent)" })); }
          catch (e) { error = (e as Error).message; }
        });
        p.durationSeconds = retime(p.screens);
        p.modifiedAt = new Date().toISOString();
        (p.edits ??= []).push({ at: p.modifiedAt, op: "frame", added });
        const omeka = await savePartition(p);
        const cost = await recordEditCost(runId, null, "Écrans de cadre", usage);
        ctx.sendJson(res, 200, { partition: cost.recorded ? await readPartition(runId) : p, added, omeka, error, ...cost });
      } catch (e) { ctx.sendJson(res, 400, { error: (e as Error).message }); }
    },

    // réglages de la partition (durée totale, formulaire Grist) et recalcul du déroulé
    "POST /api/chaoticum/partition/settings": async (req, res) => {
      const { run: runId, ...o } = await ctx.readBody(req);
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      try {
        const p = await readPartition(runId);
        const changed = applySettings(p, o);
        ctx.sendJson(res, 200, { partition: p, changed, omeka: changed.length ? await savePartition(p) : null });
      } catch (e) { ctx.sendJson(res, 400, { error: (e as Error).message }); }
    },

    // ---------- correction des index depuis l'éditeur d'écran (diapos, images Diigo) et mise à jour du RAG ----------
    // erreur d'analyse : quota quotidien d'Albert expliqué
    // nouvelle analyse par le modèle de vision : proposition à relire, non enregistrée
    "POST /api/chaoticum/index/slide/analyze": async (req, res) => {
      const { key, run: runId, index } = await ctx.readBody(req);
      try {
        const { result, usage } = await captureUsage(() => analyzeSlide(ctx.config(), String(key ?? "")));
        const c = await recordEditCost(runId, index, "Nouvelle analyse d'une diapo (vision)", usage);
        ctx.sendJson(res, 200, { ...result, tokens: usage.totalTokens, impact: c.cost, ...c });
      }
      catch (e) { visionError(res, e); }
    },
    // description corrigée : index local et document Albert remplacés
    "POST /api/chaoticum/index/slide": async (req, res) => {
      const { key, title, keywords, description } = await ctx.readBody(req);
      if (!str(title, 300)) return ctx.sendJson(res, 400, { error: "Titre vide" });
      try {
        const e = await correctSlide(ctx.config(), String(key ?? ""), { title: str(title, 300), keywords: (Array.isArray(keywords) ? keywords : []).map((k: unknown) => str(k, 80)).slice(0, 20), description: str(description, 3000) });
        ctx.sendJson(res, 200, { ok: true, entry: { ...e, key } });
      } catch (e) { ctx.sendJson(res, 502, { error: (e as Error).message }); }
    },
    "POST /api/chaoticum/index/diigo-image/analyze": async (req, res) => {
      const { mediaId, run: runId, index } = await ctx.readBody(req);
      try {
        const { result, usage } = await captureUsage(() => analyzeDiigoImage(ctx.config(), Number(mediaId)));
        const c = await recordEditCost(runId, index, "Nouvelle analyse d'une image (vision)", usage);
        ctx.sendJson(res, 200, { ...result, tokens: usage.totalTokens, impact: c.cost, ...c });
      }
      catch (e) { visionError(res, e); }
    },
    // analyse corrigée d'une image : cache des analyses et document de sa page dans Albert
    "POST /api/chaoticum/index/diigo-image": async (req, res) => {
      const { mediaId, titre, motsCles, description, texte } = await ctx.readBody(req);
      if (!str(titre, 300)) return ctx.sendJson(res, 400, { error: "Titre vide" });
      try {
        ctx.sendJson(res, 200, { ok: true, ...(await correctDiigoImage(ctx.config(), Number(mediaId), { titre: str(titre, 300), motsCles: (Array.isArray(motsCles) ? motsCles : []).map((k: unknown) => str(k, 80)).slice(0, 20), description: str(description, 3000), texte: str(texte, 1500) })) });
      } catch (e) { visionError(res, e); }
    },

    // recherche dans les index locaux (citations ou diapos) pour l'éditeur d'écran : sans appel à Albert
    "GET /api/chaoticum/index/search": async (_req, res, url) => {
      const c = ctx.config(), kind = url.searchParams.get("kind"), q = (url.searchParams.get("q") ?? "").toLowerCase().trim();
      const terms = q.split(/\s+/).filter(t => t.length > 1);
      const score = (text: string) => { const t = text.toLowerCase(); return terms.length ? terms.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0) : 1; };
      if (kind === "diapo") {
        const items = Object.values(loadStore("diapos", emptySlides(), c).items).filter(e => e.description)
          .map(e => ({ e, s: score(`${e.name} ${e.title} ${e.keywords.join(" ")} ${e.description}`) })).filter(x => x.s > 0)
          .sort((a, b) => b.s - a.s).slice(0, 24)
          // données d'indexation affichées par l'éditeur : mots-clés, adresse de la diapo, date, document Albert
          .map(({ e }) => ({ path: e.path, name: e.name, diapo: e.diapo, max: e.max, title: e.title, description: e.description, keywords: e.keywords, url: e.url, indexedAt: e.indexedAt, editedAt: e.editedAt ?? null, docId: e.docId, key: `${e.path}#${e.diapo}`,
            thumb: e.screenshot ? `/api/chaoticum/index/screenshot?path=${encodeURIComponent(e.path)}&diapo=${e.diapo}` : null }));
        return ctx.sendJson(res, 200, items);
      }
      if (kind === "citation") {
        // source : zotero (bibliothèque), diigo (passages surlignés), diigo-images (images analysées) ; vide : toutes
        const source = url.searchParams.get("source") ?? "";
        const want = (x: string) => !source || source === x;
        const diigo = loadStore("diigo", emptyZotero(), c);
        const refs = [...(want("zotero") ? Object.values(loadStore("bibliotheque", emptyZotero(), c).items) : []), ...(want("diigo") ? Object.values(diigo.items) : [])];
        const texts = refs.flatMap(r => Object.values(r.annotations).map(a => ({ a, r })))
          .filter(x => (x.a.text || x.a.comment).length >= 20)
          .map(x => ({ ...x, s: score(`${x.a.text} ${x.a.comment} ${x.r.title} ${x.r.creators} ${x.r.tags.join(" ")}`) })).filter(x => x.s > 0)
          .sort((a, b) => b.s - a.s).slice(0, 30)
          .map(({ a, r }) => ({ key: a.key, kind: a.kind, text: a.text || a.comment, comment: a.text ? a.comment : "", page: a.page, color: a.color, author: a.author, date: a.date,
            source: { key: r.key, title: r.title, creators: r.creators, year: r.year, url: r.source === "diigo" ? r.url ?? null : null, ...(r.source === "diigo" ? { diigo: true } : {}) }, image: null as any }));
        // images analysées des pages Diigo : la description et le texte visible tiennent lieu de citation
        const imageCits: typeof texts = [];
        if (source === "diigo-images" || !source) {
          const analyses = new Map(Object.values(loadStore("diigo-images", emptyImages(), c).items).map(d => [d.mediaId, d]));
          for (const r of Object.values(diigo.items)) for (const m of r.media ?? []) {
            const d = m.type === "image" ? analyses.get(m.id) : undefined;
            if (!d) continue;
            const sc = score(`${d.titre} ${d.motsCles.join(" ")} ${d.description} ${d.texte} ${r.title} ${r.tags.join(" ")}`);
            if (sc > 0) imageCits.push({ key: `I${m.id}`, kind: "image", text: d.texte || d.description, comment: d.texte ? d.description : "", page: "", color: null, author: r.creators || null, date: d.analyzedAt,
              source: { key: r.key, title: r.title, creators: r.creators, year: r.year, url: r.url ?? null, diigo: true }, image: { mediaId: m.id, title: d.titre },
              // données d'indexation de l'image (affichées par l'éditeur quand la source est « images Diigo »)
              analysis: { titre: d.titre, motsCles: d.motsCles, description: d.description, texte: d.texte, analyzedAt: d.analyzedAt, editedAt: d.editedAt ?? null, mediaId: m.id }, s: sc } as any);
          }
          imageCits.sort((a: any, b: any) => b.s - a.s).splice(30);
        }
        const items = source === "diigo-images" ? imageCits : !source ? [...texts, ...imageCits].slice(0, 40) : texts;
        // images (vignettes Omeka S) : celle de l'image analysée, sinon la première image de la page Diigo
        try {
          const media = await diigoMediaImages(c.diigo.apiUrl, items.filter(x => x.image?.mediaId).map(x => x.image.mediaId));
          const pages = await diigoPageImages(c.diigo.apiUrl, items.filter(x => x.source.diigo && !x.image).map(x => Number(String(x.source.key).slice(1))));
          for (const x of items) {
            const img = x.image?.mediaId ? media.get(x.image.mediaId) : x.source.diigo ? pages.get(Number(String(x.source.key).slice(1)))?.[0] : undefined;
            x.image = img ? { url: img.url, original: img.original, mediaId: img.mediaId, title: x.image?.title || img.title } : null;
          }
        } catch (e) { for (const x of items) if (!x.image?.url) x.image = null; }
        return ctx.sendJson(res, 200, items.map(({ s: _s, ...x }: any) => x));
      }
      ctx.sendJson(res, 400, { error: "kind = citation ou diapo" });
    },

    // copie d'écran d'une diapo de l'index (vignettes de l'éditeur)
    "GET /api/chaoticum/index/screenshot": async (_req, res, url) => {
      const e = loadStore("diapos", emptySlides(), ctx.config()).items[`${url.searchParams.get("path")}#${url.searchParams.get("diapo")}`];
      const file = e?.screenshot ? path.join(indexDir(ctx.config()), e.screenshot) : "";
      if (!file || !fs.existsSync(file)) return ctx.sendJson(res, 404, { error: "Copie d'écran absente" });
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "max-age=3600" });
      res.end(fs.readFileSync(file));
    },

    // modification d'un écran de la partition (durée, citation, diapo, question, diagramme)
    "POST /api/chaoticum/partition/screen": async (req, res) => {
      const { run: runId, index, changes } = await ctx.readBody(req);
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      try {
        const p = await readPartition(runId);
        const changed = applyScreenChanges(p, Number(index), changes ?? {});
        // citation nouvelle ou modifiée : langue détectée et traduction dans la langue de la partition, sauf traduction
        // demandée dans l'éditeur (bouton Traduire) et gardée telle quelle
        const sc = p.screens[Number(index)];
        let usage: UsageSummary | null = null;
        if (sc?.citation && !sc.citation.lang && sc.citation.text && !(changes?.citation?.translationLang && sc.citation.translation)) {
          const r = await captureUsage(() => translateCitation(sc.citation, p.language, ctx.config().models.analytics, "Éditeur : traduction (translatorAgent)"));
          sc.citation = r.result; usage = r.usage;
        }
        const omeka = await savePartition(p);
        const cost = usage ? await recordEditCost(runId, Number(index), "traduction", usage) : null;
        ctx.sendJson(res, 200, { partition: cost?.recorded ? await readPartition(runId) : p, changed, omeka, ...(cost ? { cost } : {}) });
      } catch (e) { ctx.sendJson(res, 400, { error: (e as Error).message }); }
    },

    // lien public de rejeu d'une séance enregistrée
    "POST /api/chaoticum/participation/share": async (req, res) => {
      const { run: runId, id } = await ctx.readBody(req);
      if (!validId(runId) || !validId(id)) return ctx.sendJson(res, 400, { error: "Séance invalide" });
      try { ctx.sendJson(res, 200, await shareParticipation(runId, id)); }
      catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },

    // ==========================================
    // Rejeu public (lecture seule, sans authentification : exempter /public/ dans le proxy)
    // ==========================================
    "GET /public/rejeu": (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" });
      res.end(fs.readFileSync(path.join(ctx.publicDir, "jouer.html")));
    },
    "GET /public/api/rejeu": async (_req, res, url) => {
      const token = url.searchParams.get("t");
      if (!validToken(token)) return ctx.sendJson(res, 404, { error: "Lien de rejeu inconnu" });
      try { const { partition, participation } = await findByToken(token); ctx.sendJson(res, 200, publicReplay(partition, participation)); }
      catch { ctx.sendJson(res, 404, { error: "Lien de rejeu inconnu" }); }
    },
    "GET /public/api/rejeu/audio": async (req, res, url) => {
      const token = url.searchParams.get("t"), part = Number(url.searchParams.get("part"));
      if (!validToken(token) || !Number.isInteger(part) || part < 0 || part > 99 || ctx.config().recording?.publicAudio === false) return ctx.sendJson(res, 404, { error: "Audio inconnu" });
      try {
        const { participation } = await findByToken(token);
        if (!participation.audio?.key || !AUDIO_KEY.test(participation.audio.key)) throw new Error("Séance sans audio");
        const a = await readAudio(participation.runId, participation.audio.key, part);
        sendAudio(req, res, a.data, a.type);
      } catch { ctx.sendJson(res, 404, { error: "Audio inconnu" }); }
    },
    "GET /public/api/rejeu/file": async (_req, res, url) => {
      const token = url.searchParams.get("t"), name = url.searchParams.get("name") ?? "";
      if (!validToken(token) || !/^diapo_[\w-]{1,40}\.png$/.test(name)) return ctx.sendJson(res, 404, { error: "Fichier inconnu" });
      try {
        const { partition } = await findByToken(token);
        const content = await readFile(partition.runId, name);
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(content);
      } catch { ctx.sendJson(res, 404, { error: "Fichier inconnu" }); }
    },

    // état des index RAG (diapos, bibliothèque)
    "GET /api/chaoticum/index": async (_req, res) => {
      const c = ctx.config();
      const s = loadStore("diapos", emptySlides(), c), z = loadStore("bibliotheque", emptyZotero(), c), d = loadStore("diigo", emptyZotero(), c);
      const presentations = await listSlides(c.slides).catch(() => []);
      const known = Object.keys(s.presentations).length;
      ctx.sendJson(res, 200, {
        enabled: c.rag.enabled,
        diapos: { indexed: Object.values(s.items).filter(e => e.docId).length, known: Object.values(s.presentations).reduce((n, p) => n + p.max + 1, 0), presentations: presentations.length, presentationsOpened: known, collectionId: s.collectionId, updatedAt: s.updatedAt },
        bibliotheque: { references: Object.keys(z.items).length, citations: Object.values(z.items).reduce((n, r) => n + Object.keys(r.annotations).length, 0), library: z.library, collectionId: z.collectionId, updatedAt: z.updatedAt },
        diigo: { pages: Object.keys(d.items).length, citations: Object.values(d.items).reduce((n, r) => n + Object.keys(r.annotations).length, 0), media: Object.values(d.items).reduce((n, r) => n + (r.media?.length ?? 0), 0), images: Object.values(d.items).reduce((n, r) => n + (r.media?.filter(m => m.type === "image").length ?? 0), 0), source: d.library, collectionId: d.collectionId, updatedAt: d.updatedAt },
      });
    },

    // présentations du site ConfErrance (éditeur de partition)
    "GET /api/chaoticum/slides": async (_req, res) => {
      try { ctx.sendJson(res, 200, await listSlides(ctx.config().slides)); }
      catch (e) { ctx.sendJson(res, 502, { error: (e as Error).message }); }
    },

    // une URL proposée par le public peut-elle s'afficher dans un iframe ?
    "GET /api/chaoticum/frameable": async (_req, res, url) => ctx.sendJson(res, 200, await frameable(url.searchParams.get("url") ?? "")),

    // réglages de la transcription et de l'enregistrement pour le lecteur
    "GET /api/chaoticum/transcription": (_req, res) => {
      const { engine, language, chunkSeconds, silenceLevel, captions, auto } = ctx.config().transcription;
      ctx.sendJson(res, 200, { engine, language, chunkSeconds, silenceLevel, captions, auto, recording: ctx.config().recording });
    },

    // voix de la séance : morceau <seq> de la partie <part> (corps : l'audio), mis bout à bout dans l'ordre
    "POST /api/chaoticum/audio": async (req, res, url) => {
      const runId = url.searchParams.get("run"), key = url.searchParams.get("session") ?? "";
      const part = Number(url.searchParams.get("part")), seq = Number(url.searchParams.get("seq"));
      const type = String(req.headers["content-type"] ?? "").split(";")[0]!.trim();
      if (!validId(runId) || !AUDIO_KEY.test(key) || !Number.isInteger(part) || part < 0 || part > 99 || !Number.isInteger(seq) || seq < 0)
        return ctx.sendJson(res, 400, { error: "Audio invalide" });
      if (!AUDIO_EXT[type]) return ctx.sendJson(res, 415, { error: `Format audio non pris en charge (${type || "inconnu"})` });
      if (!fs.existsSync(partDir(runId))) return ctx.sendJson(res, 404, { error: "Partition inconnue" });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 20_000_000) return ctx.sendJson(res, 413, { error: "Morceau d'audio trop volumineux (20 Mo maximum)" });
        chunks.push(chunk);
      }
      const file = path.join(audioDir(runId, key), audioName(part, AUDIO_EXT[type]!));
      // après un redémarrage du serveur, le compteur est perdu : on accepte la suite du fichier existant
      const expected = nextChunk.get(file) ?? (fs.existsSync(file) ? seq : 0);
      if (seq !== expected) return ctx.sendJson(res, 409, { error: `Morceau ${seq} reçu, ${expected} attendu` });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (seq === 0) fs.writeFileSync(file, Buffer.concat(chunks)); else fs.appendFileSync(file, Buffer.concat(chunks));
      nextChunk.set(file, seq + 1);
      ctx.sendJson(res, 200, { ok: true, bytes: fs.statSync(file).size });
    },
    "GET /api/chaoticum/audio": async (req, res, url) => {
      const runId = url.searchParams.get("run"), key = url.searchParams.get("session") ?? "", part = Number(url.searchParams.get("part"));
      if (!validId(runId) || !AUDIO_KEY.test(key) || !Number.isInteger(part) || part < 0 || part > 99) return ctx.sendJson(res, 400, { error: "Audio invalide" });
      try { const a = await readAudio(runId, key, part); sendAudio(req, res, a.data, a.type); }
      catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },

    // transcription d'une tranche d'audio du présentateur par Albert (corps : l'audio ; en-tête X-Transcription-Prompt :
    // fin du texte précédent, encodé, pour la continuité)
    "POST /api/chaoticum/transcribe": async (req, res) => {
      const type = String(req.headers["content-type"] ?? "").split(";")[0]!.trim();
      if (!AUDIO_EXT[type]) return ctx.sendJson(res, 415, { error: `Format audio non pris en charge (${type || "inconnu"})` });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 20_000_000) return ctx.sendJson(res, 413, { error: "Tranche d'audio trop volumineuse (20 Mo maximum)" });
        chunks.push(chunk);
      }
      if (!size) return ctx.sendJson(res, 400, { error: "Audio vide" });
      const t = ctx.config().transcription;
      try {
        const r = await ctx.albert().transcribe({ audio: Buffer.concat(chunks), fileName: `tranche.${AUDIO_EXT[type]}`, type, model: t.model, language: t.language, prompt: headerText(req.headers["x-transcription-prompt"]).slice(-300) });
        const text = HALLUCINATIONS.some(h => h.test(r.text)) ? "" : r.text;
        ctx.sendJson(res, 200, { text });
      } catch (e) { ctx.sendJson(res, 502, { error: (e as Error).message }); }
    },

    "POST /api/chaoticum/participation": async (req, res) => {
      try { ctx.sendJson(res, 200, await saveParticipation(await ctx.readBody(req))); }
      catch (e) { ctx.sendJson(res, 400, { error: (e as Error).message }); }
    },

    // suppression de séances : { run, id } pour une séance, { run, all: true } pour toutes ; omeka: true pour Omeka S aussi
    "POST /api/chaoticum/participation/delete": async (req, res) => {
      const { run: runId, id, all, omeka } = await ctx.readBody(req);
      if (!validId(runId) || (!all && !validId(id))) return ctx.sendJson(res, 400, { error: "Séance invalide" });
      try { ctx.sendJson(res, 200, await deleteParticipations(runId, all ? null : [id], !!omeka)); }
      catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },

    "GET /api/chaoticum/participations": async (_req, res, url) => {
      const runId = url.searchParams.get("run");
      if (!validId(runId)) return ctx.sendJson(res, 400, { error: "Partition invalide" });
      ctx.sendJson(res, 200, await listParticipations(runId));
    },

    // export PDF d'une séance (id) ou de la partition seule (sans id) : téléchargement, rien n'est enregistré
    "GET /api/chaoticum/pdf": async (_req, res, url) => {
      const runId = url.searchParams.get("run"), id = url.searchParams.get("id");
      if (!validId(runId) || (id !== null && !validId(id))) return ctx.sendJson(res, 400, { error: "Séance invalide" });
      try {
        const partition = await readPartition(runId);
        const participation = id ? await readParticipation(runId, id) : undefined;
        // copies d'écran des diapos incluses dans le PDF (archive locale, sinon médias Omeka S)
        const images = new Map<string, string>();
        for (const name of new Set<string>(partition.screens.flatMap((x: any) => (x.diapo?.screenshot ? [x.diapo.screenshot] : [])))) {
          try { images.set(name, `data:image/png;base64,${(await readFile(runId, name)).toString("base64")}`); } catch { /* copie d'écran absente */ }
        }
        // copies de la navigation dans les diapos (faites à l'enregistrement, sinon maintenant)
        const navCapturesMap = new Map<number, string>();
        if (participation) {
          const shots = await navCaptures(partition, { ...participation, id: participation.id ?? id }).catch(e => { console.warn("⚠️ Copies de la navigation :", (e as Error).message); return [] as number[]; });
          for (const n of shots) navCapturesMap.set(n, `data:image/png;base64,${fs.readFileSync(path.join(capturesDir(runId, participation.id ?? id!), captureName(n))).toString("base64")}`);
        }
        const when = (participation?.startedAt ?? partition.createdAt ?? "").slice(0, 10);
        const pdf = await renderPdf(sessionHtml({ partition, participation, images, navCaptures: navCapturesMap }), `${partition.title} — ${participation ? `séance du ${new Date(participation.startedAt).toLocaleString("fr-FR")}` : "partition"}`);
        const file = `${participation ? "seance" : "partition"}_${String(partition.title ?? "chaoticum").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w-]+/g, "_").slice(0, 60)}_${when}.pdf`;
        res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file}"`, "Content-Length": pdf.length });
        res.end(pdf);
      } catch (e) { ctx.sendJson(res, 502, { error: `PDF impossible : ${(e as Error).message}` }); }
    },

    "GET /api/chaoticum/participation": async (_req, res, url) => {
      const runId = url.searchParams.get("run"), id = url.searchParams.get("id");
      if (!validId(runId) || !validId(id)) return ctx.sendJson(res, 400, { error: "Séance invalide" });
      try { ctx.sendJson(res, 200, await readParticipation(runId, id)); }
      catch (e) { ctx.sendJson(res, 404, { error: (e as Error).message }); }
    },
  };
}
