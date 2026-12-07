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

Les éditions sont ensuite produites automatiquement vers 5h15, 12h et 18h, heure de Paris en hiver (une heure plus tard en été).

### Fiches résumées par Claude (recommandé)

Sans clé, l'appli affiche seulement le chapô (2 ou 3 lignes) fourni par chaque journal. Avec une clé de l'API Claude, la collecte lit le texte des articles et rédige pour chaque sujet une fiche reformulée : chapô, points clés, contexte. La culture générale gagne aussi ses points clés.

1. Créez un compte sur la console Claude : https://platform.claude.com (distinct d'un abonnement claude.ai).
2. **Billing** : ajoutez quelques dollars de crédit. Dans **Limits**, vous pouvez fixer un plafond mensuel.
3. **API keys → Create key**, nommez-la `percolateur` et copiez-la (elle ne s'affiche qu'une fois).
4. Sur GitHub : **Settings → Secrets and variables → Actions → New repository secret**, nom `ANTHROPIC_API_KEY`, collez la clé.

La clé n'est utilisée que par la GitHub Action, jamais dans le navigateur.

**Coût** : modèle par défaut `claude-haiku-5-5`, le plus économique. Chaque fiche n'est rédigée qu'une fois (cache), avec un plafond de 60 nouvelles fiches par passage. Estimation : quelques euros par mois au maximum. Réglages possibles dans **Settings → Secrets and variables → Actions → Variables** :
- `CLAUDE_MODEL` : autre modèle (ex. `claude-sonnet-5-5`, plus soigné mais environ 20 fois plus cher) ;
- `MAX_SUMMARIES` : nombre maximal de nouvelles fiches par passage.

La consommation de chaque passage est affichée dans le journal de l'Action.

## Personnaliser les sources

Modifiez [`sources.json`](sources.json) : chaque catégorie a un nom, une icône et une liste de flux RSS. Vous pouvez ajouter une catégorie (ex. un journal régional) avec la même structure. La prochaine collecte la prendra en compte.

Sources par défaut : Le Monde et franceinfo (flux RSS publics), Wikipédia en français.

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
