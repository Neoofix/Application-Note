# Claude

L'assistant **Claude** dans Notes : un panneau de discussion à droite de la note.
Claude peut lire la note ouverte ou ta sélection, améliorer un texte, résumer une note, expliquer du code
ou trouver la cause d'une erreur.

## Deux façons d'utiliser Claude

| | Dans Notes (panneau) | claude.ai (fenêtre à part) |
| --- | --- | --- |
| Compte | **Clé API** de la Console Anthropic | Ton **compte Claude** (gratuit, Pro, Max…) |
| Prix | **Payant à l'usage** (selon la longueur des messages) | Celui de ton abonnement |
| Lit la note, insère dans la note | Oui | Non (copier-coller) |

Une application comme Notes n'a pas le droit d'utiliser ton abonnement claude.ai à ta place :
l'assistant intégré a donc besoin d'une clé API, qui est un compte séparé, facturé à l'usage.

### 1. Dans Notes, avec une clé API

1. Va sur la **Console Anthropic** : [créer une clé](https://platform.claude.com/keys/api-keys)
   (compte différent de claude.ai), ajoute du crédit, puis crée une clé (elle commence par `sk-ant-`).
2. Ouvre le panneau Claude (bouton étincelle en haut à droite, ou **Ctrl+Alt+C**) et colle la clé.

Chaque message est facturé selon sa longueur, en « jetons » (environ 0,75 mot par jeton) :
voir les [tarifs](https://platform.claude.com/docs/en/about-claude/pricing). Le nombre de jetons de chaque
réponse est affiché sous la réponse. Joindre une longue note à chaque message coûte plus cher.
Certains abonnements Claude donnent des crédits API chaque mois :
voir les [conditions](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers).

**Où est gardée la clé ?** Sur cet ordinateur, dans les données des extensions de Notes
(`extensions/.donnees.json` du dossier de Notes), comme les autres réglages. Elle n'est pas chiffrée :
quelqu'un qui a accès à ta session Windows peut la lire. Elle n'est jamais réaffichée en entier, jamais
écrite dans un journal, et n'est envoyée qu'à `api.anthropic.com`. Bouton **clé** du panneau ›
**Oublier la clé** pour l'effacer ; tu peux aussi la supprimer sur la Console.

### 2. claude.ai dans une fenêtre

Bouton **globe** du panneau, ou commande **Claude : ouvrir claude.ai** : le site s'ouvre dans une fenêtre
séparée de Notes, où tu te connectes comme dans un navigateur (la connexion est retenue).
Notes ne lit rien dans cette fenêtre, et le site n'a aucun accès à Notes ni à tes fichiers.

Si la connexion avec **Google** est refusée (« navigateur non sécurisé »), connecte-toi par e-mail,
ou utilise **Dans mon navigateur** pour ouvrir claude.ai dans ton navigateur habituel.

## Le panneau

- **Entrée** envoie, **Maj+Entrée** va à la ligne, **Échap** arrête la réponse.
- **Joindre la note** : Claude lit tout le texte de la note ouverte avec ton message.
- **Sélection jointe** : le texte sélectionné dans la note est joint aussi (× pour ne pas le joindre).
- Sous chaque réponse : **Insérer dans la note** (à la place du curseur), **Copier**, et pour
  « Améliorer la sélection », **Remplacer la sélection**. Les blocs de code ont leurs propres boutons.
- Crayon : **nouvelle conversation** (Claude oublie la précédente). La conversation n'est pas gardée
  quand on ferme Notes.
- Clic sur le nom du modèle (en haut du panneau) pour en changer.

## Commandes (Ctrl+Maj+P)

| Commande | Effet |
| --- | --- |
| Claude : ouvrir le panneau | Ouvre ou ferme le panneau (**Ctrl+Alt+C**) |
| Claude : améliorer la sélection | Orthographe, clarté, style ; puis « Remplacer la sélection » (**Ctrl+Alt+A**) |
| Claude : résumer la note | Les points clés de la note ouverte (**Ctrl+Alt+Q**) |
| Claude : expliquer le code | Le fichier de code ouvert, ou le passage sélectionné (**Ctrl+Alt+X**) |
| Claude : corriger l'erreur | Le fichier de code + la sortie de la console d'exécution, si elle est ouverte |
| Claude : ouvrir claude.ai | claude.ai dans une fenêtre à part |
| Claude : nouvelle conversation | Efface la conversation |
| Claude : clé API | Ajouter, changer ou oublier la clé |

## Réglages

- **Modèle** : Claude Opus 5.5 (recommandé), Sonnet 5.5 (rapide, moins cher), Haiku 5.5 (très rapide,
  le moins cher) ou Fable 5.2 (le plus puissant, plus cher).
- **Réflexion** : rapide, normale ou approfondie (plus lent et plus cher, meilleur sur les questions difficiles).
- **Longueur maximale** d'une réponse, en jetons.
- **Joindre la note ouverte par défaut**.

## Messages d'erreur

| Message | Que faire |
| --- | --- |
| Clé API refusée | La clé est fausse ou supprimée : bouton clé › Changer la clé. |
| Crédit épuisé | Ajoute du crédit sur la Console (Billing). |
| Trop de demandes / plafond du mois | Attends un peu, ou relève la limite sur la Console. |
| Claude est surchargé | Réessaie dans un instant, ou change de modèle. |
| Impossible de joindre api.anthropic.com | Vérifie la connexion à Internet (pare-feu, proxy, antivirus). |
