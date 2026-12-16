# Excalidraw

Dessine directement dans Notes avec **Excalidraw** : croquis, schémas à main levée, flèches, formes,
texte, images. Les dessins sont des fichiers **.excalidraw**, le même format que sur excalidraw.com :
tu peux les ouvrir là-bas, et ouvrir dans Notes ceux faits ailleurs.

## Utilisation

- **Nouvelle note › Dessin Excalidraw** : crée un dessin (dans un projet, le fichier est créé tout de suite).
- Ouvre un fichier `.excalidraw` (Ctrl+O, l'arbre d'un projet, glisser-déposer) : il s'affiche en dessin.
- **Ctrl+S** enregistre le dessin, comme une note. Les raccourcis de Notes (Ctrl+N, Ctrl+O, Ctrl+,,
  Ctrl+Maj+P…) marchent aussi quand on dessine.
- L'interface d'Excalidraw est en français, et passe en sombre ou en clair avec Notes.
- Les images collées dans le dessin et la **bibliothèque** d'Excalidraw sont gardées.

## Commandes (Ctrl+Maj+P)

| Commande | Effet |
| --- | --- |
| Excalidraw : nouveau dessin | Crée un dessin dans le projet ouvert (sinon, demande le dossier) et l'ouvre |
| Excalidraw : exporter en SVG | Enregistre le dessin en image `.svg` à côté du fichier (dessin pas encore enregistré : SVG copié dans le presse-papiers) |

Le menu d'Excalidraw (en haut à gauche) propose aussi **Exporter l'image** (PNG ou SVG).

## Réglages

- **Thème du dessin** : suivre Notes, toujours clair ou toujours sombre.
- **Grille dans les nouveaux dessins** : les dessins déjà enregistrés gardent leur réglage
  (Ctrl+' dans le dessin pour afficher ou cacher la grille).
- **Mode zen** : cache la plupart des panneaux pour laisser la place au dessin.

## Bon à savoir

- **Internet est nécessaire la première fois** : Excalidraw (version 0.18.1) est téléchargé depuis
  `esm.sh`, puis gardé en cache. Sans connexion, un message l'explique avec un bouton **Réessayer**.
- Excalidraw tourne dans un cadre isolé : le code téléchargé n'a aucun accès à Notes ni à tes fichiers.
  Il ne fait que recevoir le dessin et renvoyer les modifications.
- Un fichier `.excalidraw` abîmé (JSON illisible) s'ouvre sur une page blanche avec un bandeau
  d'explication et un bouton **Voir le texte** : il n'est pas modifié tant que tu ne dessines pas.
- Ouvrir un dessin ne le modifie jamais : seuls tes gestes marquent la note comme modifiée.
