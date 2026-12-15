# Plugins Minecraft

Crée, compile et installe des **plugins pour ton serveur Minecraft** (Paper ou Spigot), sans rien installer d'autre
que Java : Notes télécharge Maven tout seul la première fois (≈ 9 Mo).

## Créer un plugin

**Nouveau projet › Plugin Minecraft** : choisis le serveur (Paper ou Spigot), la version de Minecraft et le package Java.
Notes crée un projet Maven complet : la classe principale, une commande `/bonjour`, un événement d'arrivée d'un joueur,
`plugin.yml` et `config.yml`.

## Compiler et installer

- **Lancer le projet (F6) › Compiler le plugin** : crée le `.jar` dans `target/`.
- **Palette (Ctrl+Maj+P) › Minecraft : compiler et copier dans le serveur** : compile puis copie le `.jar`
  dans le dossier `plugins` de ton serveur (choisi la première fois, gardé pour chaque projet).

## Commandes (Ctrl+Maj+P)

| Commande | Effet |
| --- | --- |
| Minecraft : compiler le plugin | `mvn package` dans le projet |
| Minecraft : compiler et copier dans le serveur | Compile, puis copie le `.jar` dans `plugins` |
| Minecraft : copier le plugin dans le serveur | Copie le dernier `.jar` compilé |
| Minecraft : changer le dossier plugins du serveur | Choisit un autre serveur |
| Minecraft : documentation de Paper | Ouvre le guide de Paper |
| Minecraft : Javadoc de l'API Paper | Ouvre la Javadoc |

## Extraits de code Java

Dans un fichier `.java`, tape `mc-` pour voir les extraits : `mc-commande`, `mc-listener`, `mc-tache`,
`mc-plus-tard`, `mc-config`, `mc-message`, `mc-item`, `mc-enregistrer`.

## Réglages

Le serveur, la version de Minecraft et l'auteur proposés pour un nouveau plugin.
