# Notes

Éditeur de notes pour Windows, écrit en **Rust** avec [Tauri](https://tauri.app) — par **Neoofix**.

## Fonctionnalités

- Mise en forme : **gras**, *italique*, souligné, couleurs, taille, police, listes, alignement
- Les boutons de mise en forme s'allument quand ils sont actifs
- **Enregistrer** crée un `.txt` sur le Bureau (y compris un Bureau OneDrive) ; ensuite chaque modification y est enregistrée toute seule
- **Ouvrir** un `.txt` (ou le glisser dans la fenêtre) : les modifications sont enregistrées directement dedans
- **Tout ouvrir** : PDF, images, sons, vidéos, zip, LibreOffice, epub, et même les fichiers inconnus. Un deuxième onglet montre le texte seul (ou l'aperçu), et changer l'un change l'autre
- Renommer une note renomme son fichier, sans créer de doublon
- Mode sombre par défaut, bouton pour couper les confirmations
- Projets, Markdown, documents Word et Excel, éditeur de code, extensions
- **Partager** une note ou tout un projet par un lien (d'ordinateur à ordinateur, chiffré, sans compte), travailler à deux en direct, ou envoyer une note sur un téléphone
- Historique de chaque note, espaces de travail, mode présentation
- Message de remerciement au premier lancement puis tous les 10 lancements

## Installer

Va dans **Releases** et télécharge le `…-setup.exe` (ou le `.msi`).

## Format des fichiers .txt

La mise en forme est gardée dans le fichier avec des marqueurs lisibles :

| Dans l'appli | Dans le .txt |
|---|---|
| gras | `**texte**` |
| italique | `*texte*` |
| souligné | `__texte__` |
| couleur | `[COULEUR:#ff0000]texte[/COULEUR]` |
| taille | `[TAILLE:24]texte[/TAILLE]` |
| police | `[POLICE:Georgia]texte[/POLICE]` |
| centré / à droite | `[CENTRE] ` / `[DROITE] ` en début de ligne |
| listes | `• élément` / `1. élément` |

## Développer

```bash
npm install
npm run tauri dev      # lancer l'appli
npm run tauri build    # créer les installeurs (.msi et .exe)
cd src-tauri && cargo test
```

## Publier une version

Chaque push sur `main` lance le workflow **Release (brouillon)** : il compile l'appli sur Windows et met le `.msi` et le `.exe` dans une release en brouillon. Pour une nouvelle version, change `version` dans `src-tauri/tauri.conf.json` (et `src-tauri/Cargo.toml`), puis publie le brouillon depuis l'onglet Releases.
