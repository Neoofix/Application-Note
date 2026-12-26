# Moyennes (notes scolaires)

Écris tes notes d'école avec leur coefficient : toutes les moyennes se calculent toutes seules.

## Commencer

1. Ouvre la fenêtre avec **Ctrl+Alt+N**, ou le panneau avec le bouton cible en haut à droite.
2. Choisis ton barème : **sur 20**, **de 1 à 6** (Suisse), sur 10, sur 100 ou le tien, et le découpage de l'année.
3. Coche tes matières (ou « branches ») dans la liste, ou **tape un nom pour en créer une**.
4. **Ajouter une note** : matière, note, coefficient, et c'est tout. Le reste est facultatif.

## Les notes

- Coefficients de toutes les tailles : `0,5`, `0,25`, `1,5`, `3`… `05` est compris comme 0,5, et `1/2` ou `50 %` marchent aussi.
- Une note sur un autre total s'écrit `27/40` : elle est ramenée à ton barème.
- Statut : **ne compte pas**, **à venir** (pas encore de note) ou **absent**.
- **Ajouter et continuer** enchaîne plusieurs notes. Avant d'ajouter, tu vois l'effet sur tes moyennes.
- Une suppression se rattrape avec **Annuler**, ou Ctrl+Z, tant que Notes est ouvert.

## Le récapitulatif

- Moyenne générale, moyenne de chaque matière pour chaque période et pour l'année, moyennes par groupe.
- Matières sous la moyenne repérées par ▼, évolution, répartition des notes, évaluations à venir.
- **Créer un bulletin dans Notes** : une note avec tous les tableaux, à exporter en PDF ou en Word.
- **Exporter pour Excel** : un fichier `.csv` avec les moyennes et toutes les notes.

## Plusieurs écoles

- La première liste en haut de la fenêtre choisit l'école : **＋ Nouvelle école** en ajoute une (gymnase et conservatoire, par exemple), avec son propre barème, ses années, ses matières et ses notes.
- Les écoles ne se mélangent jamais dans une moyenne. **Comparer mes écoles** les montre côte à côte.
- Renommer, supprimer, ou ranger une année dans une autre école : onglet **Réglages**.

## Importer un bulletin en photo (facultatif)

1. **Importer un bulletin (photo)** : choisis des photos ou un PDF, colle une image, ou photographie le bulletin **depuis ton téléphone** (iPhone ou Android) avec un QR code.
2. **Lire avec Claude** : l'IA d'Anthropic lit l'école, l'année, les matières, les notes et les coefficients.
3. **Vérifie** à côté de la photo, corrige, décoche ce que tu ne veux pas, puis ajoute. Rien n'est enregistré avant, et **Annuler** retire tout d'un coup.

Notes signale les lignes difficiles à lire, celles que tu as déjà, et les moyennes qui ne correspondent pas à celles du bulletin.
Si le bulletin ne donne que des moyennes, chacune devient une note « Moyenne du bulletin ».

Il faut une **clé API Anthropic**, payante à l'usage (quelques centimes par page) : celle de l'extension Claude, si tu l'as, ou une clé collée ici.
Elle reste sur cet ordinateur et n'est pas mise dans les sauvegardes. Les photos et le nom de tes matières sont envoyés à Anthropic seulement
quand tu cliques sur « Lire avec Claude », et peuvent y être gardés 30 jours. **Une IA peut se tromper : relis toujours.**

## La simulation

- **Et si j'avais…** : essaie des notes sans rien enregistrer.
- **Quelle note il me faut ?** : la plus petite note qui atteint la moyenne que tu vises.

## Comment c'est calculé

| Moyenne | Calcul |
| --- | --- |
| D'une matière | Somme des notes × leur coefficient, divisée par la somme des coefficients |
| De l'année | Moyenne des périodes (avec leur coefficient), ou toutes les notes ensemble : au choix dans Réglages |
| Générale | Moyennes des matières × coefficient de chaque matière |
| Option facultative | Seuls ses points au-dessus de la moyenne s'ajoutent |

Une matière sans note n'est pas comptée, et un coefficient 0 la retire de la moyenne générale.
Avec le barème suisse, les branches sont arrondies au demi-point et la générale au dixième, et des points se
convertissent ainsi : 1 + 5 × points obtenus / total. **Chaque école a ses règles** : vérifie les arrondis dans l'onglet Réglages.

## Tes données

Tout reste sur cet ordinateur (sauf une photo que tu fais lire à Claude), dans les données des extensions de Notes (non chiffré). Désinstaller l'extension
les efface : fais d'abord une copie avec **Réglages › Enregistrer dans un fichier**, qui sert aussi à changer d'ordinateur.
