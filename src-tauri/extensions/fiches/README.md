# Fiches de révision

Écris tes fiches **directement dans tes notes de cours**. Notes te les repose juste avant que tu les oublies :
tu retiens plus, en révisant moins.

## Écrire une fiche

```
Capitale de l'Australie :: Canberra
chien ::: dog
Quelles sont les 3 couches de la Terre
?
- la croûte
- le manteau
- le noyau
```

- `question :: réponse` : une fiche par ligne (dans une liste aussi).
- `mot ::: traduction` : deux fiches, une dans chaque sens. Les deux ne tombent pas le même jour.
- Un `?` seul sur sa ligne sépare une longue question d'une longue réponse. Une ligne vide termine la fiche (`??` : dans les deux sens).
- Gras, listes, code et formules `$…$` s'affichent dans la fiche.

Les notes d'Obsidian écrites pour « Spaced Repetition » marchent telles quelles. Réviser ne modifie jamais tes notes.

## Créer des fiches avec Claude (facultatif)

Bouton **Créer avec Claude**, ou « Fiches : créer des fiches avec Claude » dans la palette (Ctrl+Maj+P).

1. Choisis le cours : la note ouverte, le texte sélectionné, ou une autre note. Puis le nombre de fiches et le niveau.
2. **Envoyer à Claude** : l'IA d'Anthropic lit le cours et propose des questions, dans la langue du cours.
3. **Relis** : corrige, décoche. Une question que tu as déjà est signalée et décochée.
4. **Ajouter** les écrit à la fin de la note, sous un titre « Fiches » (Ctrl+Z annule), ou dans une nouvelle note.

Il faut une **clé API Anthropic**, payante à l'usage (quelques centimes par cours, le prix est estimé avant) : celle de l'extension
Claude, si tu l'as, ou une clé collée ici. Le texte part directement chez Anthropic, seulement quand tu cliques sur « Envoyer à Claude »,
et peut y être gardé 30 jours. Une **note verrouillée** n'est jamais envoyée. **Une IA peut se tromper : relis toujours.**

## Réviser

**Ctrl+Alt+F**, ou le bouton éclair en haut. Essaie de répondre dans ta tête, **Espace** pour voir la réponse, puis dis comment c'était :

| Touche | Réponse | Ensuite |
| --- | --- | --- |
| **1** | À revoir | elle revient dans quelques instants, puis demain |
| **2** | Difficile | elle revient bientôt |
| **3** ou **Espace** | Bien | l'attente s'allonge |
| **4** | Facile | l'attente s'allonge beaucoup |

**Ctrl+Z** revient à la fiche d'avant, **Échap** arrête la séance. Tout est enregistré à chaque réponse.
**Tout revoir** repasse toutes les fiches d'une branche sans changer leur programme : pratique la veille d'un examen.

Le calcul des dates est l'algorithme libre **FSRS**, le même que dans Anki. Dans les réglages : le nombre de nouvelles
fiches par jour, et la part que tu veux retenir.

## Branches et progrès

La branche d'une fiche est le **premier dossier** du projet ouvert (`Biologie/Cellule.md` → Biologie), ou le mot-clé écrit
dans la note : `#fiches/Biologie`. L'onglet **Progrès** montre branche par branche ce que tu as retenu, ce qui t'attend ces
7 jours et les fiches qui résistent.

## Bon à savoir

- Sont lues : tes notes et les fichiers `.md` / `.txt` du projet ouvert. **Jamais les notes verrouillées.**
- Corriger une question, ou renommer la note, ne remet pas la fiche à zéro. Changer la question **et** la réponse en fait une nouvelle.
- La journée change à 4 h du matin.
- Seuls le programme et les résultats sont gardés ici, pas le texte des fiches. Ils font partie des sauvegardes de Notes.
