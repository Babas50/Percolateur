# ☕ Percolateur

*Infos quotidiennes : l'actu filtrée chaque matin.*

Une application Web installable (PWA) pour lire chaque matin **l'essentiel de l'actualité**, les **sujets dont on parlera devant la machine à café** et **un peu de culture générale**. Elle est hébergée gratuitement sur GitHub Pages et n'a pas de serveur à payer.

<p>
<img src="docs/captures/mobile-1-accueil.png" width="200" alt="Accueil">
<img src="docs/captures/mobile-5-suivis.png" width="200" alt="Suivi d'un sujet">
<img src="docs/captures/mobile-4-epingles.png" width="200" alt="Épingles">
</p>

*(Captures réalisées avec des titres de démonstration.)*

## Fonctions

| Rubrique | Ce qu'elle fait |
|---|---|
| **Aujourd'hui** | « Devant la machine à café » : les 6 sujets traités par plusieurs rédactions. Puis tous les sujets du jour par catégorie, avec recherche. Les articles qui parlent du même sujet sont regroupés en **une seule fiche**. |
| **Fiche de lecture** | Un titre, un chapô, **4 à 6 points clés** et un paragraphe « Pour comprendre », lisibles directement dans l'appli (et hors ligne). Les sources sont citées en bas, avec un lien discret. |
| **Épingles** 📌 | Garder une fiche au-delà de la journée et y ajouter une note perso. La fiche épinglée reste lisible même quand l'édition a changé. |
| **Suivis** 🔭 | Suivre un sujet dans le temps à partir de mots-clés : histogramme sur 30 jours, frise chronologique des fiches, badge des nouveautés. |
| **Culture** 🎓 | Article du jour (ou Article de qualité) avec ses points clés, éphéméride détaillée, pages les plus lues de Wikipédia : tout se lit dans l'appli. |
| **Jeu** 🧩 | **Mots fléchés du jour** : une grille neuve chaque matin (9 x 11 cases, une quarantaine de mots), à remplir au clavier. Boutons Indice, Vérifier, Effacer et Solution ; la progression reste enregistrée sur le téléphone. |
| **Réglages** ⚙️ | Catégories perso par mots-clés (ex. `climat, GIEC, -football`), choix des rubriques, thème clair/sombre/auto, export et import. |

D'autres choses marchent sans réglage : la lecture hors ligne de la dernière édition (service worker), l'installation sur l'écran d'accueil (Android, iOS, ordinateur) et le respect du mode sombre du système.

**Mots-clés** : séparez-les par des virgules. Un article correspond s'il contient *au moins un* mot-clé et *aucun* mot précédé de « - ». Les accents et les majuscules ne comptent pas.

## Comment ça marche

```
GitHub Actions (3 fois par jour)          GitHub Pages
┌──────────────────────────────┐         ┌──────────────────────────┐
│ scripts/fetch.mjs            │  JSON   │ public/ (PWA statique)   │
│  • flux RSS (sources.json)   │ ──────► │  • data/latest.json      │
│  • Wikipédia (culture)       │         │  • data/archive/*.json   │
│  • fiches Claude (optionnel) │         │  • épingles, suivis :    │
└──────────────────────────────┘         │    stockés dans le       │
                                         │    navigateur            │
                                         └──────────────────────────┘
```

- La collecte garde **90 jours** d'archives (titres, liens, extraits) ; c'est ce qui alimente les suivis de sujets.
- Les **épingles, suivis et catégories perso** restent dans le navigateur (`localStorage`). Rien n'est envoyé à un serveur. Pour changer d'appareil : Réglages, puis Exporter et Importer.

## Mise en route

1. Le code est dans ce dépôt (public, pour que GitHub Pages soit gratuit).
2. **Settings → Pages → Build and deployment → Source : GitHub Actions**.
3. **Actions → Édition quotidienne → Run workflow** pour la première édition.
4. Ouvrez `https://<votre-compte>.github.io/infos-quotidiennes/`, puis « Installer » ou « Ajouter à l'écran d'accueil ».

Les éditions sont ensuite produites automatiquement à **6h00 et 15h30, heure de Paris**, été comme hiver. Le lancement principal vient d'une tâche planifiée (6h02 et 15h32) ; le réveil planifié de GitHub sert de secours, car GitHub retarde ou saute souvent ses réveils. `scripts/should-run.mjs` empêche toute édition en double.

### Fiches résumées par IA (recommandé)

Sans clé, l'appli affiche seulement le chapô (2 ou 3 lignes) fourni par chaque journal. Avec une clé, la collecte lit le texte des articles et rédige pour chaque sujet une fiche reformulée : chapô, points clés, contexte. La culture générale gagne aussi ses points clés. La clé n'est utilisée que par la GitHub Action, jamais dans le navigateur.

#### Option 1 : Gemini (gratuit, configuration actuelle)

1. Ouvrez https://aistudio.google.com et connectez-vous avec un compte Google.
2. Cliquez sur **Get API key** (ou « Obtenir une clé API »), puis **Create API key**. Acceptez la création d'un projet si on vous le propose.
3. Copiez la clé.
4. Sur GitHub : **Settings → Secrets and variables → Actions → New repository secret**, nom `GEMINI_API_KEY`, collez la clé.

Le modèle est choisi automatiquement parmi les « Flash-Lite » stables (le plus récent d'abord, puis le précédent en secours). Les modèles « Flash » ne sont pas utilisés : leur quota gratuit est d'environ 20 requêtes par jour ; le journal de l'Action indique lequel. Le niveau gratuit limite le nombre de requêtes par minute et par jour : la collecte s'y adapte (une requête toutes les 7,5 secondes, reprise après un refus temporaire). Si le quota du jour est atteint, les sujets restants gardent le chapô de l'éditeur et seront résumés à l'édition suivante. Les limites exactes de votre clé sont visibles sur https://aistudio.google.com/rate-limit. À savoir : sur le niveau gratuit, Google peut utiliser les contenus envoyés pour améliorer ses produits (ici, des articles de presse publics).

Variables facultatives (**Settings → Secrets and variables → Actions → Variables**) : `GEMINI_MODEL` pour imposer un modèle, `GEMINI_RPM` pour changer le rythme (8 requêtes par minute par défaut).

#### Option 2 : Claude (payant, plus soigné)

1. Créez un compte sur https://platform.claude.com, ajoutez du crédit dans **Billing** (plafond possible dans **Limits**).
2. **API keys → Create key**, copiez la clé.
3. Secret GitHub `ANTHROPIC_API_KEY`.

Modèle par défaut `claude-haiku-5-5` (variable `CLAUDE_MODEL` pour en changer). Si les deux clés sont présentes, Gemini est utilisé.

#### Garde-fous

Chaque fiche n'est rédigée qu'une fois (cache de 4 jours). Au plus 75 nouvelles fiches et 25 minutes de rédaction par édition (`MAX_SUMMARIES`, `LLM_BUDGET_MIN`), 150 fiches par jour (`MAX_SUMMARIES_PER_DAY`). Si un modèle Gemini est saturé, la collecte bascule sur l'autre Flash-Lite. Le résumé Wikipédia de la page Culture n'est fait qu'une fois par jour, à l'édition du matin. Chaque requête Gemini est inscrite dans le journal de l'Action (modèle, réponse : ok, 429 quota, 503 saturé...), avec un total par édition et par jour (aussi enregistré dans `public/data/cache/usage.json`).

## Rubriques, priorités et sources

Rubriques par défaut : **À la une**, **Économie** et **Sciences & tech**, plus la culture générale et vos catégories personnelles.

**Priorités** : les sujets qui contiennent certains mots-clés remontent en tête, marqués d'une étoile ★, et sont résumés en premier.
- Économie : CNP Assurances, La Banque Postale, La Poste, assurance, assureur, mutuelle, bancassurance, banque, bancaire, finance.
- Sciences & tech : Android, Windows, PS5, PlayStation, Xbox, Switch 2, Nintendo, IA, intelligence artificielle, ChatGPT, OpenAI, Gemini, Copilot.

Elles se modifient dans l'appli (**Réglages → Mes priorités**) ou, par défaut pour tous, dans [`sources.json`](sources.json).

**Affichage** : 40 sujets dans « Tout » et 10 par rubrique, triés par importance (priorité, nombre de rédactions, une), avec un bouton « Voir plus ». Ces nombres se règlent dans **Réglages**.

**Sources** : Le Monde, franceinfo, Le Figaro, BFM, Challenges, Google Actualités (recherche CNP Assurances, Banque Postale, groupe La Poste), Frandroid, Numerama, 01net, Les Numériques, Clubic, Gamekult, Nintendo-Town, Wikipédia. Pour ajouter un flux, modifiez `sources.json` ; pour vérifier qu'un flux répond : **Actions → Vérifier les flux → Run workflow**.

## Mots fléchés du jour

- **La grille est construite par un programme**, pas par l'IA : `scripts/fleches.mjs` place les cases définitions puis remplit la grille par retour arrière (le mot le plus contraint d'abord), à partir d'une liste de mots français courants. La même date donne toujours la même grille.
- **Gemini rédige seulement les définitions**, en un seul appel groupé par jour. Si Gemini est indisponible, la première définition du Wiktionnaire est raccourcie. Si trop de définitions manquent, la grille de la veille reste en place.
- La grille est préparée à la **première édition du jour (6h)**, dans `public/data/mots/`. Les 30 dernières sont gardées.
- **Licence de la liste de mots** : `scripts/data/mots.json` est dérivée de [Lexique 3.83](http://www.lexique.org) (Boris New et Christophe Pallier), sous licence **CC BY-SA 4.0**. La liste dérivée est diffusée sous la même licence (voir `scripts/data/LICENCE.txt`). Les définitions de secours viennent du Wiktionnaire (CC BY-SA). L'attribution est affichée sous la grille.
- Pour régénérer la liste : `node scripts/build-words.mjs Lexique383.txt` (filtres et mots exclus dans le script). Pour tester une grille sans IA : `node scripts/fleches.mjs --force --no-ai`.

## Respect des droits

- Les fiches sont des **résumés reformulés** : le modèle a pour consigne de ne recopier aucune phrase et de ne rien ajouter aux articles. Le texte intégral des articles sert uniquement d'entrée au résumé ; il n'est ni enregistré ni publié.
- Chaque fiche cite ses sources avec un lien vers l'article d'origine.
- Sans clé API, seuls les titres et chapôs fournis par les flux RSS publics sont affichés.
- Les textes de Wikipédia (licence CC BY-SA 4.0) sont affichés ou résumés avec attribution et lien vers l'article.

## Développement local

```bash
node scripts/fetch.mjs     # génère public/data/ (Node 20+, aucune dépendance)
npx serve public           # http://localhost:3000
```

Structure :

```
sources.json               flux RSS par catégorie
scripts/fetch.mjs          collecte + regroupement « machine à café » + culture
public/                    l'application (HTML/CSS/JS sans framework)
  app.js  style.css  sw.js  manifest.webmanifest  icons/
  data/                    généré par la GitHub Action
.github/workflows/edition.yml
```

## Bon à savoir

- GitHub suspend les tâches planifiées d'un dépôt public après 60 jours sans activité. Les commits de données de l'Action comptent normalement comme activité ; en cas d'arrêt, relancez le workflow depuis l'onglet Actions.
- Si un flux ne répond plus, la collecte continue avec les autres et le journal de l'Action indique `ERR` à côté de l'URL concernée.

## Droits d'auteur

Copyright (c) 2026 Sébastien. Tous droits réservés.
Aucune autorisation de réutiliser, copier, modifier ou redistribuer ce code sans accord écrit.

Cette mention couvre le code de l'application (dossiers `public/` et `scripts/`, workflows, configuration). Elle ne s'applique pas aux contenus de tiers, qui restent la propriété de leurs auteurs et gardent leur propre licence :

- **Actualités** : titres, chapôs et articles appartiennent à leurs éditeurs. Les fiches en sont des résumés reformulés, avec la source citée et un lien vers l'article d'origine. Sources utilisées : Le Monde, franceinfo, Le Figaro, BFM, Challenges, Frandroid, Numerama, 01net, Les Numériques, Clubic, Gamekult, Nintendo-Town, et Google Actualités (agrégateur, pour les sujets CNP Assurances, La Banque Postale et groupe La Poste). La liste exacte est dans `sources.json`.
- **Culture générale** : textes et images de Wikipédia et de Wikimedia Commons (licence CC BY-SA 4.0, attribution affichée dans l'appli).
- **Mots fléchés** : la liste de mots `scripts/data/mots.json` est dérivée de Lexique 3.83 (lexique.org) et reste sous licence **CC BY-SA 4.0**, comme l'exige sa licence d'origine (voir `scripts/data/LICENCE.txt`). Les définitions de secours viennent du Wiktionnaire (CC BY-SA). Les définitions principales sont rédigées par Gemini (Google).
- **Fête du jour** : « Les saints et fêtes du calendrier », data.gouv.fr (Licence Ouverte / Etalab).
