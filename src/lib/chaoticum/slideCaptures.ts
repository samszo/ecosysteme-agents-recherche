// Copies d'écran de la navigation enregistrée dans les diapos (vues, éléments révélés ou masqués, pages web) :
// Chromium rejoue chaque passage sur une diapo dans un iframe (pont chaoticum_bridge.js de ConfErrance), applique
// les actions une à une et photographie la diapo après chacune ; fichiers gardés sur disque (pas refaits)
import fs from "fs";
import path from "path";
import type { Browser, Page } from "playwright";

// actions qui changent ce que l'on voit (les sons ne donnent pas de copie d'écran)
export const VISUAL_ACTIONS = new Set(["slide", "showCache", "cache", "showWebPage", "closeWebPage", "click", "close", "encadre", "decadre", "scroll"]);

export interface CaptureOptions {
  // taille de la fenêtre (celle des copies d'écran des diapos)
  viewport: { width: number; height: number };
  // attente minimale après une action ; une transition de vue est en plus attendue jusqu'à son terme
  settleMs: number;
  // attente après l'ouverture d'une page web
  webPageMs: number;
  // nombre maximal de copies par séance
  max: number;
}

// nom du fichier de la copie de l'action n° i de slideNav
export const captureName = (i: number) => `nav_${String(i).padStart(3, "0")}.png`;

const validId = (id: unknown) => typeof id === "string" && /^[\w.:-]{1,120}$/.test(id);
const validK = (k: unknown) => Number.isInteger(k) && (k as number) >= 0;
const validPos = (v: unknown) => Number.isFinite(Number(v)) && Number(v) >= 0;
// élément désigné par son id ou son rang dans le document de la diapo
const elementRef = (a: any) => (validId(a.id) ? { id: a.id } : validK(a.k) ? { k: a.k } : null);
const validUrl = (u: unknown) => typeof u === "string" && u.length <= 2000 && /^https?:\/\//i.test(u);

// commande envoyée au pont pour une action enregistrée (null : action inconnue ou invalide)
function command(a: any): Record<string, unknown> | null {
  switch (a.type) {
    case "slide": return Number.isFinite(Number(a.slide)) ? { command: "slide", slide: Number(a.slide) } : null;
    case "click": return Number.isInteger(Number(a.n)) ? { command: "click", n: Number(a.n) } : null;
    case "showCache": case "cache": return validId(a.id) ? { command: a.type, id: a.id } : null;
    case "showWebPage": case "playSon": return validUrl(a.url) ? { command: a.type, url: a.url } : null;
    case "closeWebPage": case "close": case "soundClose": return { command: a.type };
    case "encadre": case "decadre": { const r = elementRef(a); return r ? { command: a.type, ...r } : null; }
    case "scroll": return validPos(a.x) && validPos(a.y) ? { command: "scroll", x: Number(a.x), y: Number(a.y), ...(elementRef(a) ?? {}) } : null;
    default: return null;
  }
}

// passages sur une diapo et actions de chacun (même découpage que le rejeu du lecteur)
export interface NavPassage { url: string; index: number; actions: any[] }
export function navPassages(partition: any, participation: any): NavPassage[] {
  const nav: any[] = participation?.slideNav ?? [];
  return (participation?.events ?? []).flatMap((ev: any) => {
    const screen = partition.screens?.[ev.index];
    if (!screen?.diapo?.url || !validUrl(screen.diapo.url)) return [];
    const from = new Date(ev.enteredAt).getTime(), to = ev.leftAt ? new Date(ev.leftAt).getTime() : Infinity;
    const actions = nav.map((a, i) => ({ ...a, i })).filter(a => { const t = new Date(a.at).getTime(); return a.screen === ev.index && t >= from && t < to; });
    return actions.length ? [{ url: screen.diapo.url as string, index: ev.index as number, actions }] : [];
  });
}

// page qui contient la diapo dans un iframe : le pont ne s'active que dans un iframe
async function openFrame(page: Page, url: string, viewport: CaptureOptions["viewport"]) {
  await page.setContent(`<!doctype html><html><body style="margin:0;overflow:hidden">
    <iframe id="f" src="${url.replace(/"/g, "&quot;")}" style="border:0;width:${viewport.width}px;height:${viewport.height}px"></iframe>
    <script>window.__bridge = false; addEventListener("message", e => { if (e.data && e.data.chaoticum === "svg-slides" && e.data.type === "ready") window.__bridge = true; });</script>
    </body></html>`);
  await page.waitForFunction("window.__bridge === true", null, { timeout: 30000 })
    .catch(() => { throw new Error("la diapo ne répond pas : pont chaoticum_bridge.js absent du site des diapos (non publié ?)"); });
}
// fin de la transition de vue : cadrage du SVG (viewBox) inchangé pendant 400 ms, au plus 10 s
async function waitStill(page: Page) {
  const frame = page.frames().find(f => f !== page.mainFrame());
  if (!frame) return;
  const box = () => frame.evaluate(() => document.querySelector("svg")?.getAttribute("viewBox") ?? "").catch(() => "");
  let last = await box();
  for (let t = 0, still = 0; t < 10000 && still < 400; t += 200) {
    await page.waitForTimeout(200);
    const now = await box();
    still = now === last ? still + 200 : 0;
    last = now;
  }
}
const send = (page: Page, msg: Record<string, unknown>) =>
  page.evaluate(m => (document.getElementById("f") as HTMLIFrameElement).contentWindow!.postMessage({ chaoticum: "svg-slides-command", ...m }, "*"), msg);

// copies manquantes de la séance, écrites dans dir ; renvoie les numéros d'action qui ont une copie
export async function captureSlideNav(partition: any, participation: any, dir: string, o: CaptureOptions): Promise<number[]> {
  const passages = navPassages(partition, participation);
  const wanted: number[] = passages.flatMap(p => p.actions.filter((a: any) => VISUAL_ACTIONS.has(a.type)).map((a: any) => a.i as number)).slice(0, o.max);
  const missing = new Set<number>(wanted.filter((i: number) => !fs.existsSync(path.join(dir, captureName(i)))));
  if (missing.size) {
    fs.mkdirSync(dir, { recursive: true });
    const { chromium } = await import("playwright");
    let browser: Browser | null = null;
    try {
      browser = await chromium.launch();
      for (const p of passages) {
        if (!p.actions.some((a: any) => missing.has(a.i))) continue;
        const page = await browser.newPage({ viewport: o.viewport });
        try {
          await openFrame(page, p.url, o.viewport);
          await send(page, { command: "mute", muted: true });
          await waitStill(page);
          // les actions du passage sont toutes rejouées (l'état de la diapo dépend des précédentes)
          for (const a of p.actions) {
            const c = command(a);
            if (!c) continue;
            await send(page, c);
            if (!VISUAL_ACTIONS.has(a.type) || !wanted.includes(a.i)) continue;
            await page.waitForTimeout(a.type === "showWebPage" ? o.webPageMs : o.settleMs);
            await waitStill(page);
            if (missing.has(a.i)) fs.writeFileSync(path.join(dir, captureName(a.i)), await page.screenshot({ type: "png" }));
          }
        } catch (e) {
          console.warn(`⚠️ Copies de la navigation (${p.url}) :`, (e as Error).message);
        } finally {
          await page.close().catch(() => {});
        }
      }
    } finally {
      await browser?.close().catch(() => {});
    }
  }
  return wanted.filter((i: number) => fs.existsSync(path.join(dir, captureName(i))));
}

// description d'une action pour le PDF
export function actionLabel(a: any): string {
  switch (a.type) {
    case "slide": return `Vue ${a.slide}`;
    case "showCache": return `Élément révélé (${a.id})`;
    case "cache": return `Élément masqué (${a.id})`;
    case "showWebPage": return `Page web : ${a.url}`;
    case "closeWebPage": case "close": return "Page web fermée";
    case "click": return `Clic sur l'élément ${a.n}`;
    case "playSon": return `Son : ${a.url}`;
    case "encadre": return `Élément encadré (${a.id ?? `n° ${a.k}`})`;
    case "decadre": return `Cadre retiré (${a.id ?? `n° ${a.k}`})`;
    case "scroll": return `Défilement${a.id || a.k !== undefined ? ` de l'élément ${a.id ?? `n° ${a.k}`}` : ""} (${a.x}, ${a.y})`;
    default: return String(a.type);
  }
}
