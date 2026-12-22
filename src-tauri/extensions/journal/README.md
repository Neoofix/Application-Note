# Note du jour et modèles

Une **note par jour** en un clic, et des **modèles** pour ne plus partir d'une page blanche.

## La note du jour

**Ctrl+Alt+J** (ou le bouton calendrier) ouvre la note du jour, ou la crée avec le modèle de ton choix.

- **Dans un projet** : un fichier rangé par année et par mois, `Journal/2026/12 - Décembre/2026-12-22.md`
  (le même rangement que le modèle de projet « Journal »). Le chemin se change dans les réglages.
- **Dans un coffre Obsidian** : si les notes quotidiennes d'Obsidian sont réglées (`.obsidian/daily-notes.json`),
  Notes utilise le même dossier, le même nom et le même modèle.
- **Hors projet** : une note de Notes, « Mardi 22 décembre 2026 ». Aucun fichier n'est créé tant que tu ne
  cliques pas sur « Enregistrer ».

Le **panneau Journal** montre les derniers jours (un point = une note existe), avec des flèches pour passer d'une
note à l'autre. Tu peux aussi ouvrir la note du jour **au démarrage de Notes** (réglage, désactivé au départ).

## Les modèles

Neuf modèles sont fournis : réunion, compte rendu, liste de courses, fiche de révision, cours, journal, projet,
recette et revue de la semaine.

- **Ctrl+Alt+I** : choisir un modèle, avec un aperçu, pour l'insérer dans la note ouverte ou créer une note.
- **Nouvelle note** (Ctrl+N) : les modèles y sont aussi.
- **Enregistrer cette note comme modèle…** : ta note, avec ses couleurs et sa mise en forme, devient un modèle.
  Les images ne sont pas gardées ; une note verrouillée ne peut pas devenir un modèle.
- **Gérer les modèles…** : renommer, modifier, supprimer, changer l'ordre, choisir celui de la note du jour.

### Ce qui se remplit tout seul

| Dans le modèle | Devient |
| --- | --- |
| `{{titre}}` | le titre de la note |
| `{{date}}` | 22/12/2026 |
| `{{date:AAAA-MM-JJ}}` | 2026-12-22 (au format demandé) |
| `{{heure}}` | 14:05 |
| `{{jour}}` | mardi |
| `{{mois}}` / `{{année}}` | décembre / 2026 |
| `{{semaine}}` | 52 (numéro de la semaine) |
| `{{hier}}` / `{{demain}}` | 2026-12-21 / 2026-12-23 |
| `{{curseur}}` | rien : le curseur est placé là |
| `{{question:Lieu de la réunion}}` | ta réponse, demandée avant de créer la note |

## Commandes (Ctrl+Maj+P)

| Commande | Raccourci |
| --- | --- |
| Journal : ouvrir la note du jour | **Ctrl+Alt+J** |
| Journal : note d'hier / note de demain | |
| Journal : afficher le panneau | |
| Journal : choisir le modèle de la note du jour… | |
| Journal : choisir le dossier du journal… | |
| Modèles : insérer un modèle… | **Ctrl+Alt+I** |
| Modèles : nouvelle note à partir d'un modèle… | |
| Modèles : enregistrer cette note comme modèle… | |
| Modèles : gérer les modèles… | |

## Bon à savoir

- Dans une note en Markdown, un modèle perd ses couleurs, ses tailles et ses alignements (le Markdown n'en a pas).
- Les modèles sont gardés dans les données de l'extension (1 Mo en tout) : ils sont effacés si tu la désinstalles.
- Les noms de mois et de jours du format d'Obsidian (`MMMM`, `dddd`) sont écrits en français.
