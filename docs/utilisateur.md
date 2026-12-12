# Documentation utilisateur

L'écosystème d'agents propose quatre applications, qui travaillent sur une **collection Zotero** et archivent leurs résultats dans **Omeka S** :

| Application | Adresse | Quand l'utiliser | Section |
|---|---|---|---|
| **Atelier d'articles** | http://127.0.0.1:7272 | pour **répondre à un appel à propositions (AAP)** : analyse des attendus de l'appel, concepts de la collection, accord entre annotateurs, **proposition d'article** avec références, citations et mots-clés | 2 |
| **exploZoteroAnno** | http://127.0.0.1:7273 | pour **animer une annotation collective** : grille de couleurs commune, participation de chacun, convergences et divergences de lecture, thèmes de discussion | 3 |
| **chaoticumSeminario** | http://127.0.0.1:7276 | pour **préparer et jouer une conférence participative** : partition d'écrans (citations, diapos, questions, contributions du public, diagrammes), chronomètre, séances enregistrées et rejouables | 4 |
| **mailbot** | http://127.0.0.1:7278 | pour **entretenir une correspondance argumentée avec des chercheurs** : archivage de l'historique d'un chercheur et des échanges du mailbot (Omeka S, RAG, pièces jointes dans Zotero), réponses contradictoires validées avant envoi, mails planifiés à un groupe | 5 |

### La page Paramètres (connexions)

Dans chaque application, le lien **⚙ Paramètres** de l'en-tête ouvre la page des **connexions** (adresse `/parametres`) : clé de l'API Albert, bibliothèque Zotero (clé, identifiant utilisateur, groupe), instance Omeka S (URL et clé d'API), port de l'interface.

![La page Paramètres : connexions à Albert, Zotero et Omeka S (identifiants masqués)](img/parametres.png)

- Les secrets ne sont jamais réaffichés : laisser le champ vide garde la valeur enregistrée.
- Pendant la saisie de la bibliothèque Zotero, la page indique la bibliothèque correspondante et son nombre de collections, avant même l'enregistrement.
- **Enregistrer et tester les connexions** vérifie Albert, Zotero et Omeka S (vocabulaires et droits de la clé).
- Dans exploZoteroAnno, les connexions sont par défaut **héritées** de celles de l'Atelier (mention « héritée de .env ») ; une valeur modifiée ne vaut que pour exploZoteroAnno (par exemple un autre groupe Zotero).
- De retour sur l'application, la liste des collections est rechargée.

Les deux applications sont indépendantes (chacune son serveur, ses réglages et son traitement en cours) mais complémentaires : un groupe peut annoter une collection avec exploZoteroAnno, puis s'appuyer sur ces annotations dans l'Atelier pour rédiger une proposition. Les documents, annotations et concepts enregistrés dans Omeka S sont partagés : un document déjà extrait par l'une n'est pas réextrait par l'autre. La préparation du corpus dans Zotero (section 1) vaut pour les deux.

Parcours de l'**Atelier d'articles** :

```mermaid
flowchart LR
    subgraph Préparer["1. Préparer (Zotero)"]
        Z1[Collection de documents] --> Z2[Surlignages en couleur,<br/>notes, marqueurs]
    end
    subgraph Paramétrer["2. Paramétrer (interface)"]
        P1[Collection Zotero] --> P2[Lien ou fichier de l'appel]
        P2 --> P3[Plan de la proposition]
    end
    subgraph Lancer["3. Lancer"]
        L1[Enregistrer et lancer] --> L2[Suivre le journal]
    end
    subgraph Exploiter["4. Exploiter"]
        E1[AttenduAPP] --> E2[PropAPP]
        E2 --> E3[Relecture, rapport,<br/>graphe, kappa]
    end
    Préparer --> Paramétrer --> Lancer --> Exploiter
```

### L'onglet Workflow (prompts des agents)

Chaque application a un onglet **Workflow** : un diagramme montre les étapes du traitement dans l'ordre d'exécution (les étapes encadrées « en parallèle » s'exécutent en même temps), les agents qu'elles font intervenir et, en dessous, les agents appelés hors du traitement (onglet RAG d'exploZoteroAnno, indexation des diapos et éditeur d'écran de chaoticumSeminario). Les modèles utilisés sont rappelés en tête.

![L'onglet Workflow de l'Atelier d'articles : étapes, agents et coût estimé d'un traitement](img/paper-workflow.png)

![Le formulaire d'un agent : modèle, coût estimé et instructions modifiables](img/paper-agent.png)

Un clic sur un agent ouvre son formulaire : son rôle, les étapes qui l'appellent, ses outils, son **modèle** (un identifiant de modèle Albert, choisi dans la liste proposée ; vide : modèle par défaut de l'agent), son **coût estimé** (par appel et par traitement : tokens, coût, énergie, carbone, recalculés dès qu'on change de modèle), ses **instructions** (prompt système) et, quand elle est modifiable, la **demande** qui lui est envoyée (gabarit avec des variables `{{…}}` remplacées par les données du traitement ; c'est le cas de l'Animateur de discussion d'exploZoteroAnno). **Enregistrer** vaut pour les appels suivants de l'agent, y compris ceux de l'interface, sans redémarrer ; un agent modifié est marqué « modifié » dans le diagramme. **Rétablir les textes par défaut** remet les textes d'origine. Les textes et modèles modifiés sont enregistrés dans `agents.config.json`, commun aux trois applications.

**Coût estimé.** En tête du diagramme, le coût estimé d'un traitement complet (agents du workflow et traitements sans agent : extraction, vectorisation, nettoyage du graphe…), avec l'énergie et le carbone ; chaque agent affiche son coût par traitement. L'estimation repose sur la consommation moyenne des dernières exécutions (historique `usage.history.jsonl`, complété à chaque traitement, et tableaux de consommation des rapports déjà produits) ; sans exécution connue, sur une consommation par défaut. Le coût suit les hypothèses de la configuration (*Coûts* : prix de référence par modèle, matériel, intensité carbone) ; un modèle absent de la table des coûts est compté au tarif par défaut, ce que le formulaire signale. Les agents hors du workflow (onglet RAG, indexations, éditeur d'écran) ont leur propre coût, non compté dans celui d'un traitement.

## 1. Préparer le corpus dans Zotero

### La collection

Rassembler dans une collection Zotero les documents à mobiliser : articles, chapitres, pages web enregistrées, PDF, DOCX, ODT, EPUB, textes. Chaque **notice** Zotero fournit la référence bibliographique (BibTeX) de la proposition ; ses **pièces jointes** fournissent le texte analysé.

Pour un travail à plusieurs, utiliser une **bibliothèque de groupe** : chaque annotation y garde son auteur et sa date, ce qui permet l'accord inter-juges (Atelier) et le suivi de la participation (exploZoteroAnno). Si plusieurs membres ajoutent le même document, exploZoteroAnno le détecte et fusionne les exemplaires (voir section 3).

### Surligner avec une couleur qui indique votre positionnement

La couleur d'un surlignage indique votre position par rapport au passage. Elle oriente l'extraction des concepts et apparaît dans les citations de la proposition. La table par défaut reprend la palette de Zotero ; elle est modifiable dans **Paramètres › Positionnement par couleur** (Atelier d'articles). exploZoteroAnno a **sa propre grille** (onglet *Grille*), à partager avec le groupe : par défaut les mêmes couleurs, avec des libellés adaptés à la discussion (« Question » plutôt que « Question ouverte », par exemple).

| Couleur | Positionnement | Effet sur l'extraction |
|---|---|---|
| 🟨 jaune | Idée clé | concepts centraux, reliés entre eux |
| 🟩 vert | Accord | idées reprises : relations « soutient », « fonde », « prolonge » |
| 🟥 rouge | Désaccord | thèses contestées : relations « s'oppose à », « critique » |
| 🟦 bleu | Définition | concept défini et ses composantes |
| 🟪 violet | Méthode | méthodes et protocoles |
| 🟣 magenta | Question ouverte | questions à approfondir |
| 🟧 orange | Exemple | exemples, cas, terrains |
| ⬜ gris | Contexte | éléments secondaires |

Les annotations faites dans le lecteur Zotero et celles déjà présentes dans un PDF sont toutes les deux prises en compte.

### Notes et marqueurs

- Une **note** rattachée à une notice est traitée comme une annotation : c'est typiquement une citation (« … » § 15) accompagnée de votre commentaire. Le repère (§ 15, p. 12) est repris dans la citation.
- Un **marqueur** (tag) sur une notice, une pièce jointe, une note ou une annotation devient un **concept** : il apparaît dans le graphe, dans les mots-clés de la proposition et dans Omeka S. Les marqueurs listés dans *Marqueurs exclus des mots-clés* (par défaut `citation`) ne deviennent pas des mots-clés.

### Coder les phrases pour l'accord inter-juges

Pour mesurer l'accord entre plusieurs annotateurs (juges), chaque juge ajoute **comme marqueur** le code de la grille d'annotation (`grille_annotation.md`) sur la phrase annotée :

| Code | Positionnement argumentatif |
|---|---|
| `ACC-S`, `ACC-E`, `ACC-C` | Accord – assentiment, expansion, concession |
| `DES-F`, `DES-A` | Désaccord – factuel/logique, absurde |
| `NEU-S`, `NEU-R` | Neutralité – suspension, relativisation |
| `RHET-H`, `RHET-E` | Rhétorique – ad hominem, épouvantail |
| `DEP-S` | Dépassement – synthèse |
| `AMB` | Ambigu |

Les juges doivent travailler dans une **bibliothèque de groupe** Zotero : c'est ce qui permet de savoir qui a codé quoi. Les codes ne deviennent pas des concepts.

## 2. Atelier d'articles : utiliser l'interface

L'interface s'ouvre sur http://127.0.0.1:7272. Elle comporte cinq onglets : Configuration, Workflow (voir *L'onglet Workflow*), Exécution, Résultats et Appels traités. Dans l'en-tête, **exploZoteroAnno** ouvre la seconde application et **⚙ Paramètres** la page des connexions.

### Configuration

| Section | Contenu |
|---|---|
| Données d'entrée | collection Zotero (liste déroulante), **lien vers l'appel**, **fichier de l'appel** (si le site bloque le téléchargement), texte ou précisions sur l'appel |
| Proposition d'article | **plan en markdown**, auteurs supplémentaires, nombre de mots-clés et de citations, style de citation |
| Modèles de langage | modèles Albert (suggestions chargées depuis l'API) |
| Extraction sémantique | taille des extraits de texte, lots de nettoyage |
| Zotero et marqueurs | marqueurs automatiques, catégorie des concepts issus des marqueurs |
| Positionnement par couleur | table couleur → positionnement → consigne pour le modèle |
| Accord inter-juges | codes de la grille, similarité de phrase, kappa requis |
| Omeka S (avancé) | vocabulaires, classes et propriétés utilisées |

![Atelier d'articles, onglet Configuration : collection Zotero et appel à propositions](img/paper-configuration.png)

**Enregistrer** écrit les modifications dans `.env` et `workflow.config.json` ; **Rétablir la configuration par défaut** revient aux valeurs de `config.ts`.

#### Le plan de la proposition

Le plan est un texte markdown : chaque titre devient une section de la proposition, les lignes `Consigne :` guident le rédacteur et ne figurent pas dans le texte final.

```markdown
# Titre de la proposition
Consigne : titre court et explicite, en lien direct avec l'appel.

## Résumé
Consigne : 250 mots maximum ; problématique, démarche, apports attendus.

## Cadre théorique
Consigne : mobiliser les concepts du graphe et les références de la collection, avec citations.
```

#### Quand le site de l'appel bloque le téléchargement

Certains sites (par exemple ceux protégés par Cloudflare) refusent les accès automatiques. Ouvrir la page dans le navigateur, l'enregistrer en PDF (*Imprimer › Enregistrer au format PDF*) ou en HTML, puis l'importer avec **Fichier de l'appel**. Le lien reste la source de l'appel dans Omeka S.

### Exécution

**Enregistrer et lancer** enregistre les paramètres et démarre le traitement. Le journal s'affiche en direct ; un traitement peut être **arrêté**. On peut fermer la page : le journal reprend à la réouverture.

```mermaid
stateDiagram-v2
    [*] --> Paramétré : Enregistrer
    Paramétré --> EnCours : Enregistrer et lancer
    EnCours --> Terminé : succès
    EnCours --> Échec : erreur d'une étape
    EnCours --> Arrêté : Arrêter
    Terminé --> EnCours : relancer
    Échec --> EnCours : corriger puis relancer
    Arrêté --> EnCours : relancer
```

Le traitement enchaîne les étapes suivantes (durée indicative : quelques minutes par document, selon la taille des textes) :

```mermaid
flowchart TD
    A[Appel à propositions<br/>→ AttenduAPP] --> C
    B[Documents Zotero<br/>texte, annotations, notes] --> C{ }
    C --> D[Graphe de concepts]
    C --> E[Accord inter-juges]
    D --> F[Export des concepts<br/>dans Omeka S]
    E --> F
    F --> G[Proposition d'article<br/>PropAPP]
    G --> H[Relecture épistémologique]
    H --> I[Rapport de traitement]
```

Un document dont l'extraction sémantique est déjà faite (date `curation:access` renseignée dans Omeka S) n'est pas retraité : ses concepts sont relus dans Omeka S. Relancer est donc rapide quand seuls quelques documents ont changé.

### Résultats

L'onglet **Résultats** affiche les documents produits : markdown mis en forme, tableaux CSV, graphe interactif.

![Onglet Résultats : la proposition d'article (PropAPP) et les autres documents produits](img/paper-resultats.png)

| Document | Contenu | Emplacement dans Omeka S |
|---|---|---|
| **PropAPP** | proposition d'article : métadonnées (titre, auteurs, mots-clés), texte selon le plan, annexe des citations, références BibTeX | item de l'appel |
| **AttenduAPP** | analyse des attendus de l'appel : problématique, axes, contraintes formelles, critères, calendrier | item de l'appel |
| Références BibTeX | `PropAPP.bib`, notices de la collection | item de l'appel |
| Relecture épistémologique | critique de PropAPP au regard d'AttenduAPP | item de configuration de l'exécution |
| Graphe de concepts | visualisation interactive sigma.js (les données graphology JSON restent en local) | item de configuration de l'exécution |
| Désaccords entre juges | CSV des phrases codées, désaccords en tête | item de configuration de l'exécution |
| Rapport de traitement | étapes, documents traités, graphe, accord inter-juges, appel et proposition, **tokens consommés, coût estimé (énergie, carbone, argent)** | item de configuration de l'exécution |

#### Le graphe de concepts

La taille d'un concept dépend de son nombre de relations, sa couleur de sa catégorie. **Survoler** un concept met en évidence ses voisins ; **cliquer** ouvre sa fiche (relations, documents sources, lien vers l'item Omeka S). La recherche, la légende (pour masquer une catégorie) et le zoom sont dans le panneau.

![Le graphe de concepts interactif, avec la recherche et le filtre par catégorie](img/paper-graphe.png)

#### Les auteurs de la proposition

Les **annotateurs Zotero** sont auteurs de la proposition (par nombre d'annotations décroissant), suivis des *auteurs supplémentaires* saisis dans les paramètres.

#### Lire l'accord inter-juges

| Kappa | Interprétation (Landis et Koch) |
|---|---|
| ≤ 0 | aucun accord |
| 0,01 – 0,20 | léger |
| 0,21 – 0,40 | passable |
| 0,41 – 0,60 | modéré |
| 0,61 – 0,80 | **substantiel** : seuil de validation du corpus |
| > 0,80 | presque parfait |

Le kappa de Fleiss est calculé pour trois juges ou plus, et le kappa de Cohen s'y ajoute avec deux juges. Le rapport liste les codes les plus souvent confondus et un bilan rédigé par l'agent analyste ; le CSV détaille chaque phrase pour un recalibrage ciblé.

#### La consommation de tokens

Le rapport de traitement indique le nombre de tokens consommés par les modèles : total, entrée, sortie (et raisonnement), détaillé par traitement (attendus de l'appel, extraction, nettoyage du graphe, rédaction, relecture, bilan kappa) et par modèle. Le total est aussi enregistré dans l'item de configuration de l'exécution (`curation:data`) et affiché dans l'onglet *Appels traités*.

#### Le coût du traitement

Le rapport estime aussi le **coût du traitement** : énergie consommée (Wh), émissions de gaz à effet de serre (g CO₂e), coût de l'électricité et **coût équivalent API** (ce qu'aurait coûté le même volume de tokens aux tarifs du marché ; l'API Albert étant mise à disposition par l'État, ce n'est pas un montant facturé), détaillés par modèle, avec des ordres de grandeur (ampoule LED, recharge de smartphone).

Il s'agit d'une **estimation**, pas d'une mesure : l'énergie par token est déduite de la taille du modèle (paramètres actifs), du rendement des processeurs graphiques, de leur taux d'utilisation et du PUE du centre de données. Toutes ces hypothèses, l'intensité carbone de l'électricité et les tarifs de référence sont modifiables dans **Paramètres › Coût du traitement** et rappelées en bas de la section du rapport. La fabrication du matériel, le réseau et les postes de travail ne sont pas comptés.

L'estimation est aussi enregistrée dans l'item de configuration de l'exécution (`curation:data`) et affichée dans l'onglet *Appels traités*.

### Appels traités

L'onglet **Appels traités** liste les appels à propositions déjà analysés, avec l'historique de leurs exécutions (date, collection, statut, durée, tokens, coût estimé, titre de la proposition, lien vers la configuration dans Omeka S). Il réunit l'historique local (`workflow.history.json`) et les configurations enregistrées dans Omeka S : les exécutions faites depuis une autre machine ou avant une réinstallation y figurent aussi.

![Onglet Appels traités : historique des exécutions, Rejouer, Charger dans les paramètres](img/paper-appels.png)

Pour chaque appel :

- **Rejouer** relance l'analyse avec la collection choisie (par défaut, la dernière utilisée), **avec les paramètres et les connexions actuels** : c'est l'usage prévu après une modification de la collection Zotero (nouveaux documents, annotations, notes), un changement de modèle ou de connexion ;
- **Charger dans les paramètres** reprend l'appel et la collection dans l'onglet Configuration, pour les ajuster avant de lancer.
- **Supprimer** retire l'appel et ses exécutions de l'historique local ; la case *Supprimer aussi dans Omeka S* supprime en plus les items de configuration de ses exécutions (rapport, relecture, graphe) et l'item de l'appel (AttenduAPP, PropAPP, document original). Les concepts, annotations et pièces jointes de la collection ne sont pas touchés. Sans cette case, un appel dont les exécutions sont enregistrées dans Omeka S réapparaît dans la liste.

Quand l'appel en cours dans l'onglet Configuration est celui qu'on rejoue (même lien, ou même fichier), **Rejouer** conserve son fichier et ses précisions tels qu'ils sont dans les paramètres : on peut donc corriger le texte de l'appel puis le rejouer. Le fichier local d'un appel prime sur son lien : en changeant de lien, l'interface propose de retirer le fichier importé pour l'appel précédent. Au lancement, le journal indique les paramètres de l'appel effectivement utilisés ; le texte et le document original de l'item Omeka de l'appel sont mis à jour s'ils ont changé.

Seuls les documents nouveaux ou modifiés sont retraités : ceux dont l'extraction est déjà faite sont relus dans Omeka S. Un appel importé depuis un fichier local ne peut être rejoué que si le fichier est toujours présent dans `aap/`.

## 3. exploZoteroAnno : animer une annotation collective

> Un guide dédié, [exploZoteroAnno : guide d'utilisation](explo.md), détaille le **protocole d'annotation par couleurs** (son intérêt, ses limites, les bonnes pratiques) et la **page publique** des résultats.

**exploZoteroAnno** est la seconde application, avec son propre serveur : http://127.0.0.1:7273 (lien dans l'en-tête de l'Atelier d'articles). Elle peut analyser pendant qu'un traitement de l'Atelier est en cours. Elle comporte neuf onglets : Grille, Workflow (prompts des agents, voir *L'onglet Workflow*), Exécution, Analyses, Participation, Collaborations, Thèmes, RAG et Rapport ; ses connexions se règlent sur la page **⚙ Paramètres**. Elle accompagne un groupe qui annote ensemble une collection Zotero : elle fixe une grille de couleurs commune, mesure la participation de chacun, analyse les convergences et divergences de lecture, et propose des thèmes pour une séance de discussion. Tout est enregistré dans Omeka S.

```mermaid
flowchart LR
    G[Définir la grille<br/>de couleurs] --> P[Partager le guide<br/>d'annotation]
    P --> A["Annotation collective<br/>dans Zotero (groupe)"]
    A --> R[Analyser]
    R --> V1[Participation]
    R --> V2[Collaborations]
    R --> V3[Thèmes de discussion]
    V3 --> S[Séance de discussion]
    S --> A
```

### Paramétrer la grille (onglet Grille)

- **Collection** : la collection Zotero annotée, idéalement dans une **bibliothèque de groupe** pour que chaque annotation garde son auteur. La liste suit la bibliothèque enregistrée sur la page Paramètres, et l'application retient la collection choisie pour chaque bibliothèque.
- **Grille de couleurs** : pour chaque couleur de surlignage de Zotero, une signification (idée clé, accord, désaccord, définition, méthode, question, exemple, contexte par défaut) et une consigne « quand l'utiliser ». La grille se modifie librement (couleurs, libellés, ajout ou suppression).
- **Tension entre les couleurs** : quand deux personnes surlignent le même passage avec des couleurs différentes, leurs lectures sont plus ou moins en tension (de 0 à 1). La tension suit le rapport entre les deux couleurs sur le cercle chromatique — identiques, analogues (teintes voisines), en carré (≈ 90°), triadiques (≈ 120°), complémentaires (opposées), ou avec un gris — avec une valeur réglable pour chaque rapport. Elle peut être fixée pour une paire de significations (par défaut, Accord – Désaccord : 1). Un tableau montre la tension obtenue entre toutes les significations de la grille. La tension ordonne les passages divergents, colore les liens du réseau et oriente les thèmes de discussion.
- **Guide d'annotation** : produit à partir de la grille, avec les consignes d'annotation (bibliothèque de groupe, commentaires, notes, marqueurs). Il se copie ou se télécharge pour être envoyé aux collaborateurs, et il est enregistré dans Omeka S à chaque analyse.
- **RAG Albert** : indexation des documents dans Albert à chaque analyse (activée par défaut), dépôt aussi dans les autres collections du document, taille et chevauchement des extraits, nombre d'extraits par question et méthode de recherche par défaut, (voir l'onglet RAG).
- **Analyse** : similarité à partir de laquelle deux surlignages portent sur le même passage, nombre minimum de passages communs pour calculer un kappa, nombre de thèmes de discussion, et **fusion des documents en double** (activée par défaut) : quand plusieurs membres du groupe ont ajouté le même document à la collection (même fichier, même DOI, même URL, ou même titre et même année), il n'est enregistré qu'une fois dans Omeka S et cumule les surlignages, notes et marqueurs de tous ses exemplaires. L'onglet Participation signale ces documents (« N exemplaires fusionnés ») et le rapport les liste.

![exploZoteroAnno, onglet Grille : collection et signification de chaque couleur](img/explo-grille.png)

**Enregistrer** garde les réglages sans lancer de traitement ; **Rétablir la grille par défaut** remet les couleurs d'origine. **Enregistrer et analyser** lance le workflow ; il peut être relancé à tout moment pendant l'annotation : les nouvelles annotations de Zotero sont prises en compte, sans réextraire les documents déjà enregistrés dans Omeka S.

### Suivre le traitement (onglet Exécution)

Le journal s'affiche en direct : documents lus, doublons fusionnés, annotations enregistrées, étapes de l'analyse. **Arrêter** interrompt le traitement ; les documents et annotations déjà enregistrés dans Omeka S y restent. Un seul traitement exploZoteroAnno à la fois, indépendamment de l'Atelier d'articles.

### Recharger une analyse déjà effectuée (onglet Analyses)

Les onglets de résultats affichent par défaut la **dernière analyse**. L'onglet **Analyses** liste toutes les analyses déjà effectuées (date, collection, statut, durée, participation, tokens, coût estimé) : celles de l'archive locale et celles enregistrées dans Omeka S, y compris les analyses lancées depuis une autre machine ou avant une réinstallation.

![Onglet Analyses : les analyses archivées, à charger ou dont reprendre les réglages](img/explo-analyses.png)

- **Charger** affiche les résultats de l'analyse choisie dans les onglets Participation, Collaborations, Thèmes et Rapport. Un bandeau rappelle quelle analyse est affichée ; **Revenir à la dernière analyse** rétablit l'affichage courant. Rien n'est recalculé : les fichiers de l'analyse sont relus (archive locale, sinon médias de son item de configuration dans Omeka S).
- **Reprendre les réglages** recopie la collection, la grille et les paramètres de cette analyse dans l'onglet Grille, pour la relancer à l'identique ou comparer ; rien n'est enregistré avant **Enregistrer**.
- **Supprimer** efface l'analyse après confirmation : son archive locale et, case cochée par défaut, son item de configuration dans Omeka S avec ses médias (rapport, guide, réseau, données). Décocher la case garde l'item dans Omeka S : l'analyse reste alors dans la liste. La suppression est définitive ; les documents et annotations enregistrés dans Omeka S ne sont pas touchés.

Recharger des analyses successives d'une même collection permet de suivre l'évolution de l'annotation (participation, convergences) d'une séance à l'autre. À la fin d'un nouveau traitement, l'affichage revient à la dernière analyse.

### Visualiser la participation (onglet Participation)

- chiffres clés : collaborateurs, surlignages, notes, documents annotés, couleurs hors grille (surlignages dont la couleur n'est proche d'aucune couleur de la grille), doublons fusionnés ;
- une barre par collaborateur, découpée selon la signification des couleurs (et les notes) ;
- la chronologie des annotations par semaine et par collaborateur ;
- le détail par personne (commentaires, mots surlignés, documents, part de l'effort, jours actifs, première et dernière annotation) ;
- la couverture de la collection : qui a annoté quel document, et les documents encore sans annotation ; un document présent en plusieurs exemplaires porte la mention « N exemplaires fusionnés » (le détail des clés Zotero s'affiche au survol).

![Onglet Participation : chiffres clés, annotations par collaborateur et chronologie](img/explo-participation.png)

### Analyser les collaborations (onglet Collaborations)

- **passages en commun** : deux surlignages d'un même document sont rapprochés quand leurs mots se recouvrent suffisamment ;
- **convergence** (même signification) et **divergence** (significations différentes) de lecture sur ces passages ;
- **matrice** des passages en commun et de l'accord pour chaque paire de collaborateurs ;
- **kappa** d'accord sur la signification des couleurs, calculé à partir d'un nombre minimum de passages communs ;
- la **tension** des lectures : moyenne des passages divergents et de chaque paire de collaborateurs ;
- les **passages aux lectures divergentes**, du plus tendu au moins tendu, avec la lecture et le commentaire de chacun ;
- le **réseau** collaborateurs–documents (graphe de forces d3.js) : glisser un nœud le déplace, le survoler montre ses voisins, cliquer affiche ses liens ; l'épaisseur d'un lien suit le nombre d'annotations ou de passages communs, et la couleur des liens entre collaborateurs leur tension (du gris au rouge).

![Onglet Collaborations : passages en commun, matrice et paires de collaborateurs](img/explo-collaborations.png)

### Générer des thèmes de discussion (onglet Thèmes)

Un agent propose des thèmes pour une séance collective à partir des passages divergents et convergents, des commentaires, des notes et des marqueurs : pour chaque thème, une question ouverte, la raison du choix, les passages à relire (avec les personnes concernées) et une piste d'animation. Il veille à impliquer aussi les participants les moins actifs.

![Onglet Thèmes : question à débattre, raisons du choix et passages à relire](img/explo-themes.png)

### Interroger la collection (onglet RAG)

Le **RAG** (génération augmentée par la recherche, [guide Albert](https://guides.ia.numerique.gouv.fr/albert-api/guides/rag)) permet de poser une question à la collection : les passages les plus pertinents sont cherchés dans le texte des documents, puis un modèle de langage répond à partir de ces seuls passages, en les citant.

![Onglet RAG : question, modèle de prompt et réglages de la recherche](img/explo-rag.png)

```mermaid
flowchart LR
    Z[(Collection Zotero<br/>« Lectures »)] -- analyse --> A[(Collection privée Albert<br/>« Lectures »)]
    Q[Question] --> S[Recherche<br/>hybride, sémantique ou lexicale]
    A --> S
    P[Modèle de prompt<br/>Omeka S] --> M[Modèle de langage]
    S -- extraits numérotés --> M
    M --> R[Réponse citée,<br/>coût]
    R -. si demandé .-> O[(Omeka S<br/>Réponse RAG)]
```

**Indexation**, à chaque analyse (*Grille › RAG Albert*) :

- chaque collection Zotero a une **collection privée Albert de même nom**, créée au besoin ;
- le texte de chaque document (référence puis texte extrait) y est déposé **une seule fois**, même si le document est en double dans la collection ;
- un document qui appartient aussi à **d'autres collections Zotero** est déposé dans chacune des collections Albert correspondantes ;
- les documents déjà présents dans une collection Albert ne sont pas redéposés ; les liens sans fichier (pas de texte) ne sont pas indexés ;
- le résultat du dépôt (collections et documents Albert créés) est enregistré dans un fichier JSON, média « Indexation RAG Albert » de l'**item Omeka S du document**.

**Consultation** :

1. choisir la **collection** (l'état de sa collection Albert s'affiche) et un **modèle de prompt** ;
2. saisir la **question**, ajuster si besoin le nombre d'extraits, la méthode de recherche et le modèle de langage ;
3. **Interroger** : la réponse s'affiche, ses citations `[n]` renvoient aux extraits utilisés (document, auteurs, score, item Omeka S), avec le **coût de la consultation** (tokens de la recherche et de la réponse, énergie, carbone, équivalent API) ; le prompt envoyé au modèle est consultable ;
4. **Enregistrer dans Omeka S**, si la réponse mérite d'être gardée : elle devient un item « Réponse RAG » (voir section 4) et rejoint la liste des **réponses enregistrées** de la collection.

**Modèles de prompt** : ils sont enregistrés dans Omeka S, donc partagés par tous les utilisateurs de l'instance. **Créer les modèles par défaut** propose Synthèse, Définitions, Questions de discussion et Citations ; **Nouveau modèle** et **Modifier** ouvrent l'éditeur. Un gabarit utilise les variables `{{question}}`, `{{extraits}}` (extraits numérotés ; ajoutés à la fin s'ils ne sont pas placés) et `{{collection}}`.

**Coût** : l'indexation compte la vectorisation du texte déposé (estimation, environ 4 caractères par token, modèle `bge-m3`) dans le coût de l'analyse ; chaque consultation affiche son propre coût. Albert ne facturant pas ces appels, il s'agit d'estimations faites avec les hypothèses de la configuration (voir *Le coût du traitement*).

### Rapport et enregistrement (onglet Rapport)

Le rapport reprend participation (dont les documents en double fusionnés), collaborations, thèmes et indexation RAG (collections Albert, documents déposés ou déjà présents), ainsi que les tokens consommés et le coût estimé (énergie, carbone, argent). Chaque analyse crée dans Omeka S un item « Configuration explo-zotero-anno » (classe `dcterms:MethodOfInstruction`) avec la grille et les paramètres, son statut, sa consommation et, en médias : guide d'annotation, rapport, thèmes, réseau, données de participation et de collaborations. Les documents et annotations de la collection sont enregistrés comme dans l'Atelier d'articles (`oa:Annotation` avec auteur, couleur, date).

![Onglet Rapport : documents produits et rapport de l'analyse](img/explo-rapport.png)

## 4. chaoticumSeminario : jouer une conférence participative

**chaoticumSeminario** génère la **partition** d'une conférence, puis la joue. Une partition est une suite d'écrans, calculée pour un **nombre d'écrans** et une **durée** donnés, à partir de cinq types d'écran :

| Écran | Contenu | Source |
|---|---|---|
| **Citation** | un passage surligné ou une note, avec sa référence | Zotero : toute la bibliothèque ou une collection, tirage au hasard |
| **Diapo** | une diapo d'une ancienne conférence, affichée dans un iframe | site [ConfErrance](https://samszo.humanum-p8.fr/ConfErrance/docs/) : présentation au hasard, puis diapo au hasard entre 0 et son nombre de diapos |
| **Question** | une question ouverte posée au public | agent Albert, à partir des citations et des copies d'écran des diapos du cycle |
| **Contributions** | le QR code du formulaire Grist et, dans un iframe, les URL proposées par le public | formulaire et table des réponses Grist |
| **Diagramme** | un diagramme qui relie les idées du cycle | agent Albert (Mermaid), à partir des mêmes citations et diapos |

```mermaid
flowchart LR
    subgraph Préparer["1. Générer la partition"]
        C[Citations Zotero] --> Q
        D[Diapos ConfErrance<br/>copies d'écran] --> V[Description<br/>modèle de vision] --> Q[Question et diagramme<br/>modèle analytique]
    end
    subgraph Jouer["2. Jouer la séance"]
        L[Lecteur plein écran<br/>chronomètre, navigation] --> G[Contributions<br/>QR code Grist]
    end
    subgraph Garder["3. Garder"]
        O[(Omeka S<br/>partition, séances)] --> RJ[Rejouer une séance]
    end
    Préparer --> Jouer --> Garder
```

### Indexer les sources (index RAG)

Pour que la génération soit rapide, les sources sont **indexées à l'avance** dans des collections privées Albert (carte **Index RAG** de l'onglet Partition) :

- **Indexer la bibliothèque** : un document par référence Zotero (notice), avec ses mots-clés et ses notes placés en tête et répétés (poids réglables), puis ses passages surlignés et son résumé. Quelques secondes ; à relancer après avoir annoté de nouveaux documents (seules les références modifiées sont redéposées).
- **Indexer les annotations Diigo** : les pages de la collection Omeka S « DIIGO » (par défaut https://samszo.humanum-p8.fr, collection 1 : 20 711 références de veille), **seulement celles qui ont des médias ou des passages surlignés** (items du modèle « Diigo highlight », 13 : texte `bibo:content`, couleur `schema:color`, rattachés à leur page par `dcterms:isPartOf`). Un document Albert par page réunit son titre et son identifiant Omeka, ses mots-clés (`skos:semanticRelation`, répétés en tête comme pour Zotero), ses passages surlignés et le **texte de ses médias** (fichiers PDF, instantanés web…, extraits comme les pièces jointes Zotero) et l'**analyse de ses images** (captures Diigo, figures, schémas : environ 3 200 images, décrites par un modèle de vision — titre, mots-clés, description, texte visible — à partir de leur vignette Omeka S ; par défaut Gemma 4 31B (`google/gemma-4-31B-it`), qui remplace Mistral Small 3.2 retiré le 1er décembre 2026, plus fidèle que le modèle rapide pour transcrire le texte ; chaque image n'est analysée qu'une fois, les analyses sont gardées dans `index/diigo-images.json` ; **quota** : Albert limite le nombre de requêtes quotidiennes de ce modèle (1 000 par jour pour Mistral Small 3.2), il faut donc plusieurs jours pour toutes les images — quand le quota est atteint, l'indexation n'analyse plus d'image, laisse pour la prochaine exécution (le lendemain) les pages dont des images restent à analyser et continue les autres ; une analyse refusée pour limite de débit ou par une erreur temporaire d'Albert (serveur surchargé, « 504 Gateway Time-out », coupure réseau) est réessayée trois fois (après 5, 15 et 45 s), puis sa page est reprise à l'indexation suivante ; si cinq images de suite restent sans réponse, le modèle est considéré comme indisponible pour l'exécution et, comme pour le quota, les pages dont des images restent à analyser attendent l'indexation suivante ; modèle et instructions de l'agent « Descripteur d'images » modifiables dans l'onglet Workflow ; option *Analyser les images des pages*). La lecture des annotations prend environ deux minutes ; les pages sont déposées par lots (*Pages déposées par indexation*, 1 000 par défaut) : relancer jusqu'à ce que l'état indique toutes les pages. Ensuite, seules les pages modifiées sont redéposées. Réglages : carte **Citations (Zotero et Diigo)**.
- **Indexer les diapos** : chaque présentation du site est ouverte une fois, ses diapos sont capturées une à une et décrites par le modèle de vision (titre, mots-clés, description), un document par diapo. C'est le traitement long : il est fait par lots (*Diapos décrites par indexation*, 150 par défaut) et reprend où il s'est arrêté ; le relancer jusqu'à ce que toutes les présentations soient ouvertes.

La carte indique l'état des index. Les indexations sont suivies dans l'onglet Exécution et comptées dans le coût.

**Avec les index** (*Générer à partir des index RAG*, activé par défaut), la génération ne parcourt plus Zotero et n'analyse plus d'image : le modèle formule une requête par séquence à partir du thème de la conférence, le RAG renvoie les citations et les diapos candidates, puis un seul appel par séquence choisit les plus **cohérentes avec la conférence** et entre elles et rédige la question et le diagramme. Sans index (ou index vides), la génération revient au tirage direct, plus lent.

### Régler la partition (onglet Partition)

- **Conférence** : titre, **description** et **lien vers le programme des conférences** (page web ou PDF, dont le texte est lu à la génération). Avec **Choisir les citations et les diapos d'après le thème de la conférence** (activé par défaut), le modèle retient, parmi des citations candidates tirées au hasard, celles qui se rapprochent le plus du titre, de la description et du programme, et fait de même pour les présentations (d'après les textes de leurs diapos) ; le hasard départage les candidats retenus. Les questions sont aussi rattachées au thème.
- **Langue des écrans générés** : français par défaut ; anglais, espagnol, allemand, italien, portugais, arabe, chinois, japonais, russe ou grec. Les questions, leurs intentions, les diagrammes, l'introduction, l'argumentaire et la conclusion sont rédigés dans cette langue, et les nouvelles propositions de l'éditeur d'écran aussi. Les diapos restent dans leur langue d'origine. Une **citation** écrite dans une autre langue est traduite : l'écran montre la traduction en grand et, en dessous, l'original en plus petit (« original (en) » par exemple) ; une citation déjà dans la langue choisie s'affiche seule. Dans l'éditeur d'écran, le champ **Traduction** permet de corriger la traduction ou de la vider pour ne montrer que l'original ; si vous changez le texte de la citation ou en choisissez une autre, la traduction est refaite à l'enregistrement. Pour traduire un écran dans une autre langue, utilisez la barre **Traduire en** en haut de l'éditeur : choisissez la langue (celle de la partition par défaut) puis **Traduire l'écran (Albert)**. Les textes de l'écran (question et intention, titre, idées et liens du diagramme, textes de l'introduction, de l'argumentaire ou de la conclusion, consigne de contributions) sont remplacés par leur traduction ; pour une citation, l'original est gardé et la traduction remplit le champ **Traduction**. Relisez puis **Enregistrer l'écran** : rien n'est enregistré avant. Pour une **diapo**, la même barre relève les textes visibles de la diapo et propose leur traduction : chaque ligne montre le texte d'origine et sa traduction, que vous pouvez corriger ; l'aperçu montre aussitôt la diapo traduite. **Enregistrer la traduction** garde votre choix : le lecteur et le rejeu affichent alors la diapo traduite, et la même diapo traduite dans la même langue reprend ce choix dans les autres partitions. **Version originale** retire la traduction de l'écran. Le fichier de la présentation n'est pas modifié ; les copies d'écran et le PDF restent dans la langue d'origine. Il faut d'abord enregistrer l'écran si vous avez changé de diapo. Les remerciements et les consignes de contribution sont ceux que vous saisissez.
- **Déroulé** : nombre d'écrans, durée totale, **suite des écrans d'un cycle** (par défaut citation → diapo → question → contributions → diagramme, répétée jusqu'au nombre d'écrans) et **poids** de chaque type : la durée totale est répartie selon ces poids. L'aperçu montre les écrans et leur durée. Dans chaque cycle, la question et le diagramme sont tirés de la citation et de la diapo qui les précèdent.
- **Introduction, argumentaire et conclusion** (cochés par défaut) : chaque partition commence par un écran d'**introduction** (titre, accroche, présentation de la démarche, intervenant et institution), comporte un écran d'**argumentaire général** (résumé du propos et ses étapes numérotées, au début après l'introduction ou à la fin avant la conclusion) et se termine par un écran de **conclusion** (ouverture de la discussion, pistes, **remerciements** en grand). Leurs textes sont rédigés par l'agent « Rédacteur du cadre » à partir de toute la partition, une fois les questions et les diagrammes produits ; leurs durées (en secondes) sont prises sur la durée totale.
- **Graine du tirage** : vide, chaque génération tire de nouvelles citations et diapos ; reprendre la graine d'une partition (bouton dans la liste des partitions) redonne le même tirage.
- **Chronomètre** : vert tant que la durée prévue de l'écran est respectée, orange au-delà (par défaut dès qu'elle est dépassée), rouge quand elle est très dépassée (par défaut au-delà de 125 %).
- **Citations** : **sources** — bibliothèque Zotero et/ou annotations Diigo (avec les index RAG, les candidats des deux sources sont cherchés et proposés ensemble ; une citation Diigo renvoie à la page annotée) ; pour Zotero, une collection, avec toutes ses sous-collections, ou toute la bibliothèque (celle de la page Paramètres), notes comprises ou non, longueur minimale et maximale. Si la collection ne contient aucune citation assez longue (par exemple une collection de publications sans passage surligné), les citations sont tirées de toute la bibliothèque et le journal le signale.
- **Diapos** : adresse du site, dossier local des présentations (à défaut, le dépôt GitHub), présentations écartées.
- **Contributions** : lien du formulaire Grist (son QR code s'affiche), lien de la table des réponses (CSV), colonnes de l'URL, du nom et de la date, fréquence de lecture et **validation par l'animateur** (recommandée en public : une URL n'est affichée qu'après un clic). **Lire la table des réponses** vérifie la connexion.
- **Transcription de la parole (lecteur)** : moteur par défaut (Albert ou navigateur), modèle de reconnaissance vocale d'Albert (`whisper-large-v3`), langue, durée des tranches d'audio, niveau sonore minimal d'une tranche, sous-titres affichés ou non par défaut (voir *Jouer la partition*).
- **Modèles** : le modèle de chaque agent (curateur, compositeur de séquences, correcteur d'écran, descripteurs de diapositives et d'images) se choisit dans l'onglet **Workflow** (voir *L'onglet Workflow*).

![chaoticumSeminario, onglet Partition : conférence, tirage et déroulé](img/chaoticum-partition.png)

Les **questions** sont courtes (une phrase de 15 mots au plus), pour être lues d'un coup d'œil sur un grand écran.

**Enregistrer et générer** lance le workflow (onglet Exécution) : lecture du programme, choix des citations, rendu des présentations et copie d'écran des diapos tirées, description des copies d'écran, puis question et diagramme de chaque cycle. La partition, son rapport et les copies d'écran sont enregistrés localement et dans Omeka S, avec le coût de la génération (tokens, énergie, carbone, argent).

### Modifier les écrans de la partition

Une fois la partition créée, chaque écran peut être modifié à la main avec des outils adaptés à son type, de deux endroits : le **déroulé** de la partition (**Partitions et séances › Séances › Modifier**) et le **lecteur** lui-même (bouton ✎ ou touche E, sur l'écran affiché ; la séance en cours continue).

![Partitions et séances : liste des partitions et déroulé modifiable écran par écran](img/chaoticum-seances.png)

| Écran | Outils |
|---|---|
| Tous | type de l'écran, durée (les débuts suivants et la durée totale sont recalculés) ; **structure** : avancer ou reculer l'écran, le dupliquer, insérer un écran d'un type choisi après lui, le supprimer |
| Citation | texte, commentaire, auteurs, année, titre, page ; **chercher une autre citation** dans les index, en choisissant la **source** — toutes, Zotero, Diigo (passages surlignés) ou images Diigo (images analysées : leur texte visible et leur description tiennent lieu de citation ; les résultats sont des fiches montrant l'image et ses données d'indexation — titre, mots-clés, description, texte visible, page annotée avec son lien, numéro du média Omeka S, date de l'analyse — et **Reprendre cette image**) — et la reprendre d'un clic. Une citation Diigo garde le **lien vers sa page web** et l'**image** de la page (ou l'image analysée), montrés dans l'éditeur (avec « retirer le lien », « retirer l'image ») et affichés à l'écran : l'image à côté de la citation (clic pour l'agrandir), le lien « page web ↗ » dans la référence (citations Diigo seulement : le lien Zotero d'une référence n'est pas projeté). Les citations Diigo retenues à la génération ont aussi l'image de leur page. |
| Diapo | présentation (liste du site), numéro de diapo avec ◀ ▶ et **aperçu en direct** ; **chercher une diapo** dans l'index : fiches avec la copie d'écran et les données d'indexation (présentation et numéro, titre, mots-clés, description, lien vers la diapo, date d'indexation, document Albert) et **Reprendre cette diapo** ; une diapo de l'index reprend sa description et sa copie d'écran |
| Question | texte avec compteur de mots (alerte au-delà de 15), intention ; **proposer une autre question** (Albert, à partir des citations et diapos du cycle, avec une orientation facultative) |
| Diagramme | titre ; **éditeur visuel** (idées, liens et leurs relations, sens du diagramme) ou **code Mermaid**, **aperçu en direct**, réparation automatique d'un code invalide ; **proposer un autre diagramme** (Albert) |
| Contributions | **consigne** affichée au public avec le QR code |
| Introduction, Argumentaire, Conclusion | titre, sous-titre, texte, points (un par ligne : les étapes de l'argumentaire sont numérotées à l'écran), intervenant (introduction), remerciements (conclusion) ; **proposer un autre texte** (Albert, à partir de toute la partition, avec une orientation facultative) |

**Corriger les index.** Dans les résultats de recherche des diapos et des images Diigo, **Corriger l'index** ouvre un formulaire avec les données d'indexation (titre, mots-clés séparés par « ; », description et, pour une image, texte visible). **Nouvelle analyse (modèle de vision)** propose une autre description, à relire (le modèle est celui de l'agent « Descripteur de diapositives » ou « Descripteur d'images » choisi dans l'onglet Workflow) ; **Enregistrer et mettre à jour le RAG** enregistre la correction dans l'index local et remplace le document dans la collection Albert : pour une diapo, son document ; pour une image Diigo, le document de sa page (passages surlignés, textes des médias et analyses de ses images). La fiche indique ensuite « corrigée » et le nouveau document Albert. Une correction n'est pas écrasée par les indexations suivantes (diapo déjà indexée, image déjà analysée).

Une nouvelle proposition d'Albert n'est enregistrée qu'après **Enregistrer l'écran** ; son coût s'affiche. La partition modifiée est enregistrée localement et remplace la précédente dans Omeka S (avec les nouvelles copies d'écran).

**Coût des traitements IA de l'éditeur.** Chaque appel à Albert lancé depuis l'éditeur pour un écran — nouvelle question, nouveau diagramme, nouvelle analyse d'une diapo ou d'une image par le modèle de vision — est compté **dès qu'il a lieu**, que la proposition soit retenue ou non (raccourcissement de la question compris). Son coût (tokens, énergie, équivalent API) s'ajoute à la colonne **Coût IA** de l'écran dans le déroulé, dont la ligne **Total** distingue le coût de la génération, celui de l'éditeur et leur somme. Dans la liste des partitions, les colonnes **Coût génération**, **Coût éditeur IA** et **Coût total** les reprennent ; la colonne **Tokens** donne le total. Le coût de l'éditeur est aussi enregistré dans Omeka S (item de la partition, `curation:data`, clé `edition`).

**Partitions antérieures.** Une partition générée sans introduction, argumentaire ou conclusion affiche, au-dessus de son déroulé, le bouton **Ajouter introduction, argumentaire, conclusion (Albert)** : les écrans manquants sont insérés à leur place et rédigés ; la durée totale est conservée (les autres écrans sont réduits en proportion) et le coût est ajouté à celui de l'éditeur.

### Réglages de la partition et recalcul du déroulé

Au-dessus du déroulé d'une partition ouverte (**Partitions et séances › Séances**), **Réglages de la partition** permet de modifier :

- la **durée totale** (minutes) : une nouvelle durée **recalcule le déroulé** (durées et débuts de tous les écrans), après confirmation ;
- le **lien du formulaire Grist** affiché en QR code sur les écrans de contributions, et la **table des réponses** lue pendant la séance (à changer avec le formulaire s'il écrit ailleurs).

**Recalculer le déroulé** redistribue la durée totale sans la changer, selon le mode choisi : **proportionnel aux durées actuelles** (chaque écran garde sa part, durées modifiées à la main comprises) ou **selon les poids des types d'écran** (poids de l'onglet Partition, comme à la génération ; les écrans d'introduction, d'argumentaire et de conclusion reprennent leur durée réglée). Chaque écran garde au moins 5 s ; l'arrondi est reporté sur le dernier. **Enregistrer les réglages** enregistre la partition localement et dans Omeka S ; les séances suivantes utilisent ces réglages.

### Jouer la partition (lecteur)

Dans l'onglet **Partitions et séances**, **Jouer** ouvre le lecteur dans un nouvel onglet (à passer en plein écran sur l'écran de projection).

![Ouverture du lecteur : Démarrer la séance ou Parcourir sans enregistrer](img/chaoticum-lecteur-accueil.png)

![Le lecteur : barre de navigation et d'outils, chronomètre, QR code de participation, frise des écrans](img/chaoticum-lecteur.png)

- **Démarrer la séance** lance l'enregistrement ; **Parcourir sans enregistrer** permet de répéter. Le lien **← Partitions** ramène à la liste des partitions.
- **QR code de suivi** : il reste affiché dans un coin de chaque écran — il ouvre l'adresse publique de suivi de la séance (`/public/suivre?run=…`, connexion requise) — avec en dessous ce lien cliquable et le lien « Proposer une adresse web » vers le formulaire de contribution (clic ou touche Q pour le réduire) ; sur les écrans « Contributions », c'est le QR code du formulaire qui est affiché en grand. Sous chaque QR code de l'application, le lien correspondant est cliquable.
- **Chronomètre** : temps passé sur l'écran / durée prévue, en vert, orange puis rouge ; à côté, le temps de la séance et l'avance ou le retard sur la partition.
- **Navigation** : écran précédent ou suivant (← →), début et fin, aller à un écran (numéro, touche G), **revenir** à l'écran affiché avant le dernier saut (↩, touche R), plein écran (F) ; la barre colorée du bas montre tous les écrans (clic pour y aller).
- **Transcription de la parole** : le bouton 🎙 (touche T) transcrit ce que dit le présentateur ; le navigateur demande l'accès au micro. Le texte s'affiche en **sous-titres** sur l'écran projeté (bouton CC ou touche S pour les afficher ou les masquer) et, avec 📝, dans un panneau qui le liste avec l'heure et l'écran (clic pour y revenir), à copier ou télécharger. Deux moteurs, au choix dans ce panneau : **Albert** (par défaut) — l'audio est envoyé au serveur par tranches (15 s par défaut) et transcrit par le modèle de reconnaissance vocale d'Albert, le texte arrive donc avec ce décalage ; les tranches silencieuses ne sont pas envoyées — ou **Navigateur** — texte immédiat (Chrome, Edge, Safari), mais l'audio est envoyé au service de reconnaissance du navigateur (Google, Apple). Pendant la séance, le texte est enregistré avec elle : dans la séance (JSON) et, dans Omeka S, en média `transcription_<séance>.md` ; à **Terminer et enregistrer**, la dernière tranche est transcrite avant l'enregistrement. Avant le début de la séance (répétition), le texte s'affiche sans être enregistré. Au **rejeu**, y compris par le lien public, les sous-titres reviennent au moment où ils ont été prononcés et le panneau 📝 donne le texte complet.
- **Contributions** : le public flashe le QR code et propose une adresse web dans le formulaire Grist ; les réponses sont lues toutes les quelques secondes. Chaque contribution est rattachée à l'écran affiché quand elle arrive. Sur un écran « Contributions », l'animateur choisit l'URL à afficher (**Afficher**) ; un site qui refuse l'affichage intégré est remplacé par un lien. Il peut aussi **modifier** l'adresse (pour un lien de redirection Google, l'adresse de destination est proposée) ou **supprimer** la contribution : dans la table Grist si une clé Grist avec droit d'écriture est renseignée (`GRIST_API_KEY`, page Paramètres), sinon pour la séance seulement ; les modifications sont enregistrées avec la séance et reproduites au rejeu.
- **Diagrammes** : zoom à la molette ou avec les boutons + et −, déplacement en faisant glisser, ⟲ pour ajuster le diagramme à l'écran.
- **Terminer et enregistrer** enregistre la séance dans Omeka S : écrans parcourus (heure, temps passé, durée prévue, couleur du chronomètre) et contributions (reçues, affichées). Une séance interrompue (onglet fermé) est proposée à la reprise à la prochaine ouverture du lecteur.

### Suivre la présentation sur un autre appareil et l'annoter

Le bouton **👥** du lecteur affiche le QR code et le lien de suivi (`/public/suivre?run=…`) ; le nombre à côté du bouton est celui des personnes connectées. Le suivi demande une **connexion** : compte de l'**université Paris 8** (CAS, bouton « Se connecter avec Université Paris 8 », actif par défaut), **fédération académique** (eduGAIN, compte de son établissement d'enseignement supérieur ou de recherche), Google, GitHub, GitLab (identifiants à saisir sur la page ⚙ Paramètres, groupe « Suivi de la présentation », éventuellement limités à des adresses ou domaines) ou un **compte local** créé dans l'onglet Partition (carte « Connexion des personnes qui suivent »).

- **Suivi** : l'écran affiché suit celui du présentateur, avec le chronomètre de la séance, les sous-titres et la transcription en direct (📝). On peut parcourir librement les écrans (flèches, barre du bas) : la page indique alors l'écran où se trouve le présentateur (« décroché · présentateur à l'écran 5 »), un point rouge le repère dans la barre des écrans, et un message signale chacun de ses changements d'écran ; **● Direct · écran 5** (touche L) y revient.
- **Annoter les écrans** : ✏️ (touche D) ouvre la palette : d'abord l'**outil** — ✎ trait libre, ╱ ligne, ➝ flèche, ◯ cercle, ▭ rectangle, ⬡ hexagone (glisser d'un coin à l'autre, ou du début à la fin pour une ligne ou une flèche), 💬 **bulle de texte** (cliquer sur l'élément à désigner, glisser jusqu'à la place de la bulle — un simple clic la place en haut à droite —, écrire le texte, 300 caractères au plus ; Entrée pour valider, Maj+Entrée pour aller à la ligne, Échap pour annuler ; la bulle a une flèche qui pointe sur l'élément) —, puis la **couleur** de la **grille d'annotation** (par défaut celle d'exploZoteroAnno : idée clé, accord, désaccord, définition, méthode, question, exemple, contexte), qui donne sa signification au trait, à la forme ou à la bulle. ↶ retire sa dernière annotation de l'écran, « Effacer les miens » toutes les siennes ; Échap ferme la palette. 👁 (touche A) affiche ou masque les annotations.
- **Surligner la transcription** : dans le panneau 📝, sélectionner un passage d'une ligne, puis choisir sa couleur dans la grille ; survoler un surlignage montre qui l'a posé et sa signification, cliquer sur un des siens le retire.
- Les annotations s'ouvrent quand la séance est en direct et se ferment à **Terminer et enregistrer**. Chacun voit celles des autres en direct et ne peut retirer que les siennes.

**Personnes connectées.** Le bouton **👥** du lecteur (avec le nombre de personnes connectées) ouvre un panneau : le lien et le QR code de suivi, puis la liste des personnes connectées — nom, mode de connexion (CAS, fédération académique, Google, GitHub, GitLab, compte local), heure de connexion, **écran consulté** (et s'il s'agit de l'écran projeté), si elles suivent le direct ou en sont décrochées, et leurs **annotations** (nombre de traits et de surlignages, détail avec la signification, l'heure et l'écran). La liste se met à jour en direct ; seul le présentateur la voit.

**Annotations d'un écran.** Le bouton **🗂** (touche N, avec le nombre d'annotations de l'écran affiché) ouvre la liste des annotations de l'écran : signification et couleur, trait ou passage surligné (avec le texte), **qui** l'a faite et **à quelle heure** (heure et temps écoulé depuis le début de la séance) ; la liste suit l'écran affiché et se met à jour en direct. Disponible pour le présentateur, les personnes qui suivent et au rejeu (annotations anonymes dans le rejeu public) ; « Retirer » pour ses propres annotations (le présentateur peut retirer toutes celles du public).

Côté présentateur, les annotations du public sont **masquées par défaut sur l'écran projeté** (👁 ou A pour les afficher) ; le présentateur peut aussi annoter (✏️, D) et retirer toute annotation (« Tout effacer » dans la palette, clic sur un surlignage). La grille se modifie dans l'onglet Partition (carte « Grille d'annotation », bouton « Reprendre la grille d'exploZoteroAnno »).

Les annotations sont enregistrées **avec la séance** (fichier JSON local et dans Omeka S) ; au **rejeu**, les traits réapparaissent au moment où ils ont été tracés et les surlignages dans le panneau 📝. Dans le **rejeu public**, les annotations sont anonymes (ni nom ni compte).

### Partager le rejeu (QR code de fin de séance)

À la fin de la séance (**Terminer et enregistrer**), le lecteur affiche le **QR code d'un lien public** qui ouvre directement le rejeu de cette séance : le public peut le flasher pour revoir la conférence. Ce lien est en **lecture seule** : on peut parcourir et rejouer la séance, mais plus participer (pas de QR code du formulaire) ni modifier ou supprimer les contributions, et il ne donne accès à rien d'autre de l'application. Pour une séance déjà enregistrée, le bouton **Lien public** de la liste des séances affiche le même QR code, de même que le bouton **🔗 Lien public** du lecteur en mode rejeu. Ne partagez pas l'adresse `/jouer?run=…&replay=…` : c'est celle du présentateur, protégée par le mot de passe du serveur.

Le lien contient un jeton aléatoire propre à la séance. Pour qu'il soit accessible sans mot de passe, le chemin `/public/` doit être exempté de l'authentification du serveur (voir la documentation d'installation, section 8.9), et l'adresse publique de l'application renseignée (`CHAOTICUM_URL`).

### Supprimer une partition

Dans **Partitions et séances**, **Supprimer** propose de retirer la partition de l'**archive locale seulement**, ou **localement et dans Omeka S** : l'item de la partition (avec sa partition JSON, son rapport et ses copies d'écran) et les items des séances enregistrées sont alors supprimés. La suppression est définitive ; les liens publics de rejeu de ses séances ne fonctionnent plus.

### Rejouer une séance

**Enregistrement de la séance pour le rejeu.** Dès le début de la séance, le lecteur enregistre la **voix du présentateur** (pastille rouge « ● REC » dans l'en-tête ; le navigateur demande l'accès au micro), démarre la **transcription** et note la **navigation à l'intérieur des diapos** : vues successives (flèches), éléments révélés au clic, pages web ouvertes et fermées, sons. L'audio est envoyé au serveur toutes les 10 secondes (une coupure ne fait perdre que les dernières secondes) et archivé avec la séance, dans Omeka S aussi ; environ 11 Mo pour 30 minutes. Au **rejeu**, la voix est synchronisée avec les écrans (vitesse ×1 par défaut ; au-delà de ×2, le rejeu continue sans le son) et chaque diapo refait les mêmes gestes au même moment. Le **PDF de la séance** montre, sous chaque diapo, une copie d'écran après chaque geste (vue, élément révélé ou masqué, page web ouverte ou fermée), avec son heure ; ces copies sont préparées par le serveur juste après l'enregistrement de la séance. Ces réglages sont dans la section « Enregistrement de la séance » de la configuration.

**Séances** (dans la liste des partitions) affiche les séances jouées, leur rapport et la partition ; **Rejouer** ouvre le lecteur en mode rejeu : les écrans défilent selon les temps enregistrés, à la vitesse choisie (×1 à ×30), et les contributions apparaissent au moment où elles ont été reçues et affichées. Un écran resté affiché très longtemps pendant la séance (pause, séance reprise plus tard) est rejoué au plus 10 minutes (réglage « Durée maximale d'un écran au rejeu » de la configuration). Lecture et pause : bouton ⏯ ou barre d'espace. Si la séance a été enregistrée avec la navigation dans les diapos, le rejeu reproduit au moment voulu les changements de vue, les éléments révélés d'un clic (`showCache`), les éléments encadrés de vert (`encadre(this)`, retirés par `decadre(this)`), les défilements de la diapo, les pages web ouvertes depuis la diapo (`showWebPage`) et leur fermeture, et les sons lancés. Le défilement à l'intérieur d'une page web ouverte depuis la diapo n'est pas enregistré : ces pages viennent d'autres sites, que le navigateur ne laisse pas observer.

**Supprimer des séances.** Dans la liste des séances, **Supprimer** retire une séance ; **Supprimer toutes les séances…**, au-dessus de la liste, retire toutes celles de la partition (la partition est gardée). On choisit de supprimer **de l'archive locale seulement** (fichier de la séance et voix enregistrée) ou **localement et dans Omeka S** (item de la séance avec ses médias : JSON, voix, transcription). La suppression est définitive ; le lien public de rejeu de la séance cesse de fonctionner.

![Partitions et séances : Jouer, Séances (rejeu) et Supprimer](img/chaoticum-partitions.png)

**Exporter en PDF.** Dans la liste des séances d'une partition, **PDF** télécharge le compte rendu de la séance : une page de couverture (intervenant, date, durée prévue et réelle, contributions, annotations, déroulé écran par écran avec le temps réellement passé et l'état du chronomètre, coût), puis chaque écran avec son contenu (citation, copie d'écran de la diapo, question, diagramme, textes d'introduction, d'argumentaire et de conclusion), les contributions reçues, les annotations du public et la transcription. **PDF de la partition**, au-dessus du déroulé, exporte la partition seule (sans séance). Le lecteur propose aussi **Télécharger le PDF** juste après l'enregistrement d'une séance. Les diagrammes sont dessinés par Mermaid, chargé depuis Internet : hors connexion, leur code est imprimé à la place.

## 5. mailbot : correspondance argumentée avec des chercheurs

**mailbot** (http://127.0.0.1:7278) entretient une correspondance scientifique à partir de plusieurs boîtes mail :

- une **boîte historique par profil** : chaque profil est un chercheur dont les échanges avec une liste de **destinataires** (les mails qu'il leur a envoyés et leurs réponses) sont archivés ; le reste de sa boîte n'est pas lu, et rien n'y est modifié ;
- la **boîte du mailbot**, une adresse propre au bot et commune à tous les profils : c'est depuis elle qu'il écrit aux chercheurs et qu'il reçoit leurs réponses.

Chaque profil a ses propres collections Zotero et Albert : les historiques des chercheurs ne sont pas mélangés. Une réponse du mailbot s'appuie sur l'historique du chercheur concerné par l'échange ; un mail au groupe, sur l'ensemble des historiques.

1. **Synchronisation** : les messages suivis des deux boîtes sont archivés dans **Omeka S** (un item par message, pièces jointes en médias ; l'expéditeur et chaque destinataire ont leur propre item *Personne*, identifié par son adresse mail et relié au message), indexés dans le **RAG d'Albert** (texte des messages et des pièces jointes) ; les **pièces jointes** — et elles seules, pas le mail — sont aussi déposées dans une **collection Zotero**.
2. **Réponses contradictoires** : chaque nouveau mail reçu par le mailbot d'une **adresse autorisée** et resté sans réponse reçoit un **brouillon** rédigé par l'agent *Contradicteur* : il reconnaît ce qui est solide puis développe deux à quatre objections, appuyées sur les archives et les références de la collection, et termine par des questions. **Rien n'est envoyé sans votre validation.**
3. **Mails au groupe** : à la fréquence choisie, l'agent *Rédacteur de courriels* écrit de lui-même à un **groupe de chercheurs** (un seul mail adressé à tout le groupe), à partir des échanges du mailbot et des historiques des chercheurs ; ces mails partent directement, ou passent eux aussi par la validation si vous le demandez.

Chaque mail rédigé par un agent se termine par une **signature** qui le signale à ses destinataires (modifiable dans Réglages).

### Mise en route

1. **⚙ Paramètres** :
   - **Boîte historique « profil »** (un bloc par profil, après son enregistrement dans Réglages) : serveur IMAP, identifiant et mot de passe. Avec Gmail, un **mot de passe d'application** est obligatoire (compte Google › Sécurité › Validation en deux étapes › Mots de passe des applications).
   - **Boîte du mailbot** : serveur IMAP (ex. `mail.infomaniak.com`, port 993) et serveur SMTP (port **465**, ou 587 ; ne pas reprendre le port IMAP 993) ; l'identifiant et le mot de passe saisis pour l'un servent à l'autre s'ils sont laissés vides.
   - « Enregistrer et tester les connexions » lit chaque boîte sans rien modifier et vérifie le SMTP sans rien envoyer. La clé Zotero doit avoir le **droit d'écriture** pour déposer les pièces jointes.
2. **Réglages** :
   - **Profils** : un profil (`principal`) existe déjà ; « + Ajouter un profil » en crée un autre (identifiant court en minuscules, ex. `dupont`, non modifiable ensuite). Pour chacun : l'adresse du chercheur, son nom, une courte présentation pour les agents (ou son identifiant **ORCID** puis « Résumer depuis ORCID » : un agent la rédige à partir de sa fiche publique — biographie, parcours, travaux récents —, à relire avant d'enregistrer), ses **destinataires** (une adresse par ligne), la **plage de l'historique** (début et fin, date et heure, bornes incluses ; sans fin, les nouveaux échanges continuent d'être archivés) et, si besoin, une collection Zotero existante. Un nouveau profil porte la mention « nouveau : non enregistré » jusqu'à l'enregistrement : la barre en bas de l'écran (« Enregistrer les réglages ») signale les modifications en attente et affiche les erreurs de saisie ; le sommaire en tête de la section mène à chaque profil. Après l'enregistrement, renseigner sa connexion sur la page ⚙ Paramètres ;
   - **Boîte du mailbot** : les **adresses autorisées** (seuls leurs mails reçoivent un brouillon de réponse) et le **groupe** des mails planifiés (membres visibles de tous, ou en copie cachée) ;
   - les collections (par défaut « Mailbot – nom du chercheur » pour chaque profil, « Mailbot – échanges du mailbot » pour la boîte du mailbot, créées au besoin) et l'adresse de l'**administrateur** prévenu à chaque nouveau brouillon.
3. **Synchroniser** (bouton en haut à droite) : la première synchronisation archive l'historique par lots (200 messages par boîte et par exécution par défaut ; relancer jusqu'à ce qu'il n'y ait plus de nouveaux messages). Le journal s'affiche dans l'onglet **Exécution**.

### Valider les brouillons (onglet Brouillons)

Chaque brouillon montre le message reçu, les destinataires, le sujet et le corps proposés (modifiables), puis, dépliables : les **objections** (affirmation visée, objection, numéros des extraits utilisés), les **extraits des archives** retrouvés par le RAG, les **références Zotero** et le **fil** transmis à l'agent. Vérifiez que chaque objection s'appuie bien sur ses sources, puis :

- **Envoyer** : le mail part depuis la boîte du mailbot (réponse rattachée au fil d'origine) et une copie est déposée dans ses envoyés ; il sera archivé à la synchronisation suivante. Une réponse ne peut partir qu'à une adresse autorisée, un mail au groupe qu'aux membres du groupe ;
- **Enregistrer** : garde vos modifications sans envoyer ;
- **Nouvelle proposition** : l'agent réécrit le brouillon, avec une précision de votre part (angle, objection à développer, ton) ;
- **Rejeter** : le brouillon est écarté (motif facultatif).

Le lien de la notification envoyée à l'administrateur ouvre directement cet onglet.

### Planifier (onglet Planification)

Deux échéances, en expressions **cron** (minute heure jour-du-mois mois jour-de-la-semaine, heure du serveur) : la **synchronisation automatique** (ex. `0 * * * *`, toutes les heures) et les **mails au groupe** (ex. `0 9 * * 1`, le lundi à 9 h ; chaque mail planifié commence par une synchronisation). Les boutons « Modèles » proposent des fréquences courantes ; la prochaine échéance est affichée sous chaque champ. Le **serveur de mailbot doit rester démarré** pour que la planification fonctionne (service `mailbot` avec Docker). Activer les mails planifiés sans validation demande une confirmation.

### Archives et exécutions

L'onglet **Archives** résume les messages archivés (par profil et par boîte : historiques ou boîte du mailbot, pièces jointes, état de l'archivage dans Omeka S, Zotero et le RAG) et affiche chaque message, avec le lien vers son item Omeka S et le téléchargement de ses pièces jointes. L'onglet **Exécutions** liste les synchronisations et mails planifiés passés, avec leur rapport (messages archivés, brouillons, consommation de tokens et coût). Les instructions et demandes des agents se modifient dans l'onglet **Workflow**.

## 6. Ce qui est enregistré dans Omeka S

```mermaid
flowchart TD
    COL[Collection Zotero<br/>bibo:Collection] --- CFG[Configuration d'exécution<br/>dcterms:MethodOfInstruction]
    AAP[Appel à propositions<br/>bibo:CallForPapers] -- dcterms:relation --> COL
    DOC[Document Zotero<br/>bibo:AcademicArticle, bibo:BookSection…] -- dcterms:isPartOf --> COL
    ANN[Annotation<br/>oa:Annotation] -- oa:hasTarget --> DOC
    DOC -- dcterms:subject --> CON[Concept<br/>skos:Concept]
    ANN -- curation:tag --> CON
    CON -- dcterms:relation --> CON
    AAP -. médias .-> M1[AttenduAPP, PropAPP, BibTeX]
    CFG -. médias .-> M2[Atelier : relecture, graphe,<br/>rapport, CSV]
    CFG -. médias .-> M3[exploZoteroAnno : guide, rapport,<br/>thèmes, réseau, JSON]
    DOC -. média .-> J[Indexation RAG Albert<br/>JSON]
    REP[Réponse RAG<br/>bibo:Note] -- dcterms:references --> DOC
    REP -- dcterms:source --> PR[Modèle de prompt RAG<br/>dcterms:MethodOfInstruction]
    REP -- dcterms:isPartOf --> COL
```

Les deux applications utilisent les mêmes classes : un document, une annotation ou un concept enregistré par l'une est retrouvé par l'autre. Seuls l'appel à propositions et ses médias sont propres à l'Atelier d'articles.

- Chaque **document** porte les métadonnées de sa notice Zotero (auteurs, date, revue, DOI…), son texte, ses fichiers et images, et la date de sa dernière extraction (`curation:access`). Un document fusionné par exploZoteroAnno porte les clés Zotero de tous ses exemplaires (`dcterms:identifier`).
- Chaque **annotation** porte le passage, votre commentaire, la couleur et le positionnement, les marqueurs (liés aux concepts), le code de la grille, son auteur et sa date (`dcterms:created`).
- Un **concept** n'est jamais créé en double : avant de le créer, le workflow cherche un concept de même identifiant ou de même titre.
- exploZoteroAnno ajoute les **modèles de prompt RAG** (titre, description, gabarit) et les **réponses RAG** enregistrées (question, réponse, documents cités, modèle de prompt, coût et extraits dans `curation:data`, réponse complète en Markdown en média), ainsi que la trace JSON de l'indexation sur chaque document.
- chaoticumSeminario ajoute les **partitions** (item de configuration avec la partition JSON, son rapport et les copies d'écran des diapos) et les **séances** (item `bibo:Performance` « Participation chaoticumSeminario », relié à la partition, avec le fichier JSON complet de la séance).
- Chaque **exécution**, de l'une ou l'autre application, crée un item de configuration (« Configuration academic-paper-factory » ou « Configuration explo-zotero-anno ») : configuration (sans les clés d'API), statut, tokens consommés, coût estimé et, en médias, ses documents de fin d'analyse.

## 7. Questions fréquentes

**Puis-je modifier le plan de la proposition ?** Oui, dans *Paramètres › Proposition d'article › Plan de la proposition*. Les titres et leur ordre sont respectés par le rédacteur.

**Pourquoi un document n'est-il pas retraité ?** Son extraction est déjà faite (`curation:access`). Pour la relancer, vider cette propriété sur l'item du document dans Omeka S.

**Une nouvelle note Zotero est-elle prise en compte ?** Oui : elle est ajoutée aux annotations du document dans Omeka S, et ses marqueurs deviennent des concepts, sans relancer l'extraction du document.

**Puis-je utiliser les deux applications en même temps ?** Oui : chacune a son serveur et son traitement en cours. Elles partagent Omeka S ; un document extrait par l'une n'est pas réextrait par l'autre.

**exploZoteroAnno : pourquoi un collaborateur n'apparaît-il pas ?** Ses annotations n'ont pas d'auteur (bibliothèque personnelle, PDF annoté hors de Zotero) : elles sont regroupées sous « (non attribué) ». Ou bien elles ne sont pas encore synchronisées avec le serveur Zotero.

**exploZoteroAnno : que signifie « couleurs hors grille » ?** Des surlignages dont la couleur est trop éloignée de toutes celles de la grille (tolérance réglable). Ils sont comptés dans la participation, mais sans signification.

**exploZoteroAnno : pourquoi le RAG ne trouve-t-il rien ?** La collection n'est pas encore indexée (lancer une analyse avec *Indexer les documents dans Albert*), ou ses documents sont des liens sans texte. L'indexation par Albert peut aussi prendre quelques instants après le dépôt.

**exploZoteroAnno : que voit Albert ?** Le texte extrait des documents de la collection, envoyé à l'API Albert (plateforme de l'État) dans des collections privées propres à la clé d'API. Décocher *Indexer les documents dans Albert* pour ne rien envoyer.

**exploZoteroAnno : comment sont repérés les documents en double ?** Même fichier, même DOI, même URL, ou même titre (assez long) et même année. Un seul exemplaire est enregistré dans Omeka S, de préférence le PDF ; les annotations, notes et marqueurs de tous les exemplaires y sont cumulés. Pour désactiver la fusion : *Grille › Analyse › Fusionner les documents en double*.

**chaoticumSeminario : pourquoi une diapo n'est-elle pas décrite ?** La copie d'écran demande Chromium (Playwright) : sans lui, la diapo est tirée et affichée, mais la question et le diagramme ne s'appuient que sur les citations.

**chaoticumSeminario : le public voit-il le lecteur ?** Non : le lecteur reste sur le poste de l'animateur (derrière l'authentification) ; le public contribue uniquement par le formulaire Grist.

**Le rédacteur peut-il inventer des références ?** Il ne reçoit que les clés BibTeX de la collection et doit citer uniquement celles-ci (syntaxe Pandoc `[@clé, p. 12]`) ; la relecture épistémologique vérifie l'usage des références.

**mailbot : un mail peut-il partir sans que je le voie ?** Les réponses, jamais : elles attendent votre validation dans l'onglet Brouillons. Les mails au groupe partent directement si « Soumettre aussi les mails planifiés à validation » est désactivé (Réglages › Mails planifiés). Dans tous les cas, mailbot n'écrit qu'aux adresses autorisées (réponses) et aux membres du groupe (mails planifiés), et jamais depuis la boîte du chercheur.
