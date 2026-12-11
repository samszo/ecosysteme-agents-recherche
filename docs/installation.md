# Documentation d'installation

Ce guide explique comment installer l'écosystème d'agents et ses quatre applications, l'**Atelier d'articles** (réponse à un appel à propositions, port 7272), **exploZoteroAnno** (annotation collective, port 7273), **chaoticumSeminario** (partition de conférence, port 7276) et **mailbot** (correspondance argumentée avec un chercheur, port 7278), soit **en local avec Node.js**, soit **dans un conteneur Docker**, puis comment préparer les trois services dont il dépend : l'API **Albert**, **Zotero** et **Omeka S**. Pour débuter rapidement, une **instance Omeka S préparée** (application et base de données) est fournie, et la section 8 décrit l'installation complète sur un **serveur Debian / Apache / Let's Encrypt**.

```mermaid
flowchart TD
    A([Début]) --> B{Docker disponible ?}
    B -- oui --> C[Installation Docker<br/>docker compose up -d]
    B -- non --> D[Installation locale<br/>Node.js 22+ et npm ci]
    C --> E[Créer data/.env]
    D --> F[Créer .env]
    E --> O{Omeka S disponible ?}
    F --> O
    O -- oui --> G[Préparer Omeka S<br/>vocabulaires, clé API, types de fichiers]
    O -- non --> P[Instance préparée<br/>omk_academic-paper-factory.zip + .sql]
    P --> S[Sécuriser : nouveau compte,<br/>nouvelle clé, compte de démo supprimé]
    S --> H
    G --> H[Préparer Zotero<br/>clé API, bibliothèque de groupe]
    H --> I[Ouvrir les interfaces<br/>Atelier 127.0.0.1:7272<br/>exploZoteroAnno 127.0.0.1:7273<br/>chaoticumSeminario 127.0.0.1:7276<br/>mailbot 127.0.0.1:7278]
    I --> J[Tester les connexions]
    J -- toutes vertes --> K([Prêt : lancer un traitement])
    J -- erreur --> L[Voir la section Dépannage]
    L --> J
```

## 1. Prérequis

| Élément | Version / détail |
|---|---|
| Node.js | 22 ou plus récent (installation locale) |
| npm | fourni avec Node.js |
| Docker | Docker Engine 24+ et Docker Compose v2 (installation Docker) |
| API Albert | une clé d'API (Etalab) donnant accès aux modèles `openai/gpt-oss-120b` et `mistralai/Ministral-3-8B-Instruct-2512` (modifiables) ; pour le RAG d'exploZoteroAnno, aux collections, documents et à la recherche (`/v1/collections`, `/v1/documents`, `/v1/search`) |
| Zotero | un compte, une clé d'API en lecture, idéalement une **bibliothèque de groupe** pour les annotations de plusieurs juges (indispensable pour exploZoteroAnno : c'est elle qui conserve l'auteur de chaque annotation) |
| Omeka S | une instance accessible, une clé d'API avec droits d'écriture, les vocabulaires listés plus bas |
| Chromium (Playwright) | chaoticumSeminario : copies d'écran des diapos. En local : `npx playwright install chromium` ; inclus dans l'image Docker |
| Accès internet | pour les API, et pour les bibliothèques d'affichage (marked, sigma.js, Mermaid) chargées depuis jsDelivr |

## 2. Variables d'environnement (`.env`)

Le fichier `.env` contient les accès aux services. Un modèle est fourni dans `.env.example`. Toutes ces valeurs sont aussi modifiables depuis la page **⚙ Paramètres** de chaque application (`/parametres`).

| Variable | Obligatoire | Description |
|---|---|---|
| `ALBERT_API_KEY` | oui | Clé de l'API Albert |
| `ZOTERO_API_KEY` | oui | Clé Zotero (https://www.zotero.org/settings/keys), accès en lecture à la bibliothèque |
| `ZOTERO_USER_ID` | oui | Identifiant numérique de l'utilisateur Zotero (affiché sur la page des clés) |
| `ZOTERO_GROUP_ID` | non | Identifiant du groupe Zotero ; s'il est défini, c'est la bibliothèque du groupe qui est lue |
| `OMKS_API_URL` | oui | URL de l'API Omeka S, par ex. `https://mon-omeka.fr/api` |
| `OMKS_KEY_IDENTITY` | oui | Identité de la clé d'API Omeka S |
| `OMKS_KEY_CREDENTIAL` | oui | Secret de la clé d'API Omeka S |
| `PORT` | non | Port de l'Atelier d'articles (7272 par défaut) |
| `EXPLO_PORT` | non | Port d'exploZoteroAnno (7273 par défaut) |
| `CHAOTICUM_PORT`, `CHAOTICUM_HOST`, `CHAOTICUM_URL` | non | Port (7276 par défaut), adresse d'écoute et adresse publique de chaoticumSeminario |
| `GRIST_API_KEY` | non | chaoticumSeminario : clé Grist, pour lire une table de réponses privée et pour modifier ou supprimer des contributions dans Grist depuis le lecteur (droit d'écriture sur le document) |
| `HOST`, `EXPLO_HOST` | non | Adresse d'écoute de chaque serveur (`127.0.0.1` par défaut) |
| `PAPER_URL`, `EXPLO_URL` | non | Adresses publiques des deux applications, pour les liens entre elles (derrière un proxy) |
| `WORKFLOW_APP` | non | Application servie par `src/ui/server.ts` sans argument : `paper` (défaut) ou `explo` (utilisé par Docker) |
| `MAILBOT_PORT`, `MAILBOT_HOST`, `MAILBOT_URL` | non | Port (7278 par défaut), adresse d'écoute et adresse publique de mailbot (lien de la notification des brouillons) |
| `HISTORY_<PROFIL>_IMAP_HOST`, `_PORT`, `_SECURE`, `_USER`, `_PASSWORD` | mailbot | Boîte « historique » du chercheur de chaque profil (ex. `HISTORY_PRINCIPAL_IMAP_HOST`), lue sans modification (993 et TLS par défaut ; Gmail : mot de passe d'application obligatoire) |
| `BOT_IMAP_HOST`, `BOT_IMAP_PORT`, `BOT_IMAP_SECURE`, `BOT_IMAP_USER`, `BOT_IMAP_PASSWORD` | mailbot | Boîte du mailbot (identifiant et mot de passe repris du SMTP s'ils sont vides) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_FROM_NAME` | mailbot | Envoi des mails du mailbot (465 et TLS par défaut, 587 avec STARTTLS ; identifiant et mot de passe repris de la boîte du mailbot s'ils sont vides) |
| `EXPLO_ENV_FILE`, `CHAOTICUM_ENV_FILE`, `MAILBOT_ENV_FILE` | non | Fichiers de connexions propres à exploZoteroAnno (`.env.explo`), chaoticumSeminario (`.env.chaoticum`) et mailbot (`.env.mailbot`) |
| `WORKFLOW_CONFIG_FILE`, `EXPLO_CONFIG_FILE`, `CHAOTICUM_CONFIG_FILE`, `MAILBOT_CONFIG_FILE` | non | Fichiers de configuration de chaque application (`workflow.config.json`, `explo.config.json`, `chaoticum.config.json`, `mailbot.config.json`) |
| `WORKFLOW_HISTORY_FILE` | non | Historique des exécutions de l'Atelier (`workflow.history.json`) |

Chaque application a **son propre serveur**, avec son port, sa configuration et son traitement en cours : les deux peuvent traiter en même temps. exploZoteroAnno lit `.env`, **surchargé par `.env.explo`** (nom modifiable par `EXPLO_ENV_FILE`) : on peut ainsi lui donner d'autres connexions (par exemple une autre bibliothèque de groupe Zotero ou une autre instance Omeka S). Sa page *Paramètres* n'écrit dans `.env.explo` que les valeurs qui diffèrent de `.env` ; les autres restent « héritées ».

> Le fichier `.env` contient des secrets : il est exclu de git (`.gitignore`) et de l'image Docker (`.dockerignore`).

## 3. Installation locale (Node.js)

```bash
git clone https://github.com/samszo/ecosysteme-agents-recherche.git
cd ecosysteme-agents-recherche
npm ci
cp .env.example .env    # puis renseigner les valeurs
npm run ui              # Atelier d'articles : http://127.0.0.1:7272
npm run ui:explo        # exploZoteroAnno (autre terminal) : http://127.0.0.1:7273
npx playwright install chromium   # une fois : navigateur des copies d'écran (chaoticumSeminario)
npm run ui:chaoticum    # chaoticumSeminario (autre terminal) : http://127.0.0.1:7276
npm run ui:mailbot      # mailbot (autre terminal) : http://127.0.0.1:7278
```

Commandes disponibles :

| Commande | Rôle |
|---|---|
| `npm run ui` | Serveur de l'Atelier d'articles (port `PORT`, 7272) : paramètres, lancement, suivi, résultats |
| `npm run ui:explo` | Serveur d'exploZoteroAnno (port `EXPLO_PORT`, 7273) |
| `npm run ui:chaoticum` | Serveur de chaoticumSeminario (port `CHAOTICUM_PORT`, 7276) : configuration, génération, lecteur de partition |
| `npm run chaoticum` | Génère une partition chaoticumSeminario en ligne de commande |
| `npm run chaoticum:index -- diapos` (ou `bibliotheque`, `tout`) | Indexe les diapos ou la bibliothèque dans les collections RAG Albert de chaoticumSeminario (incrémental) |
| `npm run ui:mailbot` | Serveur de mailbot (port `MAILBOT_PORT`, 7278) : brouillons, archives, **planification** (doit rester démarré) |
| `npm run mailbot` (`-- envoi`) | Synchronisation de mailbot en ligne de commande (avec `envoi` : puis mail planifié) |
| `npm start` | Lance le workflow de l'Atelier d'articles en ligne de commande avec la configuration enregistrée |
| `npm run explo` | Lance le workflow exploZoteroAnno (annotation collective) en ligne de commande |
| `npm run docs` | Régénère la documentation HTML (`docs/html/`) à partir des fichiers markdown |
| `npm run docs:captures` | Reprend les copies d'écran du guide utilisateur (`docs/img/`) sur les serveurs lancés |

Les fichiers produits sont écrits dans `resultats/atelier/` (AttenduAPP, PropAPP, rapport, relecture, graphe, désaccords) et `resultats/explo/` (guide d'annotation, participation, collaborations, réseau, thèmes, rapport) : à la racine du projet en local, dans `data/resultats/` avec Docker.

Fichiers de données de chaque application (répertoire courant en local, `data/` avec Docker) :

| | Atelier d'articles | exploZoteroAnno | chaoticumSeminario | mailbot |
|---|---|---|---|
| Connexions | `.env` | `.env`, surchargé par `.env.explo` | `.env`, surchargé par `.env.chaoticum` | `.env`, surchargé par `.env.mailbot` |
| Configuration | `workflow.config.json` | `explo.config.json` | `chaoticum.config.json` | `mailbot.config.json` |
| Historique | `workflow.history.json` | `resultats/explo/analyses/` et configurations dans Omeka S | partitions et séances dans `resultats/chaoticum/partitions/` et Omeka S | `resultats/mailbot/executions/`, `messages.json`, `brouillons/`, `planification.json` et Omeka S |
| Résultats | `resultats/atelier/` | `resultats/explo/` | `resultats/chaoticum/partitions/<partition>/` | `resultats/mailbot/` (pièces jointes dans `pieces/`) |
| Appels importés | `aap/` | — | — |

### Déboguer avec Visual Studio Code

Le fichier `.vscode/launch.json` fournit des configurations de débogage (*Exécuter et déboguer*), avec points d'arrêt directement dans les fichiers `.ts` (exécution par tsx) :

| Configuration | Usage |
|---|---|
| *Workflow : Atelier d'articles* | workflow de l'Atelier sans interface (comme `npm start`) |
| *Workflow : exploZoteroAnno* | workflow exploZoteroAnno sans interface (comme `npm run explo`) |
| *Interface : Atelier d'articles (7282)* | serveur de l'Atelier **et** workflow lancé depuis l'interface (processus enfant suivi par `autoAttachChildProcesses`) |
| *Interface : exploZoteroAnno (7283)* | idem pour exploZoteroAnno |
| *Workflow : chaoticumSeminario*, *Interface : chaoticumSeminario (7286)* | idem pour chaoticumSeminario |
| *Workflow : mailbot*, *Interface : mailbot (7288)* | idem pour mailbot |
| *Interfaces : les trois applications* | les trois serveurs en même temps, liens entre eux fonctionnels |
| *Fichier courant (tsx)* | le fichier `.ts` ouvert dans l'éditeur |

Les interfaces de débogage écoutent sur 7282, 7283 et 7286 pour ne pas entrer en conflit avec les conteneurs Docker (7272, 7273, 7276). Ces lancements utilisent les mêmes fichiers de données que `npm run ui` : un traitement lancé en débogage écrit réellement dans Omeka S et consomme des tokens Albert.

## 4. Installation Docker

L'image contient le code dans `/app` ; les **données** (`.env`, `.env.explo`, `.env.chaoticum`, `.env.mailbot`, fichiers de configuration, historique, résultats, partitions, fichiers d'appels importés) sont dans le volume `/data`, monté depuis le dossier `data/` du projet. L'image contient aussi Chromium (Playwright, dans `/ms-playwright`) pour les copies d'écran de chaoticumSeminario. `docker-compose.yml` démarre **quatre services** à partir de la même image, un par application (variable `WORKFLOW_APP`) :

| Service | Conteneur | Application | Adresse |
|---|---|---|---|
| `workflow` | `ecosysteme-agents-recherche` | Atelier d'articles (`WORKFLOW_APP=paper`) | http://127.0.0.1:7272 |
| `explo` | `ecosysteme-agents-recherche-explo` | exploZoteroAnno (`WORKFLOW_APP=explo`) | http://127.0.0.1:7273 |
| `chaoticum` | `ecosysteme-agents-recherche-chaoticum` | chaoticumSeminario (`WORKFLOW_APP=chaoticum`) | http://127.0.0.1:7276 |
| `mailbot` | `ecosysteme-agents-recherche-mailbot` | mailbot (`WORKFLOW_APP=mailbot`), avec sa planification | http://127.0.0.1:7278 |

```mermaid
flowchart LR
    subgraph Hôte
        B[Navigateur<br/>127.0.0.1:7272, :7273, :7276]
        D[(dossier data/<br/>.env, .env.explo,<br/>configurations, resultats/)]
        O[Omeka S local<br/>optionnel]
    end
    subgraph C1["Service workflow (7272)"]
        UI1[Interface Atelier<br/>workflow-ui] --> WF1[runners/paper.ts<br/>processus enfant]
    end
    subgraph C2["Service explo (7273)"]
        UI2[Interface exploZoteroAnno<br/>workflow-ui] --> WF2[runners/explo.ts<br/>processus enfant]
    end
    subgraph C3["Service chaoticum (7276)"]
        UI3[Interface et lecteur<br/>chaoticumSeminario] --> WF3[runners/chaoticum.ts<br/>+ Chromium]
    end
    B -- ports publiés sur 127.0.0.1 --> UI1
    B --> UI2
    B --> UI3
    D <-- volume /data --> C3
    D <-- volume /data --> C1
    D <-- volume /data --> C2
    WF1 & WF2 -- host.docker.internal --> O
    WF1 & WF2 --> EXT[(API Albert,<br/>API Zotero)]
```

```bash
mkdir -p data
cp .env.example data/.env      # puis renseigner les valeurs
docker compose up -d --build   # construit l'image et démarre les quatre interfaces
docker compose logs -f         # suivre le démarrage
```

L'Atelier d'articles est disponible sur http://127.0.0.1:7272, exploZoteroAnno sur http://127.0.0.1:7273 chaoticumSeminario sur http://127.0.0.1:7276 et mailbot sur http://127.0.0.1:7278 (les ports ne sont publiés que sur la machine hôte). Pour ne démarrer qu'une application : `docker compose up -d workflow` (ou `explo`, `chaoticum`, `mailbot`).

Le conteneur démarre en root le temps de vérifier le volume : si le dossier `data/` ou ses fichiers n'appartiennent pas à l'utilisateur `node` du conteneur (uid 1000), c'est le cas quand ils ont été créés par root sur un serveur Linux, leur propriétaire est rétabli (`🔧 Droits du volume /data attribués à l'utilisateur node` dans le journal). L'interface et le workflow s'exécutent ensuite sans les droits root. Sur l'hôte, `data/` appartient donc à l'uid 1000 : l'éditer avec `sudo` ou avec l'utilisateur d'uid 1000.

Autres commandes utiles :

```bash
docker compose exec workflow workflow        # workflow de l'Atelier en ligne de commande dans le conteneur
docker compose exec explo workflow-explo     # workflow exploZoteroAnno en ligne de commande
docker compose exec chaoticum workflow-chaoticum  # génération d'une partition en ligne de commande
docker compose exec mailbot workflow-mailbot      # synchronisation mailbot en ligne de commande (envoi : puis mail planifié)
docker compose restart                       # redémarrer les quatre services (après une modification du .env)
docker compose restart explo                 # redémarrer un seul service
docker compose down                          # arrêter
docker compose build --no-cache              # reconstruire après une mise à jour du code
```

**Omeka S installé sur la machine hôte** : dans le conteneur, `localhost` désigne le conteneur lui-même. Le même `.env` peut pourtant servir en local et dans Docker : dans le conteneur (`RUNNING_IN_DOCKER=1`), une URL `http://localhost/…` ou `http://127.0.0.1/…` est automatiquement redirigée vers `host.docker.internal` (déclaré dans `docker-compose.yml`) pour les requêtes, tandis que les liens affichés (rapport, graphe) gardent l'URL d'origine, ouvrable depuis le navigateur de l'hôte.

## 5. Préparer Omeka S

### Démarrer avec l'instance Omeka S préparée

Deux fichiers permettent de démarrer avec une instance Omeka S déjà configurée pour le workflow :

| Fichier | Contenu |
|---|---|
| `install/omk_academic-paper-factory.zip` | application **Omeka S 4.2.1** avec les modules Annotate, Common, CustomVocab, EasyAdmin et Log |
| `install/omk_academic-paper-factory.sql` | base de données (MariaDB / MySQL, utf8mb4) : vocabulaires `dcterms`, `dctype`, `bibo`, `foaf`, `jdc`, `skos`, `curation`, `oa`, `rdf` ; types de fichiers autorisés (`md`, `csv`, `bib`, `html`, `json`, `txt`…) ; aucun contenu, aucune session ni journal |

La base contient un **compte d'administration de démarrage**, à supprimer après la première connexion :

| | |
|---|---|
| Identifiant | `admin@academic-article-factory.ai` |
| Mot de passe | `MotDePasseAChanger` |
| Clé d'API – identité (`OMKS_KEY_IDENTITY`) | `KKdoJi6f8SZUncBjK1YEZr32QTP5W0BF` |
| Clé d'API – secret (`OMKS_KEY_CREDENTIAL`) | `eibRXdDZkY7O5YkIvkAjHmmgT3GSlMKt` |

> ⚠️ **Ces identifiants sont publics** (ils figurent dans cette documentation). Une instance accessible depuis internet qui les conserve est ouverte à tous en écriture. Les étapes de sécurisation ci-dessous sont **obligatoires**, avant toute mise en ligne.

```mermaid
flowchart LR
    A[Créer la base<br/>et son utilisateur] --> B[Importer<br/>omk_academic-paper-factory.sql]
    B --> C[Décompresser<br/>omk_academic-paper-factory.zip]
    C --> D[Renseigner<br/>config/database.ini]
    D --> E[Connexion avec<br/>le compte de démarrage]
    E --> F[Créer son compte<br/>administrateur global]
    F --> G[Se reconnecter,<br/>créer sa clé d'API]
    G --> H[Supprimer le compte<br/>de démarrage et sa clé]
    H --> I[Reporter la nouvelle clé<br/>dans .env]
```

**1. Base de données** (adapter le nom, l'utilisateur et le mot de passe) :

```bash
sudo mysql -e "CREATE DATABASE omeka CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'omeka'@'localhost' IDENTIFIED BY 'un-mot-de-passe-solide';
GRANT ALL PRIVILEGES ON omeka.* TO 'omeka'@'localhost'; FLUSH PRIVILEGES;"
```

```bash
mysql -u omeka -p omeka < install/omk_academic-paper-factory.sql
```

**2. Application** : décompresser l'archive dans le dossier servi par le serveur web.

```bash
unzip -q install/omk_academic-paper-factory.zip -d /var/www/
```

**3. Connexion à la base** : remplacer **tout** le contenu de `config/database.ini` (le fichier livré contient les paramètres de la machine où l'archive a été préparée).

```ini
user     = "omeka"
password = "un-mot-de-passe-solide"
dbname   = "omeka"
host     = "localhost"
```

**4. Droits d'écriture** : le serveur web doit pouvoir écrire dans `files/` et `logs/` (sous Debian, utilisateur `www-data`).

**5. Sécurisation** (dans l'interface d'administration d'Omeka S) :

1. Se connecter avec `admin@academic-article-factory.ai` / `MotDePasseAChanger`.
2. *Utilisateurs › Ajouter* : créer son propre compte, rôle **Administrateur global**, puis définir son mot de passe.
3. Se déconnecter, se reconnecter avec ce nouveau compte.
4. *Utilisateurs › son compte › Clés d'API* : créer une clé pour le workflow et noter immédiatement son **secret** (il n'est affiché qu'une fois).
5. *Utilisateurs* : **supprimer** le compte `admin@academic-article-factory.ai` (sa clé d'API est supprimée avec lui).
6. Reporter la nouvelle clé dans `.env` (`OMKS_KEY_IDENTITY`, `OMKS_KEY_CREDENTIAL`) et l'URL de l'instance dans `OMKS_API_URL` (par exemple `https://omeka.example.org/api`).

Pour un simple essai en local, la clé de démarrage peut être utilisée telle quelle dans `.env`, à condition que l'instance ne soit pas accessible depuis le réseau.

### Vocabulaires

Le workflow utilise les vocabulaires suivants (réglage `omeka.vocabs`). La page **⚙ Paramètres › Enregistrer et tester les connexions** signale ceux qui manquent.

| Préfixe | Usage | Installation |
|---|---|---|
| `dcterms` | métadonnées de tous les items | fourni avec Omeka S |
| `bibo` | classes des documents, BibTeX (DOI, ISSN…) | fourni avec Omeka S |
| `skos` | classe `skos:Concept` des concepts | import (Admin › Vocabulaires) |
| `oa` | classe `oa:Annotation` des annotations | module **Annotate** ou import de `http://www.w3.org/ns/oa#` |
| `curation` | `curation:access`, `curation:tag`, `curation:category`, `curation:type`… | module **Curation** (Daniel Berthereau) |

La classe de l'appel à propositions, `bibo:CallForPapers`, ne fait pas partie de BIBO : si elle est absente, l'appel est enregistré en `bibo:Document` (réglage `omeka.cfpClass`).

### Clé d'API

Dans Omeka S : *Utilisateur › Modifier › Clés d'API › Nouvelle clé*. L'utilisateur doit pouvoir créer et modifier des items et des médias. Reporter l'identité et le secret dans `OMKS_KEY_IDENTITY` et `OMKS_KEY_CREDENTIAL`.

### Types de fichiers autorisés

Le workflow dépose des médias de plusieurs formats. Dans *Admin › Paramètres › Sécurité*, ajouter si besoin :

| Extension | Type MIME | Fichiers concernés |
|---|---|---|
| `md` | `text/markdown`, `text/plain` | AttenduAPP, PropAPP, rapport, relecture |
| `bib` | `application/x-bibtex`, `text/plain` | références BibTeX |
| `csv` | `text/csv`, `text/plain` | désaccords entre juges |
| `html` | `text/html` | graphe sigma.js, réseau des collaborations, pages web enregistrées |
| `json` | `application/json`, `text/plain` | exploZoteroAnno : données de participation et de collaborations, trace de l'indexation RAG sur chaque document |

Un type refusé n'interrompt pas le traitement. Si seule l'**extension** est refusée (cas fréquent de `csv`, `bib` ou `md`), le fichier est déposé une seconde fois avec l'extension `.txt`, son format d'origine étant noté dans `dcterms:format`. Si le **type de contenu** est refusé aussi, un avertissement indique quoi autoriser et le fichier reste disponible localement. Le graphe de l'Atelier au format JSON (`visualisation_graphe.json`) n'est pas déposé : ses données sont incluses dans `visualisation_graphe.html`.

## 6. Préparer Zotero

1. Créer une clé sur https://www.zotero.org/settings/keys avec l'accès en lecture à la bibliothèque (et au groupe).
2. Pour mesurer l'accord inter-juges, utiliser une **bibliothèque de groupe** : chaque annotation y garde son auteur. Renseigner alors `ZOTERO_GROUP_ID`.
3. Choisir la collection à traiter dans l'interface : la liste est chargée depuis la bibliothèque enregistrée sur la page *Paramètres*, qui indique pendant la saisie la bibliothèque et son nombre de collections.
4. Pour **exploZoteroAnno**, chaque collaborateur doit être membre du groupe et annoter dans le lecteur de Zotero (les annotations y gardent leur auteur et leur date). Le guide d'annotation produit par l'application explique la marche à suivre.

## 7. Vérifier l'installation

**Atelier d'articles**

1. Ouvrir http://127.0.0.1:7272.
2. **⚙ Paramètres › Enregistrer et tester les connexions** : Albert, Zotero et Omeka S doivent apparaître en vert.
3. Onglet **Configuration** : choisir la collection Zotero et l'appel à propositions, puis **Enregistrer et lancer**.

**exploZoteroAnno**

1. Ouvrir http://127.0.0.1:7273 (ou le lien dans l'en-tête de l'Atelier).
2. **⚙ Paramètres › Enregistrer et tester les connexions** : les connexions sont héritées de `.env` ; une valeur modifiée ici est enregistrée dans `.env.explo`.
3. Onglet **Grille** : choisir la collection, puis **Enregistrer et analyser** ; les onglets Participation, Collaborations, Thèmes et Rapport se remplissent à la fin du traitement, et l'onglet **RAG** permet d'interroger la collection (créer d'abord les modèles de prompt par défaut).

```mermaid
sequenceDiagram
    actor U as Utilisateur
    participant UI as Interface
    participant A as Albert
    participant Z as Zotero
    participant O as Omeka S
    U->>UI: Tester les connexions
    UI->>UI: enregistre .env (ou .env.explo) et la configuration
    UI->>A: GET /models
    A-->>UI: liste des modèles
    UI->>Z: GET /collections
    Z-->>UI: collections de la bibliothèque
    UI->>O: GET /vocabularies, PATCH d'un item inexistant
    O-->>UI: vocabulaires installés, clé valide (404) ou refusée (403)
    UI-->>U: ✓ Albert ✓ Zotero ✓ Omeka S (ou vocabulaires manquants)
```

## 8. Installation sur un serveur Debian / Apache / Let's Encrypt

Protocole pour un serveur **Debian 12 (bookworm) ou 13 (trixie)** hébergeant Omeka S (à partir de l'instance préparée) derrière **Apache** en **HTTPS** (certificat **Let's Encrypt**), et, sur le même serveur, les deux applications et leurs interfaces. Les commandes sont à lancer en root (ou avec `sudo`). Dans les exemples, remplacer `omeka.example.org`, `workflow.example.org` et `explo.example.org` par vos noms de domaine.

```mermaid
flowchart TB
    U[Navigateur] -- HTTPS 443 --> AP
    subgraph Serveur["Serveur Debian"]
        AP[Apache<br/>certificats Let's Encrypt]
        AP -- PHP-FPM / mod_php --> OM[Omeka S<br/>/var/www/omeka]
        AP -- proxy + authentification --> UI[Atelier d'articles<br/>127.0.0.1:7272]
        AP -- proxy + authentification --> UX[exploZoteroAnno<br/>127.0.0.1:7273]
        OM --> DB[(MariaDB)]
        UI --> WF[Workflows<br/>Docker ou Node.js]
        UX --> WF
        WF -- HTTPS --> AP
    end
    WF --> ALB[(API Albert)]
    WF --> ZOT[(API Zotero)]
```

### 8.1 Prérequis

- un serveur Debian à jour, avec un accès SSH et un compte administrateur ;
- des **enregistrements DNS** (A et, si besoin, AAAA) de `omeka.example.org`, `workflow.example.org` et `explo.example.org` pointant vers le serveur ;
- les ports **80** et **443** ouverts (Let's Encrypt valide le domaine par le port 80).

### 8.2 Paquets

```bash
apt update && apt full-upgrade -y
apt install -y apache2 mariadb-server unzip imagemagick \
  php php-mysql php-xml php-mbstring php-intl php-gd php-curl php-zip libapache2-mod-php \
  certbot python3-certbot-apache ufw
a2enmod rewrite headers ssl proxy proxy_http
```

Omeka S 4.2 demande PHP 8.1 ou plus : Debian 12 fournit PHP 8.2, Debian 13 PHP 8.4.

### 8.3 Pare-feu

```bash
ufw allow OpenSSH
ufw allow "WWW Full"
ufw enable
```

### 8.4 Base de données

```bash
mariadb-secure-installation
```

Créer ensuite la base et importer le dump comme indiqué dans *Démarrer avec l'instance Omeka S préparée* (étape 1).

### 8.5 Omeka S

```bash
unzip -q install/omk_academic-paper-factory.zip -d /var/www/
mv /var/www/omk_academic-paper-factory /var/www/omeka
nano /var/www/omeka/config/database.ini          # voir l'étape 3 ci-dessus
chown -R root:www-data /var/www/omeka
find /var/www/omeka -type d -exec chmod 750 {} \;
find /var/www/omeka -type f -exec chmod 640 {} \;
chown -R www-data:www-data /var/www/omeka/files /var/www/omeka/logs
chmod 640 /var/www/omeka/config/database.ini
```

Limites PHP adaptées aux dépôts de PDF (fichier `/etc/php/8.x/apache2/conf.d/99-omeka.ini`, en remplaçant `8.x` par la version installée) :

```ini
upload_max_filesize = 64M
post_max_size = 64M
memory_limit = 512M
max_execution_time = 120
```

### 8.6 Hôte virtuel Apache

Fichier `/etc/apache2/sites-available/omeka.conf` :

```apache
<VirtualHost *:80>
    ServerName omeka.example.org
    DocumentRoot /var/www/omeka

    <Directory /var/www/omeka>
        AllowOverride All
        Require all granted
    </Directory>

    ErrorLog ${APACHE_LOG_DIR}/omeka_error.log
    CustomLog ${APACHE_LOG_DIR}/omeka_access.log combined
</VirtualHost>
```

```bash
a2ensite omeka
a2dissite 000-default
apachectl configtest && systemctl reload apache2
```

Le fichier `.htaccess` fourni avec Omeka S gère la réécriture des URL (`AllowOverride All` est nécessaire).

### 8.7 Certificat Let's Encrypt

```bash
certbot --apache -d omeka.example.org --redirect -m admin@example.org --agree-tos --no-eff-email
```

Certbot obtient le certificat, crée l'hôte virtuel HTTPS et redirige HTTP vers HTTPS. Le renouvellement est automatique (minuteur systemd `certbot.timer`) ; le vérifier avec :

```bash
certbot renew --dry-run
```

Ouvrir ensuite `https://omeka.example.org/admin` et suivre l'**étape 5 – Sécurisation** de l'instance préparée (nouveau compte, nouvelle clé, suppression du compte de démarrage). C'est à faire **immédiatement** : tant que le compte de démarrage existe, l'instance est ouverte à quiconque lit cette documentation.

### 8.8 Workflow et interface

Le plus simple est d'utiliser Docker (voir la [documentation Docker pour Debian](https://docs.docker.com/engine/install/debian/)), puis :

```bash
git clone https://github.com/samszo/ecosysteme-agents-recherche.git /opt/ecosysteme-agents-recherche
cd /opt/ecosysteme-agents-recherche
mkdir -p data && cp .env.example data/.env && chmod 600 data/.env
nano data/.env        # OMKS_API_URL=https://omeka.example.org/api et la nouvelle clé d'API
docker compose up -d --build
```

Le fichier `docker-compose.yml` démarre **trois services** à partir de la même image : `workflow` (Atelier d'articles, port 7272), `explo` (exploZoteroAnno, port 7273) et `chaoticum` (chaoticumSeminario, port 7276), qui partagent le dossier `data/` (connexions propres dans `data/.env.explo` et `data/.env.chaoticum`).

Sans Docker : installer Node.js 22 (paquets NodeSource), puis `npm ci` dans `/opt/ecosysteme-agents-recherche` et créer un service systemd par application, par exemple `/etc/systemd/system/workflow-ui.service` :

```ini
[Unit]
Description=Interface du workflow academic-paper-factory
After=network-online.target

[Service]
User=workflow
WorkingDirectory=/opt/ecosysteme-agents-recherche
ExecStart=/opt/ecosysteme-agents-recherche/node_modules/.bin/tsx src/ui/server.ts
Restart=on-failure
Environment=HOST=127.0.0.1 PORT=7272

[Install]
WantedBy=multi-user.target
```

et `/etc/systemd/system/workflow-explo.service`, identique sauf :

```ini
Description=Interface exploZoteroAnno
ExecStart=/opt/ecosysteme-agents-recherche/node_modules/.bin/tsx src/ui/server.ts explo
Environment=HOST=127.0.0.1 EXPLO_PORT=7273
```

et `/etc/systemd/system/workflow-chaoticum.service` (installer d'abord Chromium et ses bibliothèques : `sudo npx playwright install --with-deps chromium`, en tant que l'utilisateur `workflow` pour le navigateur) :

```ini
Description=Interface chaoticumSeminario
ExecStart=/opt/ecosysteme-agents-recherche/node_modules/.bin/tsx src/ui/server.ts chaoticum
Environment=HOST=127.0.0.1 CHAOTICUM_PORT=7276
```

```bash
useradd --system --home /opt/ecosysteme-agents-recherche workflow
chown -R workflow:workflow /opt/ecosysteme-agents-recherche
systemctl daemon-reload && systemctl enable --now workflow-ui workflow-explo
```

### 8.9 Accès à l'interface

Les interfaces manipulent les clés d'API : elles n'écoutent que sur `127.0.0.1` et **ne doivent jamais être exposées sans authentification**. Deux possibilités (pour exploZoteroAnno, remplacer 7272 par 7273 ; pour chaoticumSeminario, par 7276) :

**Tunnel SSH** (le plus simple, rien à exposer) :

```bash
ssh -L 7272:127.0.0.1:7272 -L 7273:127.0.0.1:7273 -L 7276:127.0.0.1:7276 utilisateur@serveur
```

puis ouvrir http://127.0.0.1:7272, http://127.0.0.1:7273 et http://127.0.0.1:7276 sur le poste local.

**Proxy Apache avec authentification**, sur un sous-domaine en HTTPS :

```bash
htpasswd -c /etc/apache2/.htpasswd-workflow chercheur
```

Fichier `/etc/apache2/sites-available/workflow.conf` :

```apache
<VirtualHost *:80>
    ServerName workflow.example.org

    <Location />
        AuthType Basic
        AuthName "Workflow academic-paper-factory"
        AuthUserFile /etc/apache2/.htpasswd-workflow
        Require valid-user
    </Location>

    ProxyPreserveHost On
    # journal en direct (Server-Sent Events) : pas de mise en tampon
    ProxyPass        /api/run/events http://127.0.0.1:7272/api/run/events flushpackets=on timeout=3600
    ProxyPassReverse /api/run/events http://127.0.0.1:7272/api/run/events
    ProxyPass        / http://127.0.0.1:7272/ timeout=600
    ProxyPassReverse / http://127.0.0.1:7272/
</VirtualHost>
```

```bash
a2ensite workflow && systemctl reload apache2
certbot --apache -d workflow.example.org --redirect
```

Pour exploZoteroAnno, créer de la même façon un hôte virtuel `explo.example.org` (même authentification) qui renvoie vers `http://127.0.0.1:7273`, et pour chaoticumSeminario un hôte `chaoticum.example.org` vers `http://127.0.0.1:7276`, puis indiquer les adresses publiques dans `.env` pour les liens entre les applications : `PAPER_URL=https://workflow.example.org`, `EXPLO_URL=https://explo.example.org` et `CHAOTICUM_URL=https://chaoticum.example.org`. Ces adresses servent aussi à la **documentation en ligne** (`/docs/`) : dans l'accueil et le guide utilisateur, les adresses locales des applications (`http://127.0.0.1:7272`, `:7273`, `:7276`) sont remplacées par leurs adresses publiques au moment où la page est servie ; le guide d'installation garde les adresses locales, qui y désignent les serveurs vus de la machine (Apache, Docker). Le lecteur de partition (`/jouer`) est protégé par la même authentification : l'ouvrir sur le poste de présentation avant la séance ; le public n'y accède pas (il contribue par le formulaire Grist).

**Page publique des analyses d'exploZoteroAnno** : `/public/analyses?run=<identifiant>` présente les résultats d'une analyse en lecture seule (aucune écriture, aucune clé exposée ; voir le [guide exploZoteroAnno](explo.md#4-publier-les-resultats-la-page-publique)). Pour la rendre accessible sans le mot de passe Apache, ajouter dans l'hôte virtuel HTTPS d'exploZoteroAnno, **après** le bloc `<Location />`, le même bloc `<LocationMatch "^/public/">` … `Require all granted` que ci-dessous, et renseigner `EXPLO_URL=https://explo.example.org` pour les liens « Page publique ». La même exception rend publique la **documentation** (`/public/docs/`, même contenu que `/docs/`, sans aucun secret : elle est aussi dans le dépôt). Sans ce bloc, la page reste protégée par l'authentification Apache. Elle se désactive par `"public": { "enabled": false }` dans `explo.config.json`.

**Rejeu public et suivi de chaoticumSeminario** : sous `/public/` se trouvent le rejeu en lecture seule ouvert par le QR code de fin de séance (`/public/rejeu?t=<jeton>`, sans aucune écriture) et le **suivi de la présentation** (`/public/suivre`, `/public/connexion`, `/public/auth/…`, `/public/api/suivre/…`). Le suivi n'est pas protégé par Apache mais par la connexion de l'application (Google, GitHub ou compte local) : ses routes d'écriture (annotations) exigent une session valide (cookie signé, `HttpOnly`, `Secure` en HTTPS). Pour rendre ces pages accessibles sans le mot de passe Apache, ajouter dans l'hôte virtuel HTTPS de chaoticumSeminario, **après** le bloc `<Location />` :

```apache
    <LocationMatch "^/public/">
        Require all granted
    </LocationMatch>
```

Le reste de l'application reste protégé. Renseigner aussi `CHAOTICUM_URL=https://chaoticum.example.org` dans `.env` pour que le QR code contienne l'adresse publique (sinon, l'adresse de la page du lecteur est utilisée).

Connexion des personnes qui suivent (page ⚙ Paramètres de chaoticumSeminario, groupe « Suivi de la présentation ») :

- **Google** : dans la console Google Cloud, *API et services › Identifiants › Créer un ID client OAuth* (application Web), URI de redirection autorisé `https://chaoticum.example.org/public/auth/google/callback` ; renseigner `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET`.
- **GitHub** : *Settings › Developer settings › OAuth Apps › New OAuth App*, Authorization callback URL `https://chaoticum.example.org/public/auth/github/callback` ; renseigner `GITHUB_CLIENT_ID` et `GITHUB_CLIENT_SECRET`.
- **GitLab** : *Préférences › Applications › Ajouter une application* (confidentielle, portée `read_user`), URI de redirection `https://chaoticum.example.org/public/auth/gitlab/callback` ; renseigner `GITLAB_CLIENT_ID` et `GITLAB_CLIENT_SECRET`. gitlab.com par défaut ; autre instance (ex. `https://gitlab.huma-num.fr`) : `GITLAB_URL`, et `GITLAB_LABEL` pour le texte du bouton.
- **Fédération académique (eduGAIN / Fédération Éducation-Recherche)** : connexion OpenID Connect par un mandataire de la fédération (proxy SAML → OIDC : eduTEAMS, MyAcademicID, ou celui de RENATER), auprès duquel le service est enregistré avec l'URI de redirection `https://chaoticum.example.org/public/auth/edu/callback`. Renseigner `EDU_ISSUER` (adresse https de l'émetteur, qui publie `/.well-known/openid-configuration`), `EDU_CLIENT_ID`, `EDU_CLIENT_SECRET` et, au besoin, `EDU_LABEL`. Le serveur lit la configuration publiée (adresses, authentification du client dans le corps ou en HTTP Basic), demande `openid email profile` et identifie la personne par `eduperson_principal_name` s'il est transmis, sinon par `sub`. Remarque : eduroam est le réseau Wi-Fi de la même communauté ; il ne fournit pas de connexion pour les sites web.
- **CAS de l'université Paris 8** : actif par défaut (`CAS_URL` vide = `https://cas.univ-paris8.fr/cas`, protocole CAS 2 : `/login`, puis validation du ticket par `/serviceValidate`). L'adresse de service envoyée au CAS est `https://chaoticum.example.org/public/auth/cas/callback` : `CHAOTICUM_URL` doit être l'adresse publique HTTPS. Les comptes CAS sont toujours autorisés (`AUTH_ALLOWED` ne s'applique qu'à Google, GitHub, GitLab et à la fédération académique). Autre établissement : `CAS_URL` et `CAS_LABEL` (texte du bouton) ; `CAS_URL=non` désactive le CAS.
- **Comptes locaux** : créés dans l'onglet Partition (carte « Connexion des personnes qui suivent ») ; enregistrés dans `data/users.json` (mots de passe hachés avec scrypt).
- `AUTH_ALLOWED` (facultatif) limite les comptes Google, GitHub, GitLab et de la fédération : adresses, domaines (`@univ-paris8.fr`), `github:identifiant` ou `gitlab:identifiant`, séparés par des virgules.
- Les sessions sont signées avec `AUTH_SECRET` s'il est défini dans `.env`, sinon avec une clé générée une fois dans `data/auth.secret`. `CHAOTICUM_URL` doit être l'adresse publique HTTPS : elle sert à construire les adresses de retour de Google, GitHub, GitLab et de la fédération.
- Le suivi utilise des flux Server-Sent Events (`/public/api/suivre/events`, `/api/chaoticum/live/events`) : avec `mod_proxy_http`, ils passent sans réglage particulier (le serveur envoie un signal toutes les 25 s pour garder la connexion ouverte).

### 8.10 Sauvegardes et mises à jour

- **Base Omeka S** : sauvegarde quotidienne, par exemple dans `/etc/cron.daily/omeka-backup` :

  ```bash
  #!/bin/sh
  mysqldump --single-transaction omeka | gzip > /var/backups/omeka-$(date +%F).sql.gz
  find /var/backups -name "omeka-*.sql.gz" -mtime +30 -delete
  ```

- **Fichiers** : sauvegarder `/var/www/omeka/files` et le dossier `data/` des applications (`.env`, `.env.explo`, `.env.chaoticum`, `workflow.config.json`, `explo.config.json`, `chaoticum.config.json`, `workflow.history.json`, `aap/`, `resultats/`).
- **Système** : `apt update && apt upgrade` régulièrement (ou le paquet `unattended-upgrades`).
- **Workflow** : `git pull` puis `docker compose up -d --build` (ou `npm ci` puis `systemctl restart workflow-ui workflow-explo`).

## 9. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `Téléchargement de l'appel impossible (403)` | le site de l'appel est protégé contre les robots (Cloudflare) | enregistrer la page depuis un navigateur (PDF ou HTML) et l'importer comme **fichier de l'appel** |
| `vocabulaire(s) manquant(s)` au test des connexions | vocabulaire non installé dans Omeka S | voir *Préparer Omeka S › Vocabulaires* |
| `Échec de l'upload du media` | type de fichier refusé par Omeka S | voir *Types de fichiers autorisés* |
| Omeka S injoignable depuis Docker (`… injoignable : …`) | serveur web de l'hôte arrêté, ou (sous Linux) serveur qui n'écoute que sur 127.0.0.1 | démarrer le serveur ; sous Linux, le faire écouter sur l'interface du pont Docker ; vérifier `extra_hosts` dans `docker-compose.yml` |
| `EADDRINUSE` au lancement de l'interface | port déjà utilisé (par exemple par un conteneur Docker de la même application) | arrêter l'autre instance, ou changer `PORT` (Atelier) ou `EXPLO_PORT` (exploZoteroAnno) |
| Lien vers l'autre application cassé derrière un proxy | adresses publiques inconnues du serveur | renseigner `PAPER_URL` et `EXPLO_URL` dans `.env` |
| exploZoteroAnno : liste des collections vide ou d'une autre bibliothèque | identifiant de groupe erroné, ou clé Zotero sans accès au groupe | vérifier `ZOTERO_GROUP_ID` dans *Grille › Connexions* (valeur propre dans `.env.explo` ou héritée de `.env`) et les droits de la clé |
| exploZoteroAnno : un seul collaborateur « (non attribué) » | bibliothèque personnelle ou PDF annotés hors de Zotero : pas d'auteur | annoter dans une bibliothèque de groupe, avec le lecteur de Zotero |
| exploZoteroAnno : kappa « non calculé » | moins de passages communs que `minPassagesForKappa` | attendre plus d'annotations, ou baisser le seuil ou la similarité dans *Grille › Analyse* |
| exploZoteroAnno : deux documents différents fusionnés | même titre et même année (critère de repli) | décocher *Fusionner les documents en double*, ou corriger le titre ou la date dans Zotero |
| chaoticumSeminario : « Navigateur indisponible » dans le journal | Chromium de Playwright non installé (installation locale) | `npx playwright install chromium` ; sans navigateur, le nombre de diapos est lu dans le SVG et aucune copie d'écran n'est décrite |
| chaoticumSeminario : « Aucune annotation ni note » | collection sans surlignage, ou citations trop courtes | choisir une autre collection, la bibliothèque entière, ou baisser la longueur minimale |
| chaoticumSeminario : contributions « Grist 401/403 » | table des réponses privée | rendre la table publique en lecture, ou renseigner `GRIST_API_KEY` sur la page Paramètres |
| chaoticumSeminario : une URL proposée ne s'affiche pas | le site refuse l'affichage dans un iframe (X-Frame-Options, CSP) ou adresse locale refusée | le lecteur affiche alors un lien à ouvrir dans un nouvel onglet |
| exploZoteroAnno : « pas encore indexée » dans l'onglet RAG | aucune analyse avec le RAG activé, ou nom de collection Zotero modifié depuis | lancer une analyse avec *Grille › RAG Albert › Indexer les documents dans Albert* |
| exploZoteroAnno : `Albert 403` ou `401` à l'indexation | clé Albert sans accès aux collections et documents | demander les droits RAG pour la clé, ou désactiver l'indexation |
| exploZoteroAnno : refus des fichiers `json` par Omeka S | `application/json` absent des types autorisés | l'ajouter dans *Admin › Paramètres › Sécurité* (sinon dépôt en `.txt`) |
| `EACCES: permission denied, open '/data/.env'` (Docker) | `data/` créé par root, image antérieure au point d'entrée | reconstruire l'image (`docker compose up -d --build`) ; ou `sudo chown -R 1000:1000 data` |
| `clé d'API refusée ou droits insuffisants` au test des connexions | secret de la clé erroné, clé supprimée, ou utilisateur sans droit d'écriture (rôle Chercheur) | recréer la clé dans Omeka S (*Utilisateurs › Clés d'API*), recopier identité et secret ; rôle Auteur au minimum |
| `injoignable : UNABLE_TO_VERIFY_LEAF_SIGNATURE` | le serveur HTTPS d'Omeka S n'envoie pas son certificat intermédiaire (les navigateurs le masquent, pas Node.js) | sur ce serveur, déclarer la chaîne complète (certificat + intermédiaire) dans `SSLCertificateFile` ; à défaut, fournir l'intermédiaire au workflow avec `NODE_EXTRA_CA_CERTS` |
| `Omeka S … 404 Not Found` au test des connexions | `OMKS_API_URL` ne pointe pas vers l'API (instance déplacée ou renommée) | corriger l'URL (elle doit se terminer par `/api`) et la clé d'API dans *Paramètres › Connexions* |
| Page blanche ou erreur 500 sur Omeka S | `config/database.ini` incorrect, droits sur `files/` ou `logs/` | vérifier le fichier, les droits, et `/var/log/apache2/omeka_error.log` |
| URL Omeka S en erreur 404 (sauf l'accueil) | réécriture d'URL inactive | `a2enmod rewrite` et `AllowOverride All` |
| Échec de `certbot` | DNS non propagé ou port 80 fermé | vérifier l'enregistrement DNS et `ufw status` |
| Journal de l'interface figé derrière le proxy | mise en tampon des Server-Sent Events | `flushpackets=on` sur `/api/run/events` |
| Refus du CSV par Omeka S (type de contenu) | `text/csv` absent des types autorisés | l'ajouter dans *Admin › Paramètres › Sécurité* |
| Aucune annotation codée pour le kappa | codes absents ou bibliothèque personnelle | ajouter les codes de la grille comme marqueurs, utiliser une bibliothèque de groupe |
