# Texte des images (OCR)

Lit le texte d'une photo, d'un scan ou d'une capture d'écran.

**Tout se passe sur ton ordinateur** : c'est Windows qui lit l'image, rien n'est envoyé sur Internet.
Réservé à **Windows 10 et 11** (sur Mac et Linux, l'extension s'affiche mais ne peut pas lire).

## Sur une image d'une note

Clique sur l'image : dans sa petite barre, deux boutons en plus.

- **Copier le texte** : le texte va dans le presse-papiers.
- **Insérer dessous** : le texte s'écrit sous l'image (Ctrl+Z pour annuler).

## Commandes (Ctrl+Maj+P)

| Commande | Effet |
| --- | --- |
| Lire le texte d'une image du presse-papiers | Après une capture d'écran (**Win+Maj+S**) : **Ctrl+Alt+O** |
| Lire le texte d'une image… | Choisir un fichier (PNG, JPEG, GIF, WebP, BMP, TIFF) |
| Rechercher dans les images | Trouver un mot dans les images des notes et du projet ouvert |
| Effacer l'index des images | Oublie tout le texte lu pour la recherche |

## Rechercher dans les images

Ouvre le panneau (bouton en haut à droite), puis clique sur **Lire les images** : Notes lit une fois chaque image,
en arrière-plan. Tu peux continuer à écrire, ou annuler : ce qui est lu est gardé. Ensuite, tape un mot ; un clic sur
un résultat ouvre la note à l'image.

- Le texte lu est gardé dans les données de l'extension, sur ton ordinateur.
- Les images des **notes verrouillées** ne sont jamais lues pour la recherche. S'il y a une note verrouillée dans le
  projet, les images qu'aucune note en clair ne montre sont laissées de côté : elles pourraient être à elle.
- Quand tu verrouilles une note, le texte de ses images est effacé de l'index.
- Une image modifiée est relue ; une image supprimée est oubliée.

## « Windows ne sait pas lire cette langue »

Dans les Paramètres de Windows, **Heure et langue › Langue et région** : ajoute la langue, ou ouvre ses options et
installe **Reconnaissance optique de caractères**. Le panneau permet de choisir la langue à utiliser.

## Limites

L'écriture à la main, les textes très penchés, flous ou minuscules sont mal lus. Les dessins SVG ne sont pas lus.
