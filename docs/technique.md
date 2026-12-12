# Documentation technique

Écosystème d'agents IA pour la production d'articles scientifiques (Laboratoire Paragraphe, Université Paris 8). Le projet est écrit en **TypeScript**, exécuté par **tsx** sous **Node.js 22+**, et orchestré par des workflows **Mastra**. Les modèles de langage sont ceux de l'**API Albert** (compatible OpenAI), les sources viennent de **Zotero** et les résultats sont archivés dans **Omeka S**.

Quatre applications partagent ce socle, chacune avec son workflow, son lanceur, sa page et son serveur :

| Application | Workflow | Lanceur | Page | Serveur | Section |
|---|---|---|---|---|---|
| Atelier d'articles | `paperProductionWorkflow` (`src/workflow/paperProductionWorkflow.ts`) | `src/runners/paper.ts` | `paper.html` | `PORT` 7272 | 2 |
| exploZoteroAnno | `exploWorkflow` (`src/workflow/exploWorkflow.ts`) | `src/runners/explo.ts` | `explo.html` | `EXPLO_PORT` 7273 | 12 |
| chaoticumSeminario | `chaoticumWorkflow` (`src/workflow/chaoticumWorkflow.ts`) | `src/runners/chaoticum.ts` | `chaoticum.html`, `jouer.html` | `CHAOTICUM_PORT` 7276 | 13 |
| mailbot | `mailbotWorkflow` (`src/workflow/mailbotWorkflow.ts`) | `src/runners/mailbot.ts` | `mailbot.html` | `MAILBOT_PORT` 7278 | 14 |

Elles partagent (l'Atelier et exploZoteroAnno) l'étape `fetch-literature` (lecture de la collection Zotero et enregistrement dans Omeka S), les bibliothèques de `src/lib/`, le comptage des tokens et l'estimation du coût, l'enregistrement des configurations d'exécution et le serveur `src/ui/server.ts`.

## 1. Architecture

```mermaid
flowchart LR
    subgraph Client
        NAV[Navigateur]
    end
    subgraph S1["Serveur paper : src/ui/server.ts (7272)"]
        UI1[API HTTP + paper.html]
        CFG1[(.env<br/>workflow.config.json)]
    end
    subgraph S2["Serveur explo : src/ui/server.ts explo (7273)"]
        UI2[API HTTP + explo.html]
        CFG2[(.env + .env.explo<br/>explo.config.json)]
    end
    subgraph T1["Processus enfant : runners/paper.ts"]
        WF1[paperProductionWorkflow]
    end
    subgraph T2["Processus enfant : runners/explo.ts"]
        WF2[exploWorkflow]
    end
    AG[Agents]
    TL[Outils et bibliothèques]
    NAV -- HTTP / SSE --> UI1
    NAV -- HTTP / SSE --> UI2
    UI1 -- lit / écrit --> CFG1
    UI2 -- lit / écrit --> CFG2
    UI1 -- spawn tsx --> WF1
    UI2 -- spawn tsx --> WF2
    WF1 & WF2 --> AG
    WF1 & WF2 --> TL
    AG -- chat completions --> ALB[(API Albert)]
    TL -- API web v3 --> ZOT[(Zotero)]
    TL -- API REST --> OMK[(Omeka S)]
    WF1 & WF2 -- fichiers résultats --> FS[(répertoire de données)]
    UI1 & UI2 -- lit --> FS
```

- **Interface** (`src/ui/server.ts`) : serveur `node:http` sans dépendance, lancé une fois par application (voir *Un serveur par application*), qui gère les connexions et la configuration de son application, lance son workflow dans un **processus enfant** (la configuration et les connexions sont ainsi relues à chaque exécution), diffuse le journal en **Server-Sent Events** et sert les résultats.
- **Lanceurs** (`src/runners/paper.ts`, `src/runners/explo.ts`) : enregistrent la configuration dans Omeka S, exécutent le workflow Mastra, produisent les fichiers de résultats (graphe sigma.js ou réseau d3.js, rapport de traitement…) et importent les documents de fin d'analyse dans l'item de configuration de l'exécution.
- **Paramètres de connexion** : page commune `src/ui/public/settings.html`, servie par chaque serveur sur `/parametres` ; elle enregistre les connexions de l'application qui la sert (`.env`, ou `.env.explo` pour exploZoteroAnno). Les pages des applications n'enregistrent que leur configuration.
- **RAG Albert** (exploZoteroAnno) : l'indexation est une étape du workflow (processus enfant) ; la consultation, les modèles de prompt et l'enregistrement des réponses sont des routes du serveur (`src/lib/rag/ragQuery.ts`), qui appellent directement Albert et Omeka S avec les connexions du serveur.
- **Répertoire de données** : le répertoire courant. En local c'est la racine du projet ; dans Docker c'est le volume `/data`, le code étant dans `/app`.

## 2. Le workflow de l'Atelier d'articles

Le workflow exploZoteroAnno est décrit à la section 12.

```mermaid
flowchart TD
    IN([cfpUrl, cfpFile, cfpText,<br/>zoteroCollection]) --> P1
    subgraph P1[parallèle]
        S1[analyze-cfp<br/>fetchCfp + aapAnalystAgent<br/>→ AttenduAPP]
        S2[fetch-literature<br/>fetchZoteroData]
    end
    P1 --> P2
    subgraph P2[parallèle]
        S3[build-wiki<br/>buildLLMWiki + cleanGraph]
        S4[kappa-analysis<br/>fetchOmekaAnnotations + calculateFleissKappa<br/>+ kappaAnalystAgent]
    end
    P2 --> S5[normalize-okf<br/>exportToOpenKnowledge]
    S5 --> S6[draft-paper<br/>compileCollection + writerAgent<br/>→ PropAPP]
    S6 --> S7[review-paper<br/>epistemologistAgent]
    S7 --> OUT([relecture, graphe sigma.js,<br/>rapport de traitement])
```

Défini dans `src/workflow/paperProductionWorkflow.ts`, étapes dans `src/workflow/steps/`. Règles de passage des données dans Mastra :

- après un `.parallel([...])`, l'étape suivante reçoit `{ "<id étape>": sortie, ... }` ;
- après un `.then(...)`, elle reçoit directement la sortie de l'étape précédente ;
- `getStepResult("<id>")` donne accès à la sortie de n'importe quelle étape antérieure (utilisé par `draft-paper`).

| Étape | Fichier | Entrées | Sorties principales |
|---|---|---|---|
| `analyze-cfp` | `analyzeCfpStep.ts` | paramètres de l'appel | `cfpAnalysis` (AttenduAPP), `aapItemId`, `aapTitle`, `aapUrl` |
| `fetch-literature` | `fetchLiteratureStep.ts` | `zoteroCollection` | `articles[]`, `collectionItemId` |
| `build-wiki` | `buildWikiStep.ts` | articles, AttenduAPP | `conceptGraph`, `extractedKeys`, `wikiMetadata` |
| `kappa-analysis` | `kappaAnalysisStep.ts` | `collectionItemId` | `kappa`, `confusions`, `summary` |
| `normalize-okf` | `normalizeOkfStep.ts` | graphe, articles | `exportResult` (`omekaIds`, `stats`) |
| `draft-paper` | `draftPaperStep.ts` | graphe + `getStepResult` | `draft` (PropAPP), `proposal` |
| `review-paper` | `reviewPaperStep.ts` | PropAPP, AttenduAPP | `finalReview` |

**Instructions des agents.** Chaque agent exporte ses instructions par défaut (`XXX_INSTRUCTIONS`) et les passe à Mastra par `overridable(id, défaut)` (`src/agents/overrides.ts`) : un argument dynamique, évalué à chaque génération, qui lit `agents.config.json` (`AGENTS_CONFIG_FILE`, commun aux trois applications ; seuls les textes différents des défauts y sont gardés). Une demande peut aussi y être modifiée quand l'étape la construit avec `agentText(id, "prompt", défaut)` (Animateur de discussion). L'onglet **Workflow** de chaque application les modifie : `GET /api/workflow` renvoie le diagramme de l'application (`DIAGRAMS` et `AGENTS` dans `src/workflow/diagrams.ts`, à tenir à jour avec les `.then()` / `.parallel()` des workflows) avec les textes en vigueur, `POST /api/workflow/agent` enregistre ou rétablit (`reset`) ceux d'un agent ; le dessin et le formulaire sont dans `src/ui/public/workflowDiagram.js`. L'assistant RAG d'exploZoteroAnno (appel direct à Albert, `ragQuery`) y figure sous l'id `rag-assistant` : ses instructions par défaut sont `rag.system`.

Les outils sont appelés **directement** par les étapes (`outil.execute({ data })`) : les données brutes circulent entre les étapes sans passer par un modèle. Les agents ne reçoivent que ce qu'ils doivent rédiger ou analyser.

## 3. Organisation du code

```
src/
├── agents/                   agents Mastra, un fichier par agent (index.ts ré-exporte) ; overrides : instructions et demandes modifiées (agents.config.json)
├── config/
│   ├── index.ts              configuration de l'Atelier (defaultWorkflowConfig, workflowConfig, outputPath)
│   ├── explo.ts              configuration d'exploZoteroAnno (defaultExploConfig, exploConfig, exploGrid)
│   ├── chaoticum.ts          configuration de chaoticumSeminario (defaultChaoticumConfig, chaoticumConfig, SCREEN_TYPES)
│   ├── mailbot.ts            configuration de mailbot (defaultMailbotConfig, mailbotConfig, fillName)
│   ├── models.ts             modèles Albert (analytique, rapide)
│   └── store.ts              fusion avec workflow.config.json / explo.config.json
├── lib/                      fonctions et clients utilisés par les outils et les étapes (hors outils Mastra)
│   ├── chaoticum/            slides (présentations, #numSlide-max, copies d'écran), citations, partition, grist, random
│   ├── analysis/             cleanGraph, annotationPositions (grille de couleurs), colorTension (tension entre couleurs), codebook (grille kappa)
│   ├── extraction/           pdfExtract, attachmentExtract, zip, chunkText
│   ├── mail/                 mailbot : imap (lecture, copie des envois), smtp (envoi), store (index des messages, brouillons), generate (rédaction, envoi, notification), cron
│   ├── metrics/              usage (tokens), impact (énergie, carbone, argent)
│   ├── omeka/                omk (client), oaAnnotations, conceptIndex, conceptStore, zoteroCollections, verify
│   ├── albert/               albert (client de l'API Albert : collections, documents, recherche, complétions)
│   ├── rag/                  ragIndex (indexation d'une collection), ragQuery (modèles de prompt, consultation, réponses)
│   ├── visualization/        graphViz (graphology, sigma.js), forceGraphHtml (d3.js)
│   └── zotero/               zotero (client), zoteroToOmeka (correspondance des métadonnées), duplicates (doublons)
├── tools/                    outils Mastra uniquement (index.ts ré-exporte)
├── workflow/
│   ├── paperProductionWorkflow.ts   assemblage de l'Atelier d'articles
│   ├── exploWorkflow.ts             assemblage d'exploZoteroAnno
│   ├── chaoticumWorkflow.ts         assemblage de chaoticumSeminario
│   ├── steps/
│   │   ├── common/           fetchLiteratureStep (partagée)
│   │   ├── paper/            analyzeCfp, buildWiki, kappaAnalysis, normalizeOkf, draftPaper, reviewPaper
│   │   ├── explo/            participation, collaboration, ragIndex, themes
│   │   ├── chaoticum/        material (citations, diapos, copies d'écran), compose (vision, questions, diagrammes)
│   │   └── mailbot/          fetchMails, archiveOmeka, zoteroAttachments, mailRagIndex, draftReplies, composeMail
│   ├── reports/              paperReport, exploReport, chaoticumReport, mailbotReport, annotationGuide
│   └── runs/                 saveWorkflowConfig (item Omeka), importSynthesis (médias), history (historique local)
├── runners/                  lanceurs : paper.ts (npm start), explo.ts (npm run explo), chaoticum.ts (npm run chaoticum), mailbot.ts (npm run mailbot)
└── ui/
    ├── server.ts             serveur d'une application (npm run ui / ui:explo / ui:chaoticum)
    ├── chaoticumRoutes.ts    routes de chaoticumSeminario (partitions, lecteur, contributions, séances)
    ├── mailbotRoutes.ts      routes et planification de mailbot (brouillons, archives, exécutions, cron)
    └── public/               paper.html, explo.html, explo-public.html (page publique des analyses), exploResults.js (rendu partagé des résultats explo),
                              chaoticum.html, jouer.html (lecteur), mailbot.html, settings.html (page Paramètres commune)
```

Hors de `src/` : `docs/` (documentation, `grille_annotation.md`), `scripts/build-docs.ts`, `scripts/captures-docs.ts` (copies d'écran du guide, `docs/img/`), `docker/entrypoint.sh`, `.vscode/launch.json` (configurations de débogage des workflows et des serveurs), `install/` (instance Omeka S préparée, distribuée à part). Les fichiers produits vont dans `resultats/atelier/`, `resultats/explo/`, `resultats/chaoticum/` et `resultats/mailbot/` (réglages `outputDir`), dans le répertoire de données : la racine du projet en local, le volume `data/` avec Docker.

### Agents (`src/agents/`)

| Agent | Modèle | Rôle |
|---|---|---|
| `aapAnalystAgent` | analytique | analyse des attendus de l'appel (AttenduAPP, markdown) |
| `writerAgent` | analytique | rédaction de PropAPP selon le plan, citations Pandoc |
| `epistemologistAgent` | analytique | relecture critique de PropAPP au regard d'AttenduAPP |
| `kappaAnalystAgent` | analytique | bilan de l'accord inter-juges et recommandations de recalibrage |
| `discussionAgent` | analytique | exploZoteroAnno : thèmes de discussion à partir des passages convergents et divergents |
| `slideDescriberAgent` | vision (`models.vision`) | chaoticumSeminario : titre, mots-clés et description d'une diapo à partir de sa copie d'écran (index des diapos, génération sans index) |
| `curatorAgent` | analytique | chaoticumSeminario : requêtes de recherche dans les index RAG à partir du thème ; choix des citations et présentations les plus proches du thème |
| `frameAgent` | analytique | chaoticumSeminario : écrans de cadre de la séance — introduction, argumentaire général (résumé et étapes), conclusion — à partir de toute la partition et du thème ; nouveau texte d'un écran de cadre dans l'éditeur |
| `translatorAgent` | analytique | chaoticumSeminario : langue de chaque citation et traduction dans la langue de la partition (génération, citation changée dans l'éditeur) |
| `screenTranslatorAgent` | analytique | chaoticumSeminario : traduction à la demande des textes de l'écran ouvert dans l'éditeur (bouton « Traduire l'écran »), dans la langue choisie, y compris les textes d'une diapo |
| `seminarioAgent` | analytique | chaoticumSeminario : choix des citations et diapos les plus cohérentes d'une séquence, question courte, intention, diagramme (nœuds et liens) ; nouvelles propositions de l'éditeur d'écran |
| `editorAgent` | rapide | chaoticumSeminario : raccourcit une question de plus de 15 mots |
| `contradictorAgent` | analytique (`mailbot.models.analytics`) | mailbot : réponse contradictoire argumentée à un mail reçu par le mailbot d'une adresse autorisée (sujet, corps, objections et extraits), brouillon soumis à l'administrateur |
| `mailComposerAgent` | analytique (`mailbot.models.analytics`) | mailbot : mail adressé au groupe à l'initiative de mailbot, à partir des archives (échanges du mailbot et historique du chercheur), du RAG et de la collection Zotero |
| `researcherProfileAgent` | analytique (`mailbot.models.analytics`) | mailbot (Réglages › Profils, route `orcid-profile`) : présentation d'un chercheur pour les agents (nom, paragraphe) résumée depuis sa fiche ORCID publique (`src/lib/orcid/orcid.ts` : API publique `pub.orcid.org/v3.0/<id>/record`, sans clé ; biographie, mots-clés, liens, parcours, financements, `orcid.worksLimit` travaux les plus récents) |

Les agents de chaoticumSeminario portent les consignes stables (rôle, style, contraintes) ; les étapes ne leur passent que les données et le schéma de sortie. Ils sont appelés par `askAgent` (`src/agents/ask.ts`) : modèle de la configuration passé par le contexte de requête (`requestContext.set("model", …)`, l'agent le lit dans sa fonction `model`), sortie structurée (`structuredOutput: { schema }`, validée par zod) et comptage des tokens (`recordUsage`). Les appels envoyés à Albert sont identiques à un appel direct (consignes en message système, `response_format` JSON, images en `image_url`).
| `librarianAgent`, `wikiArchitectAgent`, `ontologistAgent` | rapide / analytique | agents outillés disponibles pour un usage conversationnel |

### Outils (`src/tools/`) et bibliothèques (`src/lib/`)

Les **outils** (`fetchCfp`, `fetchZoteroData`, `buildLLMWiki`, `exportToOpenKnowledge`, `compileCollection`, `fetchOmekaAnnotations`, `calculateFleissKappa`, `computeParticipation`, `analyzeCollaboration`) sont des outils Mastra : appelables par les agents, ils sont exécutés directement par les étapes. Les autres modules sont des bibliothèques de `src/lib/`.

| Module | Rôle |
|---|---|
| `fetchCfp` | télécharge ou lit l'appel (fichier local prioritaire sur l'URL), extrait le texte, crée ou met à jour l'item Omeka de l'appel ; redépose le document original si son empreinte SHA-256 a changé |
| `fetchZoteroData` | parcourt la collection, regroupe les doublons (option `mergeDuplicates`), extrait chaque pièce jointe, fusionne annotations et notes, enregistre documents, annotations et médias dans Omeka |
| `duplicates` | `groupDuplicates` : documents en double d'une collection (fichier, DOI, URL, titre et année), exemplaire principal |
| `attachmentExtract` | extraction par format : PDF, page web enregistrée (zip), HTML, DOCX, ODT, EPUB, texte, image |
| `pdfExtract` | PDF.js : texte, surlignages (reconstruction par quadPoints), notes, auteur, images (encodage PNG via zlib) |
| `zip` | lecteur ZIP minimal (répertoire central + zlib) |
| `zotero` | client de l'API Zotero v3 : bibliothèque personnelle ou de groupe, pagination, notes, annotations, BibTeX ; écriture (mailbot) : `createCollection`, `createItems` (`Zotero-Write-Token`), `uploadAttachment` (protocole d'upload : autorisation, dépôt, enregistrement) |
| `zoteroToOmeka` | correspondance métadonnées Zotero → dcterms / bibo / curation |
| `zoteroCollections` | items Omeka des collections Zotero (création à la demande, sous-collections) |
| `omk` | client de l'API REST Omeka S (formatage des valeurs, liens, upload de médias) |
| `oaAnnotations` | enregistrement et relecture des `oa:Annotation` |
| `buildLLMWiki` | extraction Map-Reduce des concepts (annotations par positionnement, marqueurs, extraits de texte) |
| `cleanGraph` | nettoyage déterministe puis sémantique (modèle analytique) du graphe |
| `conceptIndex` | recherche d'un concept existant (identifiant ou titre) avant création |
| `conceptStore` | relecture du graphe d'un document déjà extrait |
| `exportToOpenKnowledge` | concepts, relations, liens document → concepts, date d'extraction |
| `annotationPositions` | couleur → positionnement (distance RVB) |
| `codebook` | codes de la grille d'annotation (kappa) |
| `fetchOmekaAnnotations` | annotations codées par juge, regroupées par phrase (similarité de Jaccard) |
| `calculateFleissKappa` | kappa de Fleiss (nombre de juges variable), kappa de Cohen, CSV des désaccords |
| `compileCollection` | références BibTeX, citations, mots-clés, auteurs pour PropAPP |
| `chunkText` | découpage des textes en extraits avec chevauchement |
| `computeParticipation` | exploZoteroAnno : participation par collaborateur, document, couleur de la grille et semaine |
| `analyzeCollaboration` | exploZoteroAnno : passages communs, convergences et divergences, kappa, réseau collaborateurs–documents |

### Comptage des tokens (`src/lib/metrics/usage.ts`)

Chaque appel à un modèle, dans l'un ou l'autre workflow, enregistre sa consommation avec `recordUsage(source, modèle, usage)` : `totalUsage` pour les agents Mastra (appels d'outils compris), `usage` pour `generateObject` du SDK `ai`. Le workflow tourne dans un seul processus : le compteur est partagé par toutes les étapes, et `usageSummary()` fournit le détail par traitement et par modèle au rapport de traitement, à l'item de configuration (`curation:data`, JSON) et à l'historique. Un appel en erreur n'est pas compté. Côté serveur, `captureUsage(fn)` mesure la consommation des seuls appels d'une action (contexte `AsyncLocalStorage` : deux requêtes simultanées ne se mélangent pas) ; c'est ainsi que l'éditeur d'écran de chaoticumSeminario compte le coût de ses traitements IA.

### Estimation du coût (`src/lib/metrics/impact.ts`)

`estimateImpact(usageSummary())` convertit les tokens de chaque modèle en énergie, carbone et argent, avec les hypothèses de `config.costs` :

- énergie par token (J) = 2 × paramètres actifs × 10⁹ ÷ (`hardware.flopsPerJoule` × `hardware.utilization`) × `hardware.pue` ;
- émissions (g CO₂e) = énergie (kWh) × `carbonIntensity` ; coût de l'électricité = énergie (kWh) × `electricityPrice` ;
- coût équivalent API = tokens d'entrée × `inputPricePerM` + tokens de sortie × `outputPricePerM` (par million) ; un modèle absent de `costs.models` prend les valeurs de `costs.fallback`.

Le résultat alimente la section « Coût du traitement » du rapport, l'item de configuration (`curation:data`, avec les tokens) et l'historique.

### Historique des exécutions (`src/workflow/runs/history.ts`)

À la fin de chaque exécution de l'Atelier d'articles, `src/runners/paper.ts` ajoute une entrée à `workflow.history.json` (répertoire de données, 500 entrées au plus ; chemin modifiable par `WORKFLOW_HISTORY_FILE`) : identifiant, dates, statut, paramètres d'entrée, appel (titre, item), collection, configuration, titre de la proposition, tokens. L'interface fusionne cet historique avec les items de configuration d'Omeka S (`GET /api/history`) et regroupe les exécutions par appel (lien, fichier ou empreinte du texte). exploZoteroAnno ne tient pas d'historique local : ses exécutions sont retrouvées par leurs items de configuration dans Omeka S.

## 4. Extraction des documents

```mermaid
flowchart TD
    A[Pièce jointe Zotero] --> B{linkMode}
    B -- linked_url --> L[Lien sans fichier :<br/>métadonnées seules]
    B -- fichier --> C[Téléchargement /items/KEY/file]
    C --> D{Type}
    D -- PDF --> P[pdfExtract : texte,<br/>surlignages, notes, images]
    D -- page web --> H{Archive zip ?}
    H -- oui --> HZ[readZip → page principale<br/>+ images affichées]
    H -- non --> HT[HTML]
    HZ --> MC[mainContent : zone d'article<br/>article-texte, entry-content, article, main]
    HT --> MC
    D -- DOCX / ODT --> X[XML + commentaires<br/>+ images]
    D -- EPUB --> E["ordre de lecture (spine)<br/>+ images du manifeste"]
    D -- texte / image / autre --> T[texte brut, image, ou dépôt seul]
    P --> M[Fusion : annotations du fichier<br/>+ lecteur Zotero + notes de la notice]
    MC --> M
    X --> M
    E --> M
    T --> M
    M --> O[Item Omeka : métadonnées de la notice,<br/>texte, oa:Annotation, médias]
```

Clé de fusion des annotations : phrase normalisée, commentaire, auteur et code (deux juges peuvent annoter la même phrase). Quand les doublons sont fusionnés (exploZoteroAnno), seul l'exemplaire principal de chaque groupe suit ce parcours ; les annotations du lecteur, les notes, les annotations incrustées dans les PDF et les marqueurs des autres exemplaires sont ajoutés à la fusion (voir section 12). Les codes de la grille présents dans les marqueurs sont séparés des marqueurs ordinaires (`splitCodes`).

## 5. Graphe de concepts

```mermaid
flowchart LR
    A[Articles] --> M0[Marqueurs Zotero<br/>→ nœuds verrouillés]
    A --> R{curation:access<br/>renseigné ?}
    R -- oui --> RL[Relecture Omeka :<br/>dcterms:subject + dcterms:relation]
    R -- non --> P0[Phase 0 : annotations<br/>regroupées par positionnement]
    P0 --> P1[Phase 1 : extraits de texte<br/>modèle rapide, schéma JSON]
    P1 --> RED[Reduce : fusion,<br/>sources par nœud]
    M0 --> RED
    RL --> RED
    RED --> C1[Nettoyage déterministe :<br/>markdown, identifiants,<br/>boucles, doublons]
    C1 --> C2[Nettoyage sémantique :<br/>modèle analytique par lots<br/>libellés, fusions, suppressions]
    C2 --> C3[Suppression des nœuds isolés]
    C3 --> G[Graphe final]
```

- Les nœuds **verrouillés** (marqueurs) et **connus** (déjà dans Omeka) ne sont ni renommés ni supprimés par le nettoyage sémantique.
- Chaque nœud garde ses `sources` (clés Zotero des pièces jointes) à travers les fusions : elles servent aux liens `dcterms:subject`.
- Un article n'est marqué extrait (`curation:access`) qu'après une extraction sans erreur et l'export de ses concepts.

## 6. Accord inter-juges

```mermaid
flowchart LR
    A[oa:Annotation<br/>dcterms:creator = juge<br/>curation:type = code] --> B[Regroupement par phrase<br/>Jaccard ≥ unitSimilarity]
    B --> C[Un code par juge et par phrase]
    C --> D[Phrases codées<br/>par ≥ 2 juges]
    D --> E[Kappa de Fleiss<br/>n juges variable]
    D --> F[Kappa de Cohen<br/>si 2 juges]
    E --> G[CSV des désaccords,<br/>confusions, bilan de l'agent]
    F --> G
```

Kappa de Fleiss généralisé : P̄ = moyenne des Pᵢ = (Σⱼ nᵢⱼ² − nᵢ) / (nᵢ(nᵢ − 1)), Pₑ = Σⱼ pⱼ² avec pⱼ = Σᵢ nᵢⱼ / Σᵢ nᵢ. Le calcul est validé sur l'exemple de référence de Fleiss (κ = 0,210) et celui de Cohen (κ = 0,4).

## 7. Proposition d'article (PropAPP)

```mermaid
sequenceDiagram
    participant S as draft-paper
    participant Z as Zotero
    participant W as writerAgent
    participant O as Omeka S
    S->>Z: items/top?include=data,bibtex,citation
    Z-->>S: BibTeX (clés de citation) + citations APA
    S->>S: citations (passages, notes « … » § n),<br/>mots-clés, auteurs (annotateurs)
    S->>W: AttenduAPP, plan, mots-clés, références,<br/>citations, résumé du graphe (balises)
    W-->>S: texte markdown selon le plan
    S->>S: assemblage : YAML, texte, annexe des citations,<br/>références (::: {#refs}) + BibTeX
    S->>O: médias PropAPP.md et PropAPP.bib<br/>dans l'item de l'appel
```

PropAPP est compatible **Pandoc** : `pandoc PropAPP.md --citeproc -o PropAPP.docx` produit un document avec la bibliographie (le fichier `PropAPP.bib` doit être à côté).

## 8. Modèle de données Omeka S

```mermaid
erDiagram
    COLLECTION {
        classe bibo_Collection
        dcterms_title nom "nom de la collection Zotero"
        dcterms_identifier cle "clé de la collection"
        dcterms_isPartOf lien "collection parente"
    }
    DOCUMENT {
        classe bibo_AcademicArticle "ou BookSection, Webpage…"
        dcterms_identifier cle "clé de la pièce jointe (et des doublons)"
        dcterms_creator auteurs "métadonnées de la notice"
        dcterms_description texte "texte extrait"
        curation_access date "date d'extraction"
        curation_tag marqueurs "marqueurs Zotero"
    }
    ANNOTATION {
        classe oa_Annotation
        oa_exact passage "phrase surlignée"
        oa_bodyValue note "commentaire ou note"
        oa_styleClass couleur "couleur du surlignage"
        curation_category position "positionnement"
        curation_type code "code de la grille"
        dcterms_creator juge "auteur de l'annotation"
        dcterms_created date "date de l'annotation"
    }
    CONCEPT {
        classe skos_Concept
        dcterms_identifier id "identifiant normalisé"
        dcterms_title libelle "libellé"
        dcterms_type categorie "concept, auteur, marqueur…"
    }
    APPEL {
        classe bibo_CallForPapers "repli bibo:Document"
        dcterms_identifier url "lien de l'appel"
        dcterms_description texte "texte de l'appel"
        medias fichiers "AttenduAPP, PropAPP, BibTeX"
    }
    CONFIGURATION {
        classe dcterms_MethodOfInstruction
        dcterms_identifier runId "exécution"
        dcterms_title titre "Configuration academic-paper-factory ou explo-zotero-anno"
        dcterms_description json "configuration"
        curation_status statut "running, success, failed"
        curation_data tokens "consommation et coût (JSON)"
        medias documents "Atelier : relecture, graphe, rapport, désaccords ; explo : guide, rapport, thèmes, réseau, JSON"
    }
    PROMPT_RAG {
        classe dcterms_MethodOfInstruction "rag.promptClass"
        dcterms_type type "Modèle de prompt RAG"
        dcterms_title titre "nom du modèle"
        dcterms_abstract description "présentation"
        dcterms_description gabarit "variables question, extraits, collection"
    }
    REPONSE_RAG {
        classe bibo_Note "rag.answerClass"
        dcterms_type type "Réponse RAG"
        dcterms_abstract question "question posée"
        dcterms_description reponse "réponse du modèle"
        curation_data json "modèle, paramètres, extraits, tokens, coût"
        medias reponse "Markdown complet"
    }
    COURRIEL {
        classe bibo_Email "mailbot, omeka.emailClass"
        dcterms_identifier messageId "Message-ID"
        dcterms_creator expediteur "lien vers PERSONNE (omeka.senderTerm)"
        bibo_recipient destinataires "liens vers PERSONNE, copies comprises (omeka.recipientTerm, repli dcterms:audience)"
        dcterms_description texte "corps du message"
        curation_data json "en-têtes, sens, brouillon"
        medias pieces "pièces jointes"
    }
    PERSONNE {
        classe foaf_Person "mailbot, omeka.personClass"
        foaf_mbox adresse "clé : URI mailto:adresse (minuscules)"
        foaf_name nom "nom affiché dans les en-têtes, s'il est connu"
        dcterms_title titre "nom, sinon adresse"
    }
    COURRIEL }o--o| COURRIEL : "dcterms:relation (réponse)"
    COURRIEL }o--|| PERSONNE : "dcterms:creator (expéditeur)"
    COURRIEL }o--|{ PERSONNE : "bibo:recipient (destinataires)"
    DOCUMENT }o--|{ COLLECTION : "dcterms:isPartOf"
    REPONSE_RAG }o--o| PROMPT_RAG : "dcterms:source"
    REPONSE_RAG }o--o{ DOCUMENT : "dcterms:references"
    REPONSE_RAG }o--o| COLLECTION : "dcterms:isPartOf"
    ANNOTATION }o--|| DOCUMENT : "oa:hasTarget"
    DOCUMENT }o--o{ CONCEPT : "dcterms:subject"
    ANNOTATION }o--o{ CONCEPT : "curation:tag"
    CONCEPT }o--o{ CONCEPT : "dcterms:relation"
    APPEL }o--|| COLLECTION : "dcterms:relation"
    CONFIGURATION }o--|| COLLECTION : "dcterms:isPartOf"
```

Les deux workflows écrivent dans ce même modèle : documents, annotations, concepts et collections sont partagés ; l'appel n'existe que pour l'Atelier ; chaque exécution, de l'une ou l'autre application, crée un item de configuration (identifiant de workflow `academic-paper-factory` ou `explo-zotero-anno`). exploZoteroAnno lit les termes Omeka de la configuration de l'Atelier (`workflowConfig.omeka`). Les termes utilisés sont paramétrables dans `config.omeka` (`accessTerm`, `subjectTerm`, `relationTerm`, `codeTerm`, `authorTerm`, `conceptClass`, `configClass`, `cfpClass`).

## 9. Configuration

Chaque application a sa configuration par défaut et son fichier de surcharges :

| | Atelier d'articles | exploZoteroAnno |
|---|---|---|
| Défauts | `src/config/index.ts` (`defaultWorkflowConfig`) | `src/config/explo.ts` (`defaultExploConfig`) |
| Surcharges | `workflow.config.json` (`WORKFLOW_CONFIG_FILE`) | `explo.config.json` (`EXPLO_CONFIG_FILE`) |
| Configuration effective | `workflowConfig` | `exploConfig` |

Les modifications faites dans l'interface sont enregistrées dans le fichier de surcharges (seules les différences, `writeConfigOverride`) et fusionnées au chargement (`mergeConfig` et `readConfigOverride` de `src/config/store.ts`). Les chemins `kappa.codes`, `annotationPositions`, `omeka.vocabs`, `steps` et `costs.models` sont remplacés en bloc, les autres objets sont fusionnés clé par clé.

**Atelier d'articles** (`defaultWorkflowConfig`) :

| Clé | Rôle |
|---|---|
| `input.cfpUrl`, `input.cfpFile`, `input.cfpText` | appel à propositions : lien, fichier local (prioritaire sur le lien), texte ou précisions (vide par défaut) |
| `input.zoteroCollection` | clé de la collection Zotero |
| `models.provider`, `models.analytics`, `models.fast` | API Albert et modèles |
| `zotero.automaticTags` | inclure les marqueurs automatiques |
| `extraction.chunkSize`, `chunkOverlap`, `maxAnnotationChars` | découpage des textes (chevauchement plafonné à la moitié de `chunkSize`), taille du bloc d'annotations |
| `tagCategory` | catégorie des concepts issus des marqueurs |
| `annotationPositions`, `annotationColorTolerance` | table couleur → positionnement → consigne |
| `kappa.codes`, `unitSimilarity`, `targetKappa`, `csvPath` | accord inter-juges |
| `proposal.plan`, `authors`, `maxKeywords`, `ignoredTags`, `maxCitations`, `citationStyle` | PropAPP |
| `proposal.expectationsFile`, `proposalFile`, `bibtexFile` | noms des fichiers produits |
| `cleaning.batchSize` | taille des lots de nettoyage sémantique |
| `costs.*` | estimation du coût : devise, prix de l'électricité, intensité carbone, matériel (rendement, utilisation, PUE), paramètres actifs et tarifs de référence par modèle |
| `omeka.*` | vocabulaires, classes et propriétés |

**exploZoteroAnno** (`defaultExploConfig`) ; les modèles, l'extraction, les coûts et les termes Omeka sont repris de la configuration de l'Atelier :

| Clé | Rôle |
|---|---|
| `workflowId` | identifiant du workflow (`explo-zotero-anno`), titre de l'item de configuration |
| `input.zoteroCollection` | clé de la collection Zotero (par défaut celle de l'Atelier) |
| `grid.title`, `grid.introduction` | titre et introduction du guide d'annotation |
| `grid.positions`, `grid.tolerance` | grille de couleurs (couleur, nom, signification, consigne) et distance RVB maximale de rattachement |
| `analysis.unitSimilarity` | taux de recouvrement des mots (Jaccard) pour que deux surlignages portent sur le même passage |
| `analysis.unassignedLabel` | nom des annotations sans auteur |
| `analysis.mergeDuplicates` | fusion des documents en double (`true` par défaut) |
| `analysis.minPassagesForKappa` | nombre minimum de passages communs pour calculer un kappa |
| `themes.count`, `themes.maxPassages` | nombre de thèmes, passages transmis à l'agent |
| `rag.enabled`, `rag.allCollections` | indexation dans Albert à chaque analyse ; dépôt aussi dans les autres collections Zotero du document |
| `rag.chunkSize`, `rag.chunkOverlap` | découpage des documents par Albert (caractères ; séparateurs Markdown) |
| `rag.embeddingsModel` | modèle de vectorisation (estimation du coût, `costs.models`) |
| `rag.limit`, `rag.method`, `rag.scoreThreshold` | consultation : nombre d'extraits, recherche `hybrid`, `semantic` ou `lexical`, seuil (sémantique) |
| `rag.system` | instructions générales du modèle |
| `rag.promptType`, `rag.promptClass`, `rag.answerType`, `rag.answerClass` | repérage et classes Omeka S des modèles de prompt et des réponses |
| `rag.defaultPrompts` | modèles proposés par « Créer les modèles par défaut » |
| `public.enabled`, `public.listRuns`, `public.ragAnswers` | page publique des analyses : activée (sinon 404), liste des analyses réussies affichée (sinon accès par lien seulement), réponses RAG enregistrées montrées |
| `public.ragQuery`, `public.ragPerHour`, `public.ragPerDay`, `public.ragMaxQuestion` | questions RAG depuis la page publique : activées, quota par visiteur et par heure, quota global par jour, longueur maximale |
| `outputDir` | dossier des fichiers produits (`resultats/explo`) |

## 10. API de l'interface

Routes communes aux deux serveurs (chacune s'applique à l'application du serveur) :

| Méthode et route | Rôle |
|---|---|
| `GET /` | page de l'application (`paper.html` ou `explo.html`) |
| `GET /api/settings` | connexions (secrets masqués, valeurs héritées signalées pour exploZoteroAnno), configuration effective et par défaut |
| `POST /api/settings` | enregistre les connexions (`.env` ou `.env.explo` ; un secret vide est conservé) et la configuration |
| `POST /api/check` | teste Albert, Zotero et Omeka S (vocabulaires, clé d'écriture par un `PATCH` sur un item inexistant : 404 = valide, 403 = refusée) |
| `GET /api/zotero/collections` | collections de la bibliothèque enregistrée |
| `POST /api/zotero/collections` | collections de la bibliothèque saisie dans le formulaire (`{ userId, groupId, apiKey }`, non encore enregistrée) |
| `GET /parametres` | page des connexions (`settings.html`) |
| `GET /api/apps` | application du serveur, adresses des deux applications (liens entre elles), fichiers de connexion |
| `GET /api/albert/models` | modèles disponibles |
| `POST /api/run`, `POST /api/run/stop`, `GET /api/run` | lancer, arrêter, état |
| `GET /api/run/events` | journal et statut en Server-Sent Events |
| `GET /docs/…` | documentation HTML ; `/docs/img/<nom>.png` : copies d'écran du guide (`docs/img/`) |
| `GET /public/docs/…` | même documentation, sans authentification (couverte par l'exception `/public/` du proxy) ; `/public/docs` redirige vers `/public/docs/` |

Routes propres à l'Atelier d'articles :

| Méthode et route | Rôle |
|---|---|
| `POST /api/cfp-file?name=` | importe le fichier de l'appel dans `aap/` |
| `GET /api/results`, `GET /api/file?name=` | liste et contenu des résultats (liste blanche) |
| `GET /api/history` | appels traités : historique local et configurations Omeka S, regroupés par appel |
| `POST /api/history/delete` | supprime un appel traité `{ key, omeka }` : ses entrées de `workflow.history.json` et, si `omeka`, les items de configuration de ses exécutions et l'item de l'appel (s'il n'est pas partagé), après vérification de leur `dcterms:type` ; refusé pendant un traitement |

Routes propres à exploZoteroAnno : `GET` et `POST /api/explo/settings`, `POST /api/explo/guide` (guide d'annotation à partir de la grille), `GET /api/explo/runs` (analyses déjà effectuées ; `publicUrl` : adresse de la page publique, `null` si désactivée), `GET /api/explo/results?run=`, `GET /api/explo/file?name=&run=` (sans `run` : dernière analyse), et pour le RAG :

| Méthode et route | Rôle |
|---|---|
| `GET /api/explo/rag/status?collection=` | collection Albert de même nom que la collection Zotero : identifiant, nombre de documents |
| `GET`, `POST /api/explo/rag/prompts` | liste, création ou modification (`{ id?, title, description, template }`) d'un modèle de prompt dans Omeka S |
| `POST /api/explo/rag/prompts/defaults` | crée les modèles par défaut absents (comparaison sur le titre) |
| `POST /api/explo/rag/query` | `{ collection, promptId, question, limit?, method?, model? }` : recherche, réponse, extraits, coût ; la réponse est gardée en mémoire (30 au plus) sous un identifiant |
| `POST /api/explo/rag/save` | `{ id }` : enregistre la réponse dans Omeka S, renvoie l'item créé |
| `GET /api/explo/rag/answers?collection=` | réponses enregistrées pour la collection |

Une route de l'autre application répond 404. Chaque serveur écoute sur `127.0.0.1` (`HOST`, ou `EXPLO_HOST` pour exploZoteroAnno ; `0.0.0.0` dans le conteneur) et sur son port : `PORT` (7272) ou `EXPLO_PORT` (7273). Un seul traitement à la fois par serveur (`POST /api/run` répond 409 si un traitement est en cours).

## 11. Étendre le projet

**Ajouter un outil** : créer `src/tools/monOutil.ts` sur le modèle des outils existants (`new Tool({ name, description, schema, execute: async ({ data }) => … })`, schéma zod typé avec `z.infer`), puis l'exporter dans `src/tools/index.ts`.

**Ajouter une étape à l'Atelier** : créer `src/workflow/steps/paper/monEtape.ts` (ou `common/` si elle est partagée) avec `createStep({ id, execute })`, l'insérer dans `paperProductionWorkflow.ts`, ajouter son identifiant à `config.steps` et son libellé dans `STEP_LABELS` (`src/workflow/reports/paperReport.ts`).

**Ajouter une étape à exploZoteroAnno** : créer `src/workflow/steps/explo/monEtape.ts`, l'insérer dans `exploWorkflow.ts`, lire sa sortie dans `src/runners/explo.ts` (fichiers, documents importés dans Omeka) et l'ajouter au rapport (`src/workflow/reports/exploReport.ts`).

**Ajouter un paramètre à l'Atelier** : l'ajouter à `defaultWorkflowConfig` ; il apparaît automatiquement dans l'interface (ajouter un libellé dans `LABELS`, et la section dans `SECTIONS`, de `paper.html`).

**Ajouter un paramètre à exploZoteroAnno** : l'ajouter à `defaultExploConfig`, puis le champ dans l'onglet Grille d'`explo.html` (affichage dans le rendu des réglages, mise à jour de `config` par `bind` ou un gestionnaire `onchange`).

**Ajouter une application** : déclarer une entrée dans `APPS` (`src/ui/server.ts` : lanceur, page, fichiers de connexions, variables de port et d'adresse), créer son lanceur dans `src/runners/`, sa page dans `src/ui/public/`, et un service dans `docker-compose.yml`.

## 12. Workflow exploZoteroAnno

Second workflow (`src/workflow/exploWorkflow.ts`, étapes dans `src/workflow/steps/explo/`), consacré à l'annotation collective d'une collection Zotero. Il a sa propre configuration (`defaultExploConfig` dans `src/config/explo.ts`, surcharges dans `explo.config.json`), sa page (`src/ui/public/explo.html`) et **son propre serveur** (voir *Un serveur par application*).

```mermaid
flowchart TD
    IN([zoteroCollection]) --> F[fetch-literature<br/>réutilisée : fetchZoteroData<br/>documents et oa:Annotation dans Omeka]
    F --> PAR
    subgraph PAR[parallèle]
        P[participation<br/>computeParticipation]
        C[collaboration<br/>analyzeCollaboration]
        R[rag-index<br/>indexCollectionForRag<br/>→ collections Albert]
    end
    PAR --> T[themes<br/>discussionAgent + formatAnnotations]
    T --> OUT([rapport, thèmes, réseau d3.js,<br/>données JSON, guide → Omeka])
```

| Élément | Rôle | Réutilise |
|---|---|---|
| `fetch-literature` | collection, annotations (auteur, couleur, date), notes, Omeka | étape et outil de l'Atelier d'articles |
| `groupDuplicates` (`src/lib/zotero/duplicates.ts`) | doublons de la collection (option `analysis.mergeDuplicates`, transmise par `fetch-literature` à `fetchZoteroData`) | clés d'identité `md5`, DOI (aussi dans `extra`), URL normalisée, titre normalisé + année (titres d'au moins 15 caractères) ; regroupement union-find ; exemplaire principal : fichier plutôt que lien, PDF, puis le plus ancien. Seul le principal est extrait et enregistré dans Omeka (`dcterms:identifier` = toutes les clés Zotero) ; annotations du lecteur, notes, annotations incrustées dans les PDF et marqueurs des doublons lui sont ajoutés (dédoublonnés sur passage, note, auteur, code) ; `articles[].duplicates` décrit les exemplaires fusionnés |
| `computeParticipation` | par collaborateur, document, couleur de la grille, semaine | `positionForColor` avec la grille de l'exploration |
| `analyzeCollaboration` | passages communs, paires, convergences et divergences, kappa, tension des lectures (passages, paires, liens du réseau), réseau | `words` / `jaccard`, `fleissKappa` / `cohenKappa`, `interpretKappa`, `tensionBetween` (`src/lib/analysis/colorTension.ts` : rapport chromatique des deux couleurs de la grille — identiques, analogues < 45°, en carré < 105°, triadiques < 150°, complémentaires, achromatique si saturation < 0,15 — pondéré par `tension.relations`, ou tension fixée dans `tension.pairs`) |
| `rag-index` (`src/lib/rag/ragIndex.ts`) | dépôt des documents dans les collections privées Albert (option `rag.enabled`) | voir *RAG Albert* ci-dessous |
| `discussionAgent` | thèmes de discussion (modèle analytique) ; instructions et demande dans `agents.discussion` (`instructions`, `prompt` à variables `{{…}}`), modifiables dans l'onglet Grille | `formatAnnotations` (grille en paramètre), comptage des tokens |
| `src/runners/explo.ts` | lancement (`npm run explo`), fichiers, Omeka, coût | `saveWorkflowConfig`, `updateWorkflowStatus`, `attachDocuments`, `generateForceGraphHtml` (page autonome qui inclut `src/ui/public/forceGraph.js`, le module d3.js de l'onglet Collaborations ; le graphe reste aussi dans `collaborations.json`), `usageReport`, `estimateImpact` |
| `src/workflow/reports/annotationGuide.ts` | guide d'annotation à partir de la grille | — |

Fichiers produits dans `resultats/explo/` (réglage `outputDir`) : `guide_annotation.md`, `participation.json`, `collaborations.json`, `reseau_collaborations.html`, `themes_discussion.md`, `rapport_explo.md`, `rag_indexation.json` (bilan de l'indexation). Ces fichiers sont ceux de la **dernière analyse** ; chaque analyse est aussi archivée dans `resultats/explo/analyses/<runId>/` (copie des fichiers et `analyse.json` : statut, dates, collection, item de configuration, tokens, coût, totaux, configuration).

### Analyses déjà effectuées

`GET /api/explo/runs` fusionne l'archive locale et les items de configuration d'Omeka S dont la description porte `workflowId = explo-zotero-anno` (l'historique de l'Atelier écarte ces items, et inversement). `GET /api/explo/results?run=` et `GET /api/explo/file?name=&run=` servent les fichiers d'une analyse : archive locale si elle existe, sinon médias de l'item de configuration (repérés par leur `dcterms:identifier` `<runId>/<fichier>`, lus par leur `o:original_url`). L'identifiant d'analyse est validé (`[\w-]`) et seuls les noms de fichiers connus sont servis. La page garde l'analyse affichée dans `currentRun` (`null` = dernière analyse) et ajoute `run=` à ses requêtes.

### Page publique des analyses

`GET /public/analyses?run=<runId>&onglet=<onglet>` sert `explo-public.html` : résultats d'une analyse **réussie** en lecture seule, sans authentification (en ligne, `/public/` est exempté de l'authentification du proxy, voir le guide d'installation). Onglets Analyses (liste, description et **grille de couleurs de l'analyse** avec le tableau des tensions), Participation, Collaborations, Thèmes, RAG (bilan d'indexation et réponses enregistrées, sans consultation) et Rapport. Le rendu de la participation, des collaborations, du réseau et de la grille est dans le module `src/ui/public/exploResults.js`, partagé avec `explo.html` (servi sur `/exploResults.js` et `/public/exploResults.js` ; il importe `./forceGraph.js`, d'où `/public/forceGraph.js`).

| Route | Rôle |
|---|---|
| `GET /public/api/explo/runs` | `{ listed, ragAnswers, runs }` : analyses réussies (identifiant, dates, collection, totaux, énergie et carbone), vide si `public.listRuns` est `false` |
| `GET /public/api/explo/run?run=` | une analyse : résumé, `zotero` (`{ url, name, library, visibility }` : adresse web de la collection, `links.alternate` de l'API Zotero, et visibilité `public`, `members` ou `personal` ; gardé une heure, `null` si la collection n'est pas dans la bibliothèque des Paramètres), `grid` (réglages archivés de l'analyse, sinon grille de `participation.json`), `tension` (`tensionMatrix` avec les tensions de l'analyse), `analysis`, `files` |
| `GET /public/api/explo/file?run=&name=` | fichier de l'analyse (liste blanche `EXPLO_FILES`) ; `raw=1` sert le réseau HTML avec `Content-Security-Policy: sandbox` |
| `GET /public/api/explo/rag?run=` | réponses RAG enregistrées pour la collection de l'analyse (titre, question, réponse, date) |
| `GET /public/api/explo/rag/prompts` | `{ enabled, perHour, maxQuestion, prompts }` : modèles de prompt d'Omeka S (identifiant, titre, description) |
| `POST /public/api/explo/rag/query` | `{ run, promptId, question }` : `queryRag` sur la collection de l'analyse, modèle `rag-assistant` ; renvoie réponse, extraits (1 500 caractères au plus), tokens, énergie et carbone ; rien n'est enregistré ; 429 au-delà des quotas |

Aucune route n'écrit ; les questions RAG publiques passent par des quotas en mémoire (`takePublicRagQuota` : par adresse IP, dernière entrée de `X-Forwarded-For` ajoutée par le proxy, sur une heure glissante, et pour tous sur un jour glissant), décomptés seulement pour une question recevable (analyse publiée, question non vide et assez courte) ; les tokens, le coût en argent, l'item de configuration et les liens d'administration Omeka S ne sont pas renvoyés ; les pages et fichiers portent `X-Robots-Tag: noindex`. La liste des analyses (archive locale et Omeka S) est gardée une minute en mémoire (`publicRunsCache`) pour ne pas interroger Omeka S à chaque visite ; une analyse absente du cache le fait recharger. Le markdown (rapport, thèmes, réponses) est nettoyé par DOMPurify avant affichage. Désactivée par `public.enabled: false` : toutes ces routes répondent 404.

### RAG Albert

Mise en œuvre du [guide RAG d'Albert](https://guides.ia.numerique.gouv.fr/albert-api/guides/rag) avec le client `src/lib/albert/albert.ts` (`/v1/collections`, `/v1/documents`, `/v1/search`, `/v1/chat/completions`).

```mermaid
sequenceDiagram
    participant W as rag-index (workflow)
    participant Z as Zotero
    participant A as Albert
    participant O as Omeka S
    W->>Z: collections de la bibliothèque (clé → nom)
    W->>W: un document par item Omeka ou texte identique,<br/>collections Zotero cumulées
    loop chaque collection Zotero du document
        W->>A: collection privée de même nom (créée au besoin)<br/>et documents déjà présents
        alt document absent
            W->>A: POST /documents (Markdown, chunk_size, métadonnées)
        end
    end
    W->>O: média JSON « Indexation RAG Albert » de l'item du document
```

- **Une collection Albert par nom de collection Zotero** (`ensureCollection` : la plus ancienne collection privée de ce nom, sinon création). Deux collections Zotero de même nom partagent donc la même collection Albert.
- **Un dépôt par document** : les exemplaires fusionnés par `fetchZoteroData` n'en font qu'un, et les articles de même texte (fusion désactivée, même PDF rattaché à deux notices) sont regroupés par empreinte SHA-1 du texte normalisé, leurs collections étant cumulées. Avec `rag.allCollections`, le document est déposé dans la collection Albert de chacune de ses collections Zotero (`articles[].collectionKeys`, doublons compris) ; sinon dans celle de la collection analysée seulement.
- **Idempotence** : le nom du document Albert commence par un identifiant stable (`omeka-<item>`, à défaut `zotero-<clé>`) ; les documents déjà présents dans la collection Albert ne sont pas redéposés.
- **Contenu déposé** : Markdown (titre, auteurs, année, clés Zotero et Omeka, texte extrait), découpé par Albert (`chunk_size`, `chunk_overlap`, séparateurs `markdown`) ; métadonnées recopiées sur chaque extrait : `omeka_id`, `zotero_key`, `title`, `creators`, `year`, `zotero_collection`. Un texte de plus de 5 millions de caractères est déposé en plusieurs parties (limite de 20 Mo).
- **Trace** : à chaque nouveau dépôt, un média JSON « Indexation RAG Albert » est déposé sur l'item du document (collections Zotero et Albert, identifiants des documents Albert, statut `créé` ou `déjà présent`, taille, tokens estimés, découpage) ; il remplace la trace précédente de l'application. Extension refusée : dépôt en `.json.txt`.
- **Consultation** (`queryRag`) : recherche dans la collection Albert, gabarit du modèle de prompt rempli (`{{question}}`, `{{extraits}}` numérotés avec leur référence, `{{collection}}`), complétion avec `rag.system` en message système et le modèle choisi (modèle analytique par défaut).
- **Coût** : l'indexation enregistre une estimation des tokens vectorisés (`texte / 4`, modèle `rag.embeddingsModel`) dans le compteur du workflow, donc dans le rapport et l'item de configuration ; chaque consultation calcule son coût (`estimateImpact`) à partir des tokens renvoyés par Albert pour la recherche et la complétion (estimés si absents), et rapporte aussi le coût et les impacts déclarés par Albert (nuls tant que la plateforme ne facture pas).

Pour permettre ce suivi, deux évolutions profitent aux deux workflows : la date des annotations et des notes Zotero est conservée (`dcterms:created` sur l'`oa:Annotation`), et les nouvelles annotations du lecteur Zotero sont synchronisées pour les documents déjà présents dans Omeka S. Les briques communes acceptent désormais un paramètre : grille de couleurs (`positionForColor`, `formatAnnotations`), fichier de configuration (`readConfigOverride`, `writeConfigOverride`), fichier d'historique (`appendHistory`), workflow décrit (`saveWorkflowConfig`).

API propre au serveur exploZoteroAnno : `GET` et `POST /api/explo/settings`, `POST /api/explo/guide`, `GET /api/explo/results`, `GET /api/explo/file?name=`.

### Un serveur par application

`src/ui/server.ts` sert **une** application, choisie en argument (`tsx src/ui/server.ts explo`) ou par `WORKFLOW_APP` (`paper` par défaut). Chaque serveur a son paramétrage :

| | Atelier d'articles (`paper`) | exploZoteroAnno (`explo`) | chaoticumSeminario (`chaoticum`) | mailbot (`mailbot`) |
|---|---|---|---|---|
| Lancement | `npm run ui` | `npm run ui:explo` | `npm run ui:chaoticum` | `npm run ui:mailbot` |
| Port / adresse d'écoute | `PORT` (7272) / `HOST` | `EXPLO_PORT` (7273) / `EXPLO_HOST` (ou `HOST`) | `CHAOTICUM_PORT` (7276) / `CHAOTICUM_HOST` (ou `HOST`) | `MAILBOT_PORT` (7278) / `MAILBOT_HOST` (ou `HOST`) |
| Connexions | `.env` | `.env` surchargé par `.env.explo` (`EXPLO_ENV_FILE`) | `.env` surchargé par `.env.chaoticum` (`CHAOTICUM_ENV_FILE`) | `.env` surchargé par `.env.mailbot` (`MAILBOT_ENV_FILE`) |
| Configuration | `workflow.config.json` | `explo.config.json` | `chaoticum.config.json` | `mailbot.config.json` |
| Workflow lancé | `src/runners/paper.ts` | `src/runners/explo.ts` | `src/runners/chaoticum.ts` | `src/runners/mailbot.ts` (et planification) |
| Page | `paper.html` | `explo.html` | `chaoticum.html` (et `/jouer` : `jouer.html`) | `mailbot.html` |

Chaque serveur a son propre traitement en cours (les applications peuvent traiter simultanément) et son propre flux de journal. Routes communes : `/api/settings` (connexions et configuration de l'application du serveur ; un secret vide est conservé, une valeur identique à la valeur héritée n'est pas recopiée dans `.env.explo`), `/api/check`, `/api/zotero/collections`, `/api/albert/models`, `/api/run*`, `/docs/`, et `GET /api/apps` (adresses des applications, `PAPER_URL` / `EXPLO_URL` / `CHAOTICUM_URL` / `MAILBOT_URL` ou port local, pour les liens entre elles). Les routes propres aux autres applications répondent 404 ; l'ancienne adresse `/explo` de l'Atelier redirige vers le serveur d'exploZoteroAnno.

## 13. Workflow chaoticumSeminario

Troisième workflow (`src/workflow/chaoticumWorkflow.ts`, étapes dans `src/workflow/steps/chaoticum/`, bibliothèques dans `src/lib/chaoticum/`) : il génère la **partition** d'une conférence ; le lecteur `jouer.html` la joue et enregistre les **séances**. Configuration : `defaultChaoticumConfig` (`src/config/chaoticum.ts`), surcharges dans `chaoticum.config.json`.

```mermaid
flowchart TD
    IN([graine]) --> M
    subgraph M[material]
        PL[planScreens<br/>types, cycles, durées] --> CI[CitationPicker<br/>annotations et notes Zotero]
        PL --> SL[listSlides → présentation au hasard<br/>#numSlide-max → diapo au hasard<br/>copie d'écran Playwright]
    end
    M --> C
    subgraph C[compose]
        VI[description des copies d'écran<br/>modèle de vision] --> GE[question + diagramme Mermaid<br/>par cycle, modèle analytique]
    end
    C --> F[frame<br/>introduction, argumentaire, conclusion<br/>frameAgent]
    F --> OUT([partition.json, rapport,<br/>copies d'écran → Omeka S])
    OUT --> J[jouer.html<br/>chronomètre, navigation, contributions Grist]
    J --> P([séance → Omeka S<br/>bibo:Performance]) --> RJ[rejeu]
```

| Élément | Rôle |
|---|---|
| `loadTheme`, `rankByTheme` (`theme.ts`) | thème de la conférence : titre, description, texte du programme (`programUrl`, page web ou PDF lu par `extractAttachment`) ; avec `selection.byTheme`, le modèle analytique choisit les citations (parmi `selection.citationCandidates` tirées au hasard) et les présentations (`selection.slideShortlist`, d'après les textes de leur SVG, `slideText`) les plus proches du thème ; le hasard départage et complète si le choix échoue |
| index RAG (`src/lib/chaoticum/index/`) | `slidesIndex` : collection Albert `rag.slidesCollection`, un document par diapo (titre, mots-clés et description par le modèle de vision, `generateObject` avec l'image ; métadonnées `kind`, `path`, `diapo`, `max`) ; chaque présentation est chargée une fois et ses diapos capturées en fixant le `viewBox` du SVG (`slides[keys[n]]`, sans transition, environ 0,4 s par diapo) ; descriptions et dépôts en parallèle (4) ; reprise incrémentale, `rag.slidesPerRun` par exécution. `zoteroIndex` : collection `rag.zoteroCollection`, un document par notice, lu en quatre requêtes paginées (notices, pièces jointes, notes, annotations) ; mots-clés répétés `rag.keywordsWeight` fois et notes `rag.notesWeight` fois en tête, passages surlignés marqués `[[CLÉ]]` ; empreinte du contenu pour ne redéposer que les références modifiées, références supprimées retirées. État local : `resultats/chaoticum/index/diapos.json` et `bibliotheque.json` (+ copies d'écran dans `index/diapos/`). Lancement : `npm run chaoticum:index -- diapos|bibliotheque|tout`, ou `POST /api/run?task=index-diapos|index-bibliotheque` |
| `ragMaterial` (`ragSelect.ts`) | génération à partir des index : une requête par cycle tirée du thème (`generateObject`), recherche hybride dans les deux collections (filtre `collections` sur la collection Zotero choisie), citations retrouvées par leurs marqueurs `[[CLÉ]]` dans les extraits, candidats complétés au hasard (graine) ; puis un appel par cycle qui choisit les citations et diapos les plus cohérentes avec la conférence et rédige question et diagramme (nœuds, liens). Copies d'écran recopiées depuis l'index ; l'étape `compose` ne fait plus que ce qui manque. Repli sur le tirage direct si les index sont vides ou désactivés (`rag.enabled`) |
| `planScreens` (`partition.ts`) | types d'écran (`pattern` répété jusqu'à `screens`), cycles (un par répétition), durées (`durationMinutes` réparti selon `weights`, arrondi reporté sur le dernier écran) |
| `seededRandom` (`random.ts`) | tirage reproductible (mulberry32 initialisé par l'empreinte de la graine) ; la graine est enregistrée dans la partition |
| `CitationPicker` (`citations.ts`) | collection et ses sous-collections (`collectionWithDescendants`, `zotero.ts`), sinon toute la bibliothèque si elle ne fournit aucune citation : annotations des pièces jointes (`/items/<clé>/children?itemType=annotation`) et notes, tirage sans remise ; bibliothèque : tirage d'un rang au hasard parmi toutes les annotations (et notes), un item par requête (`limit=1&start=<rang>`), sans tout charger ; référence remontée annotation → pièce jointe → notice |
| `listSlides`, `maxFromPage`, `screenshot` (`slides.ts`) | présentations : sous-dossiers de `slides.localDir` contenant `slide.html`, sinon arborescence du dépôt GitHub ; nombre de diapos lu dans `#numSlide-max` de la page rendue (Chromium), à défaut compté dans le SVG (rectangles `slide_*` distincts moins un) ; copie d'écran de `slide.html?diapo=<n>` après `settleMs` |
| `composeStep` | vision : `generateText` avec l'image (modèle `models.vision`) ; puis par cycle contenant une question ou un diagramme, `generateObject` (question, intention, titre, nœuds et liens du diagramme) avec les citations et descriptions du cycle (à défaut, des cycles précédents) ; le code Mermaid est construit par `buildMermaid` (`mermaid.ts` : identifiants renumérotés, libellés entre guillemets et nettoyés), donc toujours valide ; une question de plus de 15 mots est reformulée par le modèle rapide. `repairMermaid` corrige les diagrammes écrits directement par un modèle (partitions antérieures : `A --> B:::classe "libellé"`, `classDef`, libellés sans guillemets) ; le lecteur l'applique si le diagramme enregistré ne s'affiche pas, et l'éditeur propose « Réparer automatiquement » |
| `pdfExport.ts` | export PDF d'une séance ou de la partition seule : `sessionHtml` construit une page HTML autonome (couverture avec bilan, déroulé prévu et réel — durée cumulée des passages et statut du chronomètre par écran —, coût de la génération et de l'éditeur ; puis un bloc par écran, non coupé entre deux pages : contenu, copie d'écran de la diapo en data URI, diagramme rendu par Mermaid — chargé depuis jsDelivr, à défaut le code est imprimé —, contributions reçues sur l'écran après corrections et suppressions de la séance, annotations du public par signification et passages surlignés, transcription horodatée) ; `renderPdf` l'imprime avec Chromium (Playwright, A4, pied de page avec numéros) |
| `frameStep`, `frame.ts` | écrans de cadre de toute séance (`frame.enabled`) : types `introduction`, `argumentaire`, `conclusion` (`FRAME_TYPES`, hors du `pattern`, `cycle` = -1, contenu `cadre` : `title`, `subtitle`, `text`, `points`, `credits` — intervenant et institution —, `thanks` — remerciements). `planScreens` réserve leur durée (`frame.durations`, `frameSeconds`) sur la durée totale ; `insertFrames` les place (introduction en tête, argumentaire après elle ou avant la conclusion selon `frame.argumentPosition`, conclusion en dernier) ; `composeFrame` les rédige en un appel du `frameAgent` (schéma zod limité aux types demandés) à partir du thème et du résumé de chaque séquence (citations, diapos, question, nœuds du diagramme, consigne) ; en cas d'échec, les écrans gardent leurs titres par défaut et la génération continue |
| `src/runners/chaoticum.ts` | item de configuration, exécution, `partition.json` et `rapport_chaoticum.md` dans `resultats/chaoticum/partitions/<runId>/`, médias Omeka (partition, rapport, PNG), coût |
| `readContributions`, `updateContribution`, `deleteContribution` (`grist.ts`) | lecture par l'API des enregistrements de Grist (document et table déduits du lien de la table : identifiant `grist-<ligne>`, dates converties), à défaut export CSV (identifiant = empreinte de la ligne) ; modification de l'URL (`PATCH …/records`) et suppression (`POST …/data/delete`) avec `GRIST_API_KEY` |
| `frameable` (`grist.ts`) | une URL proposée peut-elle s'afficher dans un iframe (X-Frame-Options, CSP `frame-ancestors`) ; chaque redirection est suivie à la main et les adresses locales ou privées sont refusées (protection contre les requêtes vers le réseau interne) |

**Lecteur** (`jouer.html`, route `/jouer?run=<partition>`) : lien de retour vers la liste, QR code de suivi de la séance (`followUrl`, adresse publique `/public/suivre?run=`) dans un coin de chaque écran sauf « Contributions », avec le lien du formulaire Grist, zoom et déplacement des diagrammes (transformation CSS, molette, glisser, ajustement), chronomètre par écran (`timer.warning` et `timer.danger` × durée prévue), temps de séance et écart à la partition, navigation (précédent, suivant, début, fin, aller à, revenir, barre des écrans, raccourcis clavier), rendu par type (iframe de la diapo, Mermaid, QR code du formulaire). Les réponses Grist sont lues toutes les `grist.pollSeconds` secondes ; les lignes présentes au démarrage forment la référence, les nouvelles sont des contributions de la séance, rattachées à l'écran affiché à leur arrivée ; avec `grist.moderation`, l'animateur choisit l'URL affichée. Il peut modifier ou supprimer une contribution (`POST /api/chaoticum/contribution`) : appliqué dans Grist si `GRIST_API_KEY` le permet et si la réponse a un identifiant de ligne, sinon pour la séance ; la séance garde ces modifications (`overrides`, `edits`, `deletedAt`), que le rejeu applique à l'instant rejoué. Un brouillon de la séance est gardé dans le stockage local du navigateur (reprise après fermeture).

**Rejeu public** : chaque séance reçoit un jeton aléatoire de 128 bits (`shareToken`, aussi dans `curation:data` de son item Omeka sous `share`). `GET /public/rejeu?t=<jeton>` sert le lecteur en mode public (lecture seule : ni QR code de participation, ni enregistrement, ni modification de contributions, ni lien vers l'application) ; `GET /public/api/rejeu?t=` renvoie la partition et la séance sans adresses du formulaire Grist, item de configuration ni jeton ; `GET /public/api/rejeu/file?t=&name=diapo_n.png` sert les copies d'écran. Le jeton est cherché dans l'archive locale, sinon dans Omeka S. Aucune route publique n'écrit ni ne consulte d'URL externe (l'autorisation d'affichage des contributions est enregistrée pendant la séance, `frameable`). `POST /api/chaoticum/participation/share` crée le lien d’une séance plus ancienne (bouton « Lien public » de la liste des séances et bouton 🔗 du lecteur en rejeu présentateur). Le proxy n'exempte de l'authentification que `/public/`.

**Séance** (`POST /api/chaoticum/participation`) : `events` (écran, type, entrée, sortie, secondes, durée prévue, statut `ok` / `warning` / `danger`) et `contributions` (nom, URL, date Grist, réception, écran, affichages) ; archivée dans `resultats/chaoticum/partitions/<runId>/participations/<id>.json` et dans Omeka S (item `omeka.participationClass`, `dcterms:type` `omeka.participationType`, `dcterms:relation` vers la partition, résumé dans `curation:data`, JSON complet en média). **Rejeu** (`/jouer?run=<partition>&replay=<séance>`) : horloge virtuelle qui parcourt les `events` à la vitesse choisie ; les contributions reçues et affichées avant l'instant rejoué sont reconstituées.

**Connexion des personnes qui suivent** (`src/ui/auth.ts`, page `/public/connexion`) : CAS de l'établissement, fédération académique (`edu` : OpenID Connect auprès d'un mandataire eduGAIN, `EDU_ISSUER` + `EDU_CLIENT_ID`/`EDU_CLIENT_SECRET`, configuration lue sur `/.well-known/openid-configuration` et gardée une heure, client authentifié dans le corps ou en HTTP Basic selon `token_endpoint_auth_methods_supported`, identifiant `edu:<eppn ou sub>`), Google, GitHub, GitLab (`GITLAB_URL`, gitlab.com par défaut, portée `read_user`, identifiant `gitlab:<username>`) et comptes locaux ; routes `GET /public/auth/<fournisseur>` et `/public/auth/<fournisseur>/callback`, `GET /public/auth/providers` (boutons affichés : fournisseurs configurés seulement). Session en cookie signé (HMAC), 12 h. `AUTH_ALLOWED` filtre les comptes autres que CAS et locaux.

**Enregistrement pour le rejeu** : au début de la séance, le lecteur démarre la transcription (`transcription.auto`) et, avec `recording.audio`, l'enregistrement de la voix (MediaRecorder, Opus à `recording.audioBitrate`). Un enregistreur par **partie** (une reprise de la séance après rechargement ouvre une nouvelle partie), dont les morceaux sont envoyés toutes les `recording.uploadSeconds` secondes à `POST /api/chaoticum/audio?run=&session=<clé>&part=&seq=` : le serveur les met bout à bout dans `resultats/chaoticum/partitions/<runId>/audio/<clé>/partNN.<ext>` (clé = début de la séance) et refuse un morceau hors d'ordre (409) ; le lecteur réessaie trois fois. La séance enregistrée porte `audio: { key, parts: [{ part, at, mime, bytes, duration }] }` ; chaque partie est déposée en média Omeka S (`dcterms:identifier` `<runId>/audio_<clé>_partNN.<ext>`, refus non bloquant). Avec `recording.slideNavigation`, la navigation **à l'intérieur des diapos** est signalée par `docs/js/chaoticum_bridge.js` du dépôt ConfErrance, chargé par `svg_slides.js` et `svg_slides7.js` quand la présentation est dans un iframe : il enveloppe les fonctions globales `next_slide`, `showCache`, `cache`, `showWebPage`, `playSon`, `encadre`, `decadre` (appelées par les `onclick` du SVG ; `encadre(this)` de `svg_slides7.js` entoure l'élément d'un rectangle vert placé dans un groupe `g.encadre-vert` à la fin du SVG, `decadre(this)` le retire) et détecte la fermeture de la page web (`<dialog>`, modal Bootstrap `hidden.bs.modal`, `w2popup.close`) et du lecteur de son. Messages `postMessage` : `{ chaoticum: "svg-slides", type: "ready" | "slide" | "showCache" | "cache" | "showWebPage" | "closeWebPage" | "playSon" | "soundClose" | "encadre" | "decadre" | "scroll", slide?, id?, url?, k?, x?, y? }` (`scroll` : position atteinte 400 ms après la fin d'un défilement, de la page ou d'un élément ; un élément sans `id` est désigné par `k`, son rang dans `document.querySelectorAll("*:not(.encadre-vert)")` ; adresses rendues absolues, http(s) seulement ; rien n'est signalé avant `ready`). Le lecteur n'écoute que l'iframe de l'écran affiché, contrôle chaque action (`slideAction` : type connu, identifiant `[\w.:-]{1,120}`, URL http(s) ≤ 2000 caractères) et enregistre `slideNav: [{ at, screen, type, slide?, id?, url?, n?, k?, x?, y? }]` (`click`/`n` et `close` restent acceptés). **Au rejeu**, quand la diapo signale `ready`, le lecteur lui renvoie au moment voulu les commandes `{ chaoticum: "svg-slides-command", command, slide?, id?, url? }` — mêmes types, plus `translate` (`texts`, voir la langue des écrans), `click` (n-ième `[onclick]` du SVG) et `mute` (sons de la diapo coupés quand la voix est rejouée) ; `showWebPage` ferme d'abord une page encore ouverte, puis appelle la fonction de la présentation (fenêtre identique à la séance) ; la voix est lue par `GET /api/chaoticum/audio?run=&session=&part=` (requêtes partielles `Range`, archive locale sinon média Omeka S), recalée sur l'horloge du rejeu au-delà de 1,5 s d'écart, coupée au-delà de `recording.audioMaxSpeed` ; la vitesse par défaut passe à ×1. Rejeu public : `GET /public/api/rejeu/audio?t=&part=`, si `recording.publicAudio`. **Copies de la navigation** (`src/lib/chaoticum/slideCaptures.ts`) : avec `recording.pdfCaptures`, Chromium (Playwright) rejoue chaque passage sur une diapo dans un iframe (le pont ne s'active qu'en iframe), envoie les commandes de `slideNav` une à une et photographie la diapo après chaque action visible (`slide`, `showCache`, `cache`, `showWebPage`, `closeWebPage`, `click`, `encadre`, `decadre`, `scroll`) ; la fin d'une transition de vue est détectée quand le `viewBox` du SVG ne bouge plus. Les copies sont faites en arrière-plan à l'enregistrement de la séance, gardées dans `participations/<id>_captures/nav_NNN.png` (NNN = rang de l'action dans `slideNav`), complétées au besoin par `GET /api/chaoticum/pdf` et supprimées avec la séance ; le PDF les place sous l'écran, deux par ligne, avec l'heure et l'action. Si la diapo ne signale pas `ready` en 30 s (pont non publié sur le site des diapos), le PDF liste les actions sans copie.

| Clé de configuration | Rôle |
|---|---|
| `title`, `description`, `programUrl` | conférence (thème) |
| `language` | langue des textes générés pour les écrans (questions, intentions, diagrammes, introduction, argumentaire, conclusion) : `fr`, `en`, `es`, `de`, `it`, `pt`, `ar`, `zh`, `ja`, `ru`, `el` (`src/lib/chaoticum/language.ts`). `languageLine` ajoute la consigne de langue aux demandes de `seminarioAgent` (`composeStep`, `ragSelect`, `regenerate`) et de `frameAgent` (`composeFrame`) ; la partition garde `language`, reprise par l'éditeur d'écran pour les nouvelles propositions et posée en attribut `lang` de la scène par le lecteur. **Citations** : à la fin de `composeStep`, `translateCitations` (`src/lib/chaoticum/translate.ts`) demande à `translatorAgent` (modèle analytique, sortie `{ langue, traduction }`) la langue de chaque citation, notée `citation.lang` (ISO 639-1) pour ne pas refaire la détection, et, si elle diffère de `language`, sa traduction `citation.translation: { lang, text }` ; le lecteur et le PDF affichent la traduction en grand puis l'original en plus petit (« original (xx) »). Dans l'éditeur d'écran (`POST /api/chaoticum/partition/screen`), une citation au texte changé ou reprise de l'index perd `lang` et `translation` et est retraduite à l'enregistrement (coût « traduction » de l'écran) ; à texte inchangé, le champ « Traduction » corrige la traduction ou, vidé, la retire (`translation: null`). Diapos, descriptions de l'index et textes fixes de la configuration (remerciements, consignes de contribution) ne sont pas traduits automatiquement. **Traduction à la demande** : la barre « Traduire en » de l'éditeur d'écran (`editeur-ecran.js`) envoie à `POST /api/chaoticum/partition/translate` (`{ run, index, lang, texts: { clé: texte } }`, 60 textes et 20 000 caractères au plus) les textes du formulaire : `text` de la citation ; `text`, `intention` de la question ; `instruction` de la consigne ; `title`, `subtitle`, `text`, `thanks`, `points.<i>` d'un écran de cadre ; `title`, `node.<i>`, `edge.<i>` d'un diagramme (graphe de l'éditeur visuel, relu dans le code s'il est à ce format, sinon titre seul). `translateScreenTexts` (`translate.ts`) les numérote `[T1]…` pour `screenTranslatorAgent` (demande `SCREEN_TRANSLATOR_PROMPT`, sortie `{ traductions: [{ n, texte }] }`) et renvoie `{ lang, texts, missing }` ; le coût est enregistré pour l'écran (`recordEditCost`, « Traduction (xx) »). Rien n'est enregistré : les textes traduits remplacent ceux du formulaire, sauf pour une citation, dont l'original est gardé et la traduction mise dans le champ « Traduction » ; `changes.citation.translationLang` donne alors la langue de `citation.translation`, gardée même si le texte a changé et non refaite par `translatorAgent` à l'enregistrement. **Diapos** (`src/lib/chaoticum/slideTranslation.ts`) : pour un écran de diapo, la même barre appelle `POST /api/chaoticum/diapo/translate` (`{ run, index, path, diapo, lang }`) : `viewTexts` ouvre `slide.html?diapo=<n>` avec Playwright (après `settleMs`) et relève les éléments feuilles `<text>`/`<tspan>` munis d'un `id` (Inkscape) dont le centre est dans la vue (`translationMaxTexts` au plus) ; un texte déjà traduit à l'identique dans l'index `traductions-diapos` (`resultats/chaoticum/index/traductions-diapos.json`, clé `<path>#<diapo>|<lang>`, `{ texts: { id: { original, text } } }`) est repris, les autres sont traduits par `screenTranslatorAgent` (coût enregistré pour l'écran). L'éditeur montre original → traduction modifiable et applique la proposition à l'aperçu par le pont (`translate`). `POST /api/chaoticum/diapo/translation` (`{ run, index, lang, rows: [{ id, original, text }] }`) enregistre le choix dans l'index (textes inchangés écartés) et sur l'écran (`diapo.translation: { lang, texts: { id: texte } }`, partition locale et Omeka S) ; `rows` vide rétablit l'original. Changer de diapo retire `diapo.translation`. Le lecteur (séance, suivi, rejeu, rejeu public) envoie `{ command: "translate", texts }` à la diapo dès son `ready` ; `chaoticum_bridge.js` remplace le contenu des éléments (après avoir rétabli les précédents). Le SVG n'est pas modifié ; copies d'écran et PDF restent dans la langue d'origine |
| `rag.enabled`, `rag.slidesCollection`, `rag.zoteroCollection`, `rag.slidesPerRun`, `rag.keywordsWeight`, `rag.notesWeight`, `rag.searchLimit`, `rag.chunkSize`, `rag.chunkOverlap` | index RAG |
| `selection.byTheme`, `selection.citationCandidates`, `selection.slideShortlist` | choix orienté par le thème |
| `screens`, `durationMinutes`, `pattern`, `weights`, `seed` | partition |
| `frame.enabled`, `frame.presenter`, `frame.affiliation`, `frame.durations`, `frame.argumentPosition`, `frame.thanks` | écrans de cadre : activation, intervenant et institution (introduction), durées en secondes (prises sur la durée totale), place de l'argumentaire (`debut` ou `fin`), remerciements (conclusion) |
| `timer.warning`, `timer.danger` | seuils du chronomètre (× durée prévue) |
| `transcription.engine`, `model`, `language`, `chunkSeconds`, `silenceLevel`, `captions`, `auto` | transcription de la parole (moteur, modèle Albert, tranches, seuil de silence, sous-titres, démarrage automatique avec la séance) |
| `recording.audio`, `audioBitrate`, `uploadSeconds`, `publicAudio`, `slideNavigation`, `audioMaxSpeed` | enregistrement pour le rejeu : voix du présentateur (débit, envoi par morceaux, accès depuis le lien public), navigation dans les diapos, vitesse maximale avec le son |
| `recording.pdfCaptures`, `captureSettleMs`, `captureWebPageMs`, `maxCaptures` | PDF de la séance : copie d'écran de la diapo après chaque action visible de `slideNav` (activation, attente minimale après une action et après l'ouverture d'une page web, nombre maximal) |
| `timer.replayMaxSeconds` | durée maximale d'un passage d'écran au rejeu, en secondes (600) : une pause ou une séance reprise plus tard ne bloque pas le rejeu ; lu dans la partition, 600 par défaut pour les partitions antérieures |
| `citations.scope`, `citations.collection`, `includeNotes`, `minLength`, `maxLength` | citations Zotero |
| `slides.siteUrl`, `previousSiteUrls`, `localDir`, `repo`, `docsPath`, `exclude`, `viewport`, `settleMs`, `translationMaxTexts` | diapos ConfErrance (`translationMaxTexts` : nombre maximal de textes relevés pour traduire une diapo) : site des présentations (`https://samszo.humanum-p8.fr/ConfErrance/docs/`, qui sert aussi `js/chaoticum_bridge.js`) ; les adresses des anciens sites (`previousSiteUrls`, dont GitHub Pages) sont remplacées par `siteUrl` à la lecture des partitions (`readPartition`), sans modifier les fichiers archivés |
| `grist.formUrl`, `responsesUrl`, `urlColumn`, `nameColumn`, `dateColumn`, `pollSeconds`, `moderation` | contributions |
| `models.vision`, `models.analytics` | modèles Albert |
| `omeka.participationClass`, `omeka.participationType` | séances dans Omeka S |
| `outputDir` | `resultats/chaoticum` |

Routes propres au serveur chaoticumSeminario (`src/ui/chaoticumRoutes.ts`) : `GET /jouer`, `GET /api/chaoticum/partitions`, `GET /api/chaoticum/partition?run=`, `GET /api/chaoticum/file?run=&name=` (partition, rapport, copies d'écran : archive locale, sinon médias Omeka S), `GET /api/chaoticum/contributions?run=`, `POST /api/chaoticum/contribution` (`{ run, rowId, url }` ou `{ run, rowId, remove: true }`), `POST /api/chaoticum/partition/screen` (`{ run, index, changes }` : type, durée, citation, diapo — reprise de la description et de la copie d'écran de l'index —, question, diagramme, consigne de contributions ; nouveau média `partition.json` dans Omeka S, l'ancien est supprimé, nouvelles copies d'écran déposées), `POST /api/chaoticum/partition/delete` (`{ run, omeka }` : dossier local de la partition et de ses séances ; avec `omeka`, item de configuration — ses médias avec lui — et items des séances dont `curation:data.runId` est la partition), `POST /api/chaoticum/partition/structure` (`{ run, op: insert|duplicate|move|delete, index, type?, to? }`), `POST /api/chaoticum/partition/regenerate` (`{ run, index, what: question|diagramme, hint? }` : nouvelle proposition non enregistrée, `regenerate.ts`), `POST /api/chaoticum/partition/translate` (`{ run, index, lang, texts }` : traduction non enregistrée des textes de l'écran par `screenTranslatorAgent`, coût enregistré pour l'écran), `POST /api/chaoticum/diapo/translate` et `POST /api/chaoticum/diapo/translation` (traduction des textes d'une diapo : proposition, puis choix enregistré), `POST /api/chaoticum/index/slide/analyze` (`{ key, run?, index? }`) et `POST /api/chaoticum/index/diigo-image/analyze` (`{ mediaId, run?, index? }`) — ces trois routes mesurent leur coût (`captureUsage`, `estimateImpact`) et, si la partition et l'écran sont donnés, l'enregistrent (`recordEditCost`) : `editCost` cumulé de l'écran et de la partition, journal `editCosts`, et `edition` dans `curation:data` de l'item de la partition (le coût de la génération reste dans `tokens` / `impact`) ; réponse `{ …, tokens, impact, cost, recorded, screenCost?, partitionCost? }` —, `POST /api/chaoticum/partition/frame` (`{ run }` : écrans de cadre absents d'une partition existante, insérés avec `insertFrames` en conservant la durée totale — les autres écrans sont réduits en proportion —, rédigés par `composeFrame`, coût enregistré pour la partition ; `regenerate` accepte aussi `what: "cadre"` pour un écran de cadre), `GET /api/chaoticum/pdf?run=&id=` (PDF de la séance `id`, ou de la partition sans `id` ; téléchargement, rien n'est enregistré), `POST /api/chaoticum/partition/settings` (`{ run, durationMinutes?, formUrl?, responsesUrl?, recompute?: proportionnel|poids }` : durée totale, formulaire et table Grist de la partition ; une nouvelle durée ou `recompute` recalcule le déroulé avec `spreadDuration` — part de chaque écran dans la durée actuelle, ou poids des types de la configuration — puis `retime` ; enregistrement local et dans Omeka S), `GET /api/chaoticum/index/search?kind=citation|diapo&q=` (recherche locale dans les index, sans appel à Albert), `GET /api/chaoticum/index/screenshot?path=&diapo=`, `GET /editeur-ecran.js` (module de l'éditeur d'écran, partagé par `chaoticum.html` et `jouer.html` : outils par type, éditeur visuel de diagramme qui lit et écrit le format de `buildMermaid`), `GET /api/chaoticum/slides`, `GET /api/chaoticum/index` (état des index RAG), `GET /api/chaoticum/frameable?url=`, `POST /api/chaoticum/participation`, `POST /api/chaoticum/participation/delete` (`{ run, id }` ou `{ run, all: true }`, `omeka?` : fichier local `participations/<id>.json` et dossier `audio/<clé>` de la voix — gardé s'il est cité par une séance conservée — ; avec `omeka`, items des séances dont `curation:data.runId` est la partition et `dcterms:identifier` la séance, médias compris ; réponse `{ local, omeka: { seances, error? }, removed }`), `GET /api/chaoticum/participations?run=`, `GET /api/chaoticum/participation?run=&id=` ; `POST /api/chaoticum/audio`, `GET /api/chaoticum/audio`, `GET /public/api/rejeu/audio` (voix de la séance).

## 14. Workflow mailbot

Quatrième workflow (`src/workflow/mailbotWorkflow.ts`, étapes dans `src/workflow/steps/mailbot/`, bibliothèques dans `src/lib/mail/`) : il travaille sur deux sortes de boîtes mail :

- les **boîtes « historique »**, une par **profil** (`profiles` : un profil par chercheur), lues sans modification : les échanges du chercheur avec ses **destinataires** (`profiles[].recipients` : mails envoyés et réponses) sont archivés ;
- la **boîte du mailbot**, propre au bot et commune aux profils (lecture IMAP et envoi SMTP) : ses échanges avec les **adresses autorisées** (`bot.allowed`) et le **groupe** (`bot.group`) sont archivés de la même façon ; les nouveaux mails des adresses autorisées reçoivent des **réponses contradictoires**, envoyées après **validation de l'administrateur**, et le groupe reçoit des mails **à l'initiative** du bot selon une planification.

Les messages vont dans Omeka S, le RAG Albert et (pièces jointes) Zotero, avec leur boîte d'origine (`box` : `history` ou `bot`) et leur profil (`profile`). Chaque profil a sa collection Zotero et sa collection Albert (`zotero.collectionName`, `rag.collectionName`, `{{chercheur}}` = nom du chercheur ; collection Zotero choisie possible : `profiles[].zoteroCollection`), la boîte du mailbot les siennes (`zotero.botCollection` / `botCollectionName`, `rag.botCollectionName`) : les corpus des chercheurs ne sont pas mélangés. Un message de la boîte du mailbot est rattaché au premier profil dont le chercheur ou un destinataire participe à l'échange (`profile` = `null` sinon). Les choix retenus : une **réponse** s'appuie sur l'historique du profil concerné (sa collection Albert et ses notices Zotero) et sur les échanges du mailbot ; le **groupe** et la **planification** sont communs, et un mail au groupe s'appuie sur tous les historiques. Configuration : `defaultMailbotConfig` (`src/config/mailbot.ts`), surcharges dans `mailbot.config.json` ; connexions dans `.env.mailbot`. Dépendances : `imapflow` (IMAP), `mailparser` (analyse des messages), `nodemailer` (composition et envoi).

```mermaid
flowchart TD
    IN([compose ?]) --> F[fetch-mails<br/>boîte historique de chaque profil : chercheur ↔ destinataires<br/>boîte du mailbot : adresses autorisées et groupe<br/>pièces jointes → resultats/mailbot/pieces/]
    F --> PAR
    subgraph PAR[parallèle]
        O[archive-omeka<br/>item bibo:Email + médias<br/>items foaf:Person liés]
        Z[zotero-attachments<br/>pièces jointes seules]
        R[mail-rag-index<br/>messages et pièces jointes<br/>→ collection Albert]
    end
    PAR --> D[draft-replies<br/>contradictorAgent<br/>→ brouillons en attente]
    D --> C[compose-mail<br/>tâche « envoi » : mailComposerAgent<br/>→ envoi SMTP ou brouillon]
    C --> OUT([rapport, brouillons.json → Omeka S])
    D -. notification .-> ADM[administrateur : onglet Brouillons<br/>vérifie, modifie, envoie ou rejette]
    ADM -- SMTP + copie IMAP --> MAIL[(boîte du mailbot)]
    MAIL -. synchronisation suivante .-> F
```

| Élément | Rôle |
|---|---|
| `fetch-mails` (`imap.ts` : `openImap`, `mailFolders`, `listEnvelopes`, `downloadMessages`, `parseMessage`) | boîtes lues l'une après l'autre : la boîte historique de chaque profil (`openImap(env, "history:<profil>")`, connexion `HISTORY_<PROFIL>_IMAP_*`), puis la boîte du mailbot (`"bot"`) ; une boîte injoignable n'empêche pas de lire les autres, l'étape échoue si aucune des boîtes à lire n'est lisible ; une boîte sans adresse à suivre n'est pas lue. Dossiers de la configuration (`profiles[].folders`, `bot.folders`), sinon boîte de réception + dossier des envoyés (attribut `\Sent`, ou nom usuel) ; une recherche IMAP `from` / `to` / `cc` par adresse suivie (`profiles[].recipients`, dans la plage `profiles[].since` – `profiles[].until` ; `bot.allowed` + `bot.group`) ; la plage est demandée au serveur au jour près (`SINCE` / `BEFORE`, avec une marge d'un jour) puis appliquée à la minute sur la date des enveloppes ; seules les enveloppes absentes de l'index sont téléchargées (Message-ID ; un message présent dans les deux boîtes n'est archivé qu'une fois), les plus anciennes d'abord, `mailbox.maxNewMessages` par boîte et par exécution ; sens : `sortant` si l'expéditeur est le propriétaire de la boîte (`profiles[].researcher.email`, ou `MAIL_FROM` / `SMTP_USER` pour le mailbot) ; analyse par `mailparser` (texte, ou HTML converti par `htmlToText`), citations retirées (`stripQuoted`) ; pièces jointes (hors images intégrées) écrites dans `pieces/<id>/` avec leur empreinte SHA-1 ; un message envoyé par mailbot est rattaché à son brouillon (`draftId`) |
| index local (`store.ts`) | `resultats/mailbot/messages.json` : identifiant stable (`messageKey` : SHA-1 du Message-ID), boîte (`history` / `bot`), profil, en-têtes, sens (`entrant` / `sortant`), texte, pièces jointes, et marqueurs d'archivage (`omekaItemId`, `zoteroKey`, `albertDocumentId`, et par pièce jointe `omekaMediaId`, `zoteroKey`, `albertDocumentId`) ; `writeMessages` fusionne les mises à jour partielles (pièces jointes par empreinte et nom), écriture atomique. Chaque étape traite les messages qui n'ont pas encore **son** marqueur : un service indisponible est repris à l'exécution suivante |
| `archive-omeka` | un item par message : classe `omeka.emailClass` (`bibo:Email`, si présente), `dcterms:type` `omeka.emailType`, `dcterms:identifier` = Message-ID (recherché avant création), `dcterms:title` sujet, expéditeur et destinataires (À et Cc) en **liens vers des items `foaf:Person`** (`omeka.senderTerm` = `dcterms:creator`, `omeka.recipientTerm` = `bibo:recipient`, repli `dcterms:audience`) ; une personne par adresse (`omeka.personClass`, clé `foaf:mbox` = URI `mailto:<adresse en minuscules>`, recherchée avant création, mise en cache pour l'exécution ; `foaf:name` ajouté s'il manquait ; vocabulaire FOAF chargé à la demande) ; un message archivé sans ces liens (`omekaPeople` absent de `messages.json`) est repris et relié (`addLinks`, sans doublon), `dcterms:date`, `dcterms:description` texte, `dcterms:relation` vers le message auquel il répond, `curation:data` (boîte, profil, en-têtes, sens, dossier, brouillon) ; pièces jointes en médias (`uploadWithFallback`) |
| `zotero-attachments` | pièces jointes seules (le mail lui-même n'est pas déposé dans Zotero) ; messages regroupés par collection cible : celle du profil (`profiles[].zoteroCollection`, sinon collection nommée `zotero.collectionName`, créée au besoin), ou celle de la boîte du mailbot (`zotero.botCollection`, sinon `botCollectionName`) ; chaque fichier est une pièce jointe isolée de la collection, marquée `mailbot:<id>` ; un fichier déjà présent (même marqueur, même nom) n'est pas redéposé ; fichiers de plus de `zotero.maxAttachmentMb` ignorés. La clé API Zotero doit avoir le droit d'écriture |
| `mail-rag-index` | collection privée Albert du profil (`rag.collectionName`) ou de la boîte du mailbot (`rag.botCollectionName`) ; un document `mail-<id>` par message (`messageMarkdown` : en-têtes et texte) et `pj-<id>-<empreinte>` par pièce jointe dont `extractAttachment` tire un texte ; métadonnées `kind`, `message_id`, `box`, `profile`, `date`, `direction`, `from`, `title` ; documents déjà présents retrouvés par leur préfixe ; vectorisation estimée dans le compteur (`rag.embeddingsModel`) |
| `draft-replies` (`generate.ts` : `draftReply`) | mails **entrants de la boîte du mailbot** envoyés par une adresse de `bot.allowed`, de moins de `reply.maxAgeDays` jours, sans brouillon (`rep-<id>`) et sans message du mailbot postérieur dans le même fil (`threadOf` : références, `In-Reply-To`, sinon sujet normalisé) ; recherche RAG dans la collection du profil du message et celle du mailbot, notices de leurs collections Zotero ; demande : auteur du mail et chercheur du profil, message, fil (`reply.threadMessages`, les deux boîtes), extraits RAG (recherche sur le sujet et le texte ; RAG indisponible : rédaction sans extraits), notices de la collection (`reply.zoteroItems`, hors courriels) ; réponse structurée (`contradictorSchema` : sujet, corps, objections avec numéros d'extraits) ; `signature` ajoutée ; administrateur prévenu par mail (`admin.email`, `notifyAdmin`) |
| `compose-mail` (`composeMail`) | seulement pour la tâche `envoi` : un mail adressé à **tout le groupe** (`bot.group` ; en « À » si `bot.groupVisible`, sinon en copie cachée, le message étant alors adressé au mailbot lui-même) ; derniers échanges du mailbot (`compose.archiveMessages`) et des historiques de tous les profils (`compose.historyMessages`, variable `{{historique}}`) ; recherche RAG et notices dans les collections de tous les profils et du mailbot, consigne `compose.instruction`, extraits RAG, notices les moins citées dans les mails déjà envoyés (`compose.zoteroItems`) ; envoi direct (`sendDraft`), ou brouillon si `compose.requireApproval` ; un échec d'envoi fait échouer l'étape |
| `sendDraft` (`generate.ts`, `smtp.ts`) | garde-fou : une réponse ne part qu'à des adresses de `bot.allowed`, un mail planifié qu'aux membres de `bot.group` ; message composé une fois (`MailComposer` : Message-ID `<mailbot.…@domaine>`, `In-Reply-To` et `References` pour une réponse), envoyé en SMTP, puis copié dans le dossier des envoyés de la boîte du mailbot (`bot.appendSent`, `appendToSent` ; dossier `Sent` créé s'il n'existe pas) : la synchronisation suivante l'archive comme tout autre message |
| brouillons (`store.ts`) | `resultats/mailbot/brouillons/<id>.json` (`rep-<message>` ou `ini-<empreinte>`) : statut `en attente`, `envoyé`, `rejeté`, `échec`, texte, message d'origine, sources (extraits, notices, fil), objections, historique des actions ; les brouillons de l'exécution sont aussi archivés (`brouillons.json`) et déposés dans l'item de configuration |
| `src/runners/mailbot.ts` | `npm run mailbot` (synchronisation) ou `npm run mailbot -- envoi` ; item de configuration (sans collection Zotero d'entrée), `rapport_mailbot.md`, archive `resultats/mailbot/executions/<runId>/` (`execution.json` : statut, tâche, totaux, tokens, coût), consommation dans l'historique (`appendUsageHistory("mailbot", …)`) |

**Planification** (`mailbotRoutes.ts`, `cron.ts`) : le serveur de mailbot vérifie toutes les 20 secondes les expressions cron à 5 champs (`*`, listes, intervalles, pas ; jour du mois et jour de la semaine combinés par « ou » quand les deux sont restreints, comme cron) de `schedule.sync` et `schedule.compose` (activées par `schedule.syncEnabled` et `schedule.composeEnabled`, heure locale du serveur). Une échéance atteinte lance une synchronisation ou la tâche `envoi` ; si un traitement est en cours, elle attend sa fin (un mail planifié, qui comprend une synchronisation, l'emporte). Derniers lancements, attente et journal dans `resultats/mailbot/planification.json`. Le serveur doit rester démarré (service `mailbot` de `docker-compose.yml`).

| Clé de configuration | Rôle |
|---|---|
| `profiles[]` : `id`, `researcher.email`, `name`, `description`, `orcid`, `recipients`, `folders`, `since`, `until`, `zoteroCollection` | un profil par chercheur dont l'historique est archivé : identifiant (minuscules et chiffres, unique, non renommé une fois enregistré : il nomme les clés de connexion), chercheur (présentation transmise aux agents ; identifiant ORCID normalisé et vérifié — clé de contrôle — à l'enregistrement), destinataires suivis, dossiers, plage de l'historique (`AAAA-MM-JJTHH:MM`, heure locale du serveur, bornes incluses à la minute ; vide = sans limite ; une date seule d'anciens réglages devient 00:00 / 23:59 ; début postérieur à la fin refusé), collection Zotero (vide : nommée). Tableau remplacé en bloc ; profils complétés au chargement (`normalizeMailbotConfig`), au moins un (`principal` par défaut) |
| `bot.allowed`, `group`, `groupVisible`, `folders`, `appendSent` | boîte du mailbot : adresses auxquelles il peut répondre, groupe des mails planifiés (visible ou en copie cachée) |
| `mailbox.maxNewMessages`, `stripQuoted` | lecture des deux boîtes |
| `zotero.enabled`, `collectionName`, `botCollection`, `botCollectionName`, `maxAttachmentMb` | pièces jointes dans Zotero (`{{chercheur}}` dans le nom d'une collection de profil) |
| `rag.enabled`, `collectionName`, `botCollectionName`, `chunkSize`, `chunkOverlap`, `embeddingsModel`, `limit`, `method` | RAG Albert |
| `reply.enabled`, `maxAgeDays`, `threadMessages`, `zoteroItems` | brouillons de réponse |
| `compose.requireApproval`, `instruction`, `archiveMessages`, `historyMessages`, `zoteroItems` | mails planifiés au groupe |
| `signature` | texte ajouté à chaque mail rédigé par un agent (transparence envers les destinataires) |
| `admin.email`, `admin.notify` | notification des brouillons en attente |
| `schedule.syncEnabled`, `sync`, `composeEnabled`, `compose` | planification (cron) |
| `omeka.emailClass`, `emailType` | messages dans Omeka S |
| `omeka.personClass`, `senderTerm`, `recipientTerm` | personnes (`foaf:Person`, clé `foaf:mbox`) et propriétés qui les relient au message (`dcterms:creator`, `bibo:recipient`) |
| `models.analytics` | modèle des agents (modifiable par agent dans l'onglet Workflow) |
| `orcid.worksLimit` | nombre de travaux (les plus récents) de la fiche ORCID transmis à `researcherProfileAgent` |
| `outputDir` | `resultats/mailbot` |

Connexions propres (`.env.mailbot`, page Paramètres ; `POST /api/check` teste chaque boîte en IMAP — dossiers lus et nombre de messages avec les adresses suivies — et l'authentification SMTP sans rien envoyer ; erreurs explicites : mot de passe d'application Gmail, port IMAP saisi pour SMTP ou l'inverse, délai de 15 s) : boîte historique de chaque profil `HISTORY_<PROFIL>_IMAP_HOST`, `_PORT` (993), `_SECURE`, `_USER`, `_PASSWORD` (ex. `HISTORY_PRINCIPAL_IMAP_HOST` ; champs générés sur la page Paramètres d'après les profils enregistrés, sans redémarrage : `historyFields`, `envFields`) ; boîte du mailbot `BOT_IMAP_HOST`, `BOT_IMAP_PORT` (993), `BOT_IMAP_SECURE`, `BOT_IMAP_USER` et `BOT_IMAP_PASSWORD` (par défaut ceux du SMTP), `SMTP_HOST`, `SMTP_PORT` (465), `SMTP_SECURE`, `SMTP_USER` et `SMTP_PASSWORD` (par défaut ceux d'IMAP du mailbot), `MAIL_FROM`, `MAIL_FROM_NAME` ; `MAILBOT_URL` (lien de la notification).

Routes propres au serveur mailbot (`src/ui/mailbotRoutes.ts`) :

| Méthode et route | Rôle |
|---|---|
| `GET`, `POST /api/mailbot/settings` | configuration (expressions cron, profils — au moins un, identifiants valides et uniques —, adresses des chercheurs, de l'administrateur et listes d'adresses vérifiées) |
| `GET /api/mailbot/overview` | totaux des messages (par boîte, par profil, sens, pièces jointes, Omeka S, Zotero, RAG), brouillons, planification |
| `GET /api/mailbot/messages?box=&profile=&q=&limit=`, `GET /api/mailbot/message?id=` | archive locale (extrait de 240 caractères dans la liste, texte complet pour un message) |
| `GET /api/mailbot/attachment?id=&sha1=` | pièce jointe archivée, toujours en téléchargement (`application/octet-stream`, `nosniff`), chemin contrôlé sous `outputDir` |
| `GET /api/mailbot/drafts` | brouillons, du plus récent au plus ancien |
| `POST /api/mailbot/drafts/save` | `{ id, subject, body }` : modification par l'administrateur |
| `POST /api/mailbot/drafts/send` | `{ id, subject?, body? }` : validation et envoi (`sendDraft`, connexions du serveur) ; 409 si déjà envoyé, 502 si l'envoi échoue (brouillon en `échec`) |
| `POST /api/mailbot/drafts/reject` | `{ id, note? }` |
| `POST /api/mailbot/orcid-profile` | `{ orcid, description? }` : lit la fiche ORCID publique et fait rédiger la présentation du chercheur (la présentation existante est transmise à l'agent) ; renvoie `{ orcid, name, description, works, tokens }`, rien n'est enregistré (400 : identifiant invalide ; 502 : ORCID ou Albert indisponible) |
| `POST /api/mailbot/drafts/regenerate` | `{ id, hint? }` : nouvelle rédaction par l'agent avec une précision de l'administrateur ; renvoie le brouillon et les tokens consommés |
| `GET /api/mailbot/schedule` | échéances, prochaines dates, derniers lancements, attente, fuseau horaire |
| `GET /api/mailbot/runs`, `GET /api/mailbot/results?run=`, `GET /api/mailbot/file?name=&run=` | exécutions (archive locale et items de configuration `workflowId = mailbot`) ; fichiers `rapport_mailbot.md` et `brouillons.json` (archive locale, sinon médias Omeka S) |

Tâche secondaire (`TASKS.mailbot`) : `POST /api/run?task=envoi`. La page `mailbot.html` a les onglets Brouillons (validation, objections et sources dépliables, nouvelle proposition, rejet ; adresse `#brouillons` utilisée par la notification), Archives, Planification, Réglages, Workflow, Exécution et Exécutions. Les textes des mails reçus sont affichés comme du texte (jamais interprétés en HTML) ; les rapports markdown sont nettoyés par DOMPurify.

## 15. Documentation et conteneur

- `npm run docs` convertit `docs/*.md` en `docs/html/*.html` (script `scripts/build-docs.ts`, bibliothèque **marked** ; les diagrammes **Mermaid** sont rendus dans le navigateur ; une image markdown `![légende](img/x.png)` devient une figure légendée).
- `npm run docs:captures [nom…]` reprend les copies d'écran du guide utilisateur (`docs/img/*.png`, script `scripts/captures-docs.ts`, **Playwright**, fenêtre 1280×800) sur les trois serveurs locaux, qui doivent être lancés (`PAPER_URL`, `EXPLO_URL`, `CHAOTICUM_URL` pour d'autres adresses) : chaque capture ouvre un onglet, joue ses actions (charger une analyse, ouvrir un agent, parcourir une partition sans enregistrer de séance) ; les identifiants de la page Paramètres sont masqués. Les captures montrent les données de la bibliothèque connectée : les reprendre sur une collection de démonstration avant publication.
- `Dockerfile` : image `node:22-bookworm-slim`, code dans `/app`, données dans le volume `/data`, Chromium de Playwright (`PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`, avec ses bibliothèques système), commandes `workflow-ui` (serveur de l'application `WORKFLOW_APP`), `workflow`, `workflow-explo`, `workflow-chaoticum` et `workflow-mailbot` (lignes de commande).
- `docker-compose.yml` : quatre services à partir de la même image, `workflow` (Atelier, 7272), `explo` (exploZoteroAnno, 7273), `chaoticum` (chaoticumSeminario, 7276) et `mailbot` (7278, qui porte la planification), publiés sur `127.0.0.1` et partageant `./data`.
- `docker/entrypoint.sh` : le conteneur démarre en root, rétablit si besoin la propriété de `/data` pour l'utilisateur `node` (uid 1000), puis exécute la commande sous `node` avec `setpriv`. Les commandes `workflow`, `workflow-explo` et `workflow-ui` lancées par `docker compose exec` (en root) passent aussi par ce point d'entrée.
- `docker-compose.yml` (suite) : volume `./data:/data` commun, `host.docker.internal` pour un Omeka S local ; le contrôle de santé interroge le port de l'application du conteneur (`WORKFLOW_APP`).
- `.vscode/launch.json` : débogage des quatre workflows sans interface, des quatre serveurs sur 7282, 7283, 7286 et 7288 (avec suivi du workflow lancé en processus enfant) et du fichier courant.

## 16. Limites connues

- `tsc --noEmit` signale des erreurs de typage liées à la configuration TypeScript (CommonJS avec `verbatimModuleSyntax`) et aux types Mastra (étapes sans schéma) ; l'exécution par tsx n'est pas affectée.
- La reconstruction des passages surlignés d'un PDF est une approximation proportionnelle à la largeur des blocs de texte.
- Les sites protégés contre les robots ne peuvent pas être téléchargés : utiliser un fichier local.
- Le contexte des modèles limite la taille des textes transmis (appel très long, plan très détaillé).
- exploZoteroAnno : le repli « même titre et même année » peut fusionner deux documents distincts au titre identique (comptes rendus, éditions successives) ; la fusion se désactive par `analysis.mergeDuplicates`. Un doublon déjà enregistré dans Omeka S par une exécution antérieure n'est pas supprimé (avertissement dans le journal).
- chaoticumSeminario : les iframes de diapos et de contributions dépendent de la disponibilité des sites ; une URL proposée par le public n'est affichée qu'après vérification de son autorisation d'intégration, et la modération est recommandée en public. Les contributions sont rattachées à l'écran affiché au moment de leur lecture (décalage possible de `pollSeconds`). Le diagramme est produit par Albert (Mermaid) : l'API NotebookLM n'offre pas de génération de diagramme.
- RAG : seul le texte extrait des documents est indexé (pas les annotations ni les notes) ; un document modifié après son indexation n'est pas redéposé (supprimer le document dans Albert pour forcer un nouveau dépôt) ; renommer une collection Zotero crée une nouvelle collection Albert à la prochaine analyse.
- exploZoteroAnno : les annotations sans auteur (bibliothèque personnelle, PDF annotés hors Zotero) ne peuvent pas être attribuées et sont regroupées sous `analysis.unassignedLabel`.
- mailbot : la planification n'existe que tant que le serveur de mailbot tourne (une échéance manquée serveur arrêté n'est pas rattrapée). Un message modifié après son archivage n'est pas réarchivé. Le retrait des citations (`stripQuoted`) repose sur les formules usuelles (« Le … a écrit : », « > ») et peut en manquer d'autres. La qualité des objections dépend des extraits retrouvés : l'administrateur vérifie les sources avant tout envoi de réponse.
- mailbot, profils : un message présent dans les boîtes de deux profils (échange entre deux chercheurs suivis) n'est archivé qu'une fois, dans le profil lu en premier. Retirer un profil ne supprime pas ses messages archivés. Un message de la boîte du mailbot est rattaché au premier profil concerné, même si plusieurs le sont.
