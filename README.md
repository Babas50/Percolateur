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
| **Aujourd'hui** | « Devant la machine à café » : les 6 sujets repris par plusieurs rédactions. Fil du jour par catégorie, recherche, compteur des nouveautés depuis la dernière visite. |
| **Épingles** 📌 | Garder un article au-delà de la journée et y ajouter une note perso. |
| **Suivis** 🔭 | Suivre un sujet dans le temps à partir de mots-clés : histogramme sur 30 jours, frise chronologique, badge des nouveaux articles. Le bouton 🔭 d'un article propose des mots-clés tout prêts. |
| **Culture** 🎓 | Article du jour, éphéméride « un 7 décembre… » et les pages les plus lues sur Wikipédia. |
| **Réglages** ⚙️ | Catégories perso par mots-clés (ex. `climat, GIEC, -football`), choix des rubriques affichées, thème clair/sombre/auto, export et import des données, installation. |

D'autres choses marchent sans réglage : la lecture hors ligne de la dernière édition (service worker), l'installation sur l'écran d'accueil (Android, iOS, ordinateur) et le respect du mode sombre du système.

**Mots-clés** : séparez-les par des virgules. Un article correspond s'il contient *au moins un* mot-clé et *aucun* mot précédé de « - ». Les accents et les majuscules ne comptent pas.

## Comment ça marche

```
GitHub Actions (3 fois par jour)          GitHub Pages
┌──────────────────────────────┐         ┌──────────────────────────┐
│ scripts/fetch.mjs            │  JSON   │ public/ (PWA statique)   │
│  • flux RSS (sources.json)   │ ──────► │  • data/latest.json      │
│  • Wikipédia (culture)       │         │  • data/archive/*.json   │
│  • résumé Claude (optionnel) │         │  • épingles, suivis :    │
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

Les éditions sont ensuite produites automatiquement vers 5h15, 12h et 18h, heure de Paris en hiver (une heure plus tard en été).

### Résumé « En 30 secondes » (optionnel)

L'appli fonctionne sans. Pour l'activer, ajoutez une clé de l'API Claude dans **Settings → Secrets and variables → Actions → New repository secret**, nom `ANTHROPIC_API_KEY`. La clé n'est utilisée que par la GitHub Action, jamais dans le navigateur. Le modèle par défaut est `claude-opus-5-5` ; vous pouvez en changer avec une variable de dépôt `CLAUDE_MODEL` (ex. `claude-haiku-5-5` pour réduire le coût).

## Personnaliser les sources

Modifiez [`sources.json`](sources.json) : chaque catégorie a un nom, une icône et une liste de flux RSS. Vous pouvez ajouter une catégorie (ex. un journal régional) avec la même structure. La prochaine collecte la prendra en compte.

Sources par défaut : Le Monde et franceinfo (flux RSS publics), Wikipédia en français.

## Respect des droits

L'application n'affiche que **le titre, le lien et un court extrait** (220 caractères au plus) fournis par les flux RSS publics des éditeurs. Chaque article se lit sur le site de sa source. Les vignettes sont affichées depuis le site de l'éditeur, sans copie. Les textes de Wikipédia sont sous licence CC BY-SA 4.0 et crédités.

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
