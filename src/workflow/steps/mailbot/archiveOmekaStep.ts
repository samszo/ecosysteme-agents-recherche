import { createStep } from "@mastra/core/workflows";
import fs from "fs";
import path from "path";
import { mailbotConfig, type MailbotConfig } from "../../../config/mailbot";
import { getOmk, type Omk } from "../../../lib/omeka/omk";
import { uploadWithFallback } from "../../runs/importSynthesis";
import { readMessages, writeMessages, type MailMessage, type MessageUpdate } from "../../../lib/mail/store";

type Address = { address: string; name: string };

// vocabulaires des classes et propriétés utilisées, chargés s'ils ne font pas partie de ceux du client (foaf…)
async function loadVocabs(omk: Omk, terms: string[]) {
  const prefixes = new Set(terms.map(t => t.split(":")[0]!));
  for (const prefix of prefixes) {
    if (omk.props.some((p: any) => p["o:term"].startsWith(`${prefix}:`))) continue;
    await omk.getProps(prefix).catch(() => []);
    await omk.getClass(prefix).catch(() => []);
  }
}

// personnes : un item par adresse, retrouvé par foaf:mbox (mailto:adresse) ; nom complété s'il manquait
function personResolver(omk: Omk, config: MailbotConfig) {
  const cache = new Map<string, number>();
  const classId = omk.getClassByTerm(config.omeka.personClass)?.["o:id"];
  if (!classId || !omk.getPropByTerm("foaf:mbox")) throw new Error(`classe ${config.omeka.personClass} ou propriété foaf:mbox absente d'Omeka S (vocabulaire FOAF)`);
  const stats = { created: 0, found: 0 };
  const resolve = async (p: Address): Promise<number | null> => {
    const address = p.address.trim().toLowerCase();
    if (!address) return null;
    if (cache.has(address)) return cache.get(address)!;
    const mbox = `mailto:${address}`;
    let item = (await omk.searchItemsByProp("foaf:mbox", mbox, `resource_class_id=${classId}`))[0];
    if (item) {
      stats.found++;
      if (p.name && !item["foaf:name"]?.length) item = await omk.updateResource(item["o:id"], { "foaf:name": p.name }, "items", "PUT", item);
    } else {
      item = await omk.createItem({
        "o:resource_class": config.omeka.personClass,
        "dcterms:title": p.name || address,
        ...(p.name ? { "foaf:name": p.name } : {}),
        "foaf:mbox": { u: mbox, l: address },
      });
      stats.created++;
    }
    cache.set(address, item["o:id"]);
    return item["o:id"];
  };
  return { resolve, stats };
}

// items des personnes d'un message : expéditeur, destinataires et copies (sans doublon)
async function peopleOf(m: MailMessage, resolve: (p: Address) => Promise<number | null>) {
  const sender = await resolve(m.from);
  const recipients: number[] = [];
  for (const p of [...m.to, ...m.cc]) {
    const id = await resolve(p);
    if (id && !recipients.includes(id)) recipients.push(id);
  }
  return { sender, recipients };
}

// Omeka S : un item par message (identifiant = Message-ID), pièces jointes en médias, relié aux items foaf:Person de
// l'expéditeur et des destinataires ; reprend les messages pas encore archivés ou pas encore reliés
export const archiveOmekaStep = createStep({
  id: "archive-omeka",
  execute: async () => {
    const config = mailbotConfig;
    const empty = { archived: 0, existing: 0, linked: 0, people: 0, media: 0 };
    const todo = readMessages(config).filter(m => !m.omekaItemId || !m.omekaPeople);
    if (!todo.length) {
      console.log("📤 [OMEKA] Aucun message à archiver.");
      return { ...empty, errors: [] as string[] };
    }
    let omk: Omk, people: ReturnType<typeof personResolver>;
    const { emailClass, emailType, senderTerm, recipientTerm, personClass } = config.omeka;
    try {
      omk = await getOmk();
      await loadVocabs(omk, [personClass, "foaf:mbox", "foaf:name", senderTerm, recipientTerm]);
      people = personResolver(omk, config);
    } catch (e) {
      // Omeka indisponible : les messages restent dans l'archive locale et seront repris à l'exécution suivante
      console.warn("⚠️ [OMEKA] Archivage impossible :", (e as Error).message);
      return { ...empty, errors: [(e as Error).message] };
    }
    const hasClass = !!omk.getClassByTerm(emailClass);
    const recipient = omk.getPropByTerm(recipientTerm) ? recipientTerm : "dcterms:audience";
    const hasData = !!omk.getPropByTerm("curation:data");
    // items déjà connus (réponses : lien vers le message auquel elles répondent)
    const omekaIds = new Map(readMessages(config).filter(m => m.omekaItemId).map(m => [m.messageId, m.omekaItemId!]));
    console.log(`📤 [OMEKA] Archivage de ${todo.length} message(s)...`);
    const updates: MessageUpdate[] = [];
    const errors: string[] = [];
    let { archived, existing, linked, media } = empty;
    for (const m of todo) {
      try {
        const { sender, recipients } = await peopleOf(m, people.resolve);
        // idempotence : item déjà créé (exécution précédente, interrompue, autre poste) retrouvé par son numéro ou son identifiant
        let item: any = m.omekaItemId ? { "o:id": m.omekaItemId } : m.messageId ? (await omk.searchItemsByProp("dcterms:identifier", m.messageId))[0] : null;
        if (item) {
          // message archivé avant la création des personnes : liens ajoutés
          if (sender) await omk.addLinks(item["o:id"], senderTerm, [sender]);
          if (recipients.length) await omk.addLinks(item["o:id"], recipient, recipients);
          if (m.omekaItemId) linked++; else existing++;
        } else {
          const parent = m.inReplyTo ? omekaIds.get(m.inReplyTo) : null;
          item = await omk.createItem({
            ...(hasClass ? { "o:resource_class": emailClass } : {}),
            "dcterms:title": m.subject || "(sans sujet)",
            "dcterms:type": emailType,
            "dcterms:identifier": m.messageId || m.id,
            "dcterms:date": m.date,
            ...(sender ? { [senderTerm]: { rid: sender } } : {}),
            ...(recipients.length ? { [recipient]: recipients.map(rid => ({ rid })) } : {}),
            "dcterms:description": m.text || "(message sans texte)",
            ...(parent ? { "dcterms:relation": { rid: parent } } : {}),
            ...(hasData ? { "curation:data": JSON.stringify({ id: m.id, box: m.box, profile: m.profile ?? null, messageId: m.messageId, inReplyTo: m.inReplyTo, references: m.references, folder: m.folder, direction: m.direction, draftId: m.draftId ?? null }) } : {}),
          });
          archived++;
        }
        const itemId: number = item["o:id"];
        omekaIds.set(m.messageId, itemId);
        const attachments = [];
        for (const a of m.attachments) {
          if (a.omekaMediaId) continue;
          try {
            const buffer = fs.readFileSync(path.resolve(process.cwd(), a.path));
            const { media: md } = await uploadWithFallback(omk, itemId, { buffer, fileName: a.fileName, type: a.contentType }, {
              "dcterms:title": a.fileName, "dcterms:format": a.contentType, "dcterms:identifier": `${m.id}/${a.sha1}`,
            });
            attachments.push({ sha1: a.sha1, fileName: a.fileName, omekaMediaId: md["o:id"] });
            media++;
          } catch (e) {
            console.warn(`   ⚠️ Pièce jointe ${a.fileName} non déposée dans Omeka S :`, (e as Error).message);
          }
        }
        updates.push({ id: m.id, omekaItemId: itemId, omekaPeople: true, ...(attachments.length ? { attachments } : {}) });
      } catch (e) {
        errors.push(`${m.subject} : ${(e as Error).message}`);
        console.warn(`   ⚠️ Message « ${m.subject} » non archivé :`, (e as Error).message);
      }
    }
    if (updates.length) writeMessages(config, updates);
    console.log(`📤 [OMEKA] ${archived} item(s) créé(s), ${existing} déjà présent(s), ${linked} relié(s) après coup, ${media} pièce(s) jointe(s) déposée(s) ; personnes : ${people.stats.created} créée(s), ${people.stats.found} retrouvée(s)`);
    return { archived, existing, linked, people: people.stats.created, media, errors };
  },
});
