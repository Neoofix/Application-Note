// Plugins Minecraft — extension officielle de Notes (par Neoofix).
// Crée des projets de plugin Paper / Spigot (Maven), les compile et les copie dans le serveur.
// Exemple d'utilisation de l'API : modèle de projet, outil téléchargé (Maven), extraits de code,
// commandes qui lancent une ligne de commande dans le projet, fichiers, réglages et stockage.

const VERSIONS = ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.18.2"];

// Maven compile les plugins : Notes le télécharge la première fois (≈ 9 Mo).
notes.tools.add({
  id: "maven",
  name: "Maven",
  langs: "Plugins Minecraft, projets Java (pom.xml)",
  url: "https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.zip",
  bin: "apache-maven-3.9.9/bin",
  exes: ["mvn"],
});

/** 1.20.5 et plus : Java 21 ; avant : Java 17. */
function javaFor(mc) {
  const [a, b, c] = mc.split(".").map(Number);
  return a > 1 || b > 20 || (b === 20 && (c || 0) >= 5) ? 21 : 17;
}

const COMPILE = { nom: "Compiler le plugin (.jar)", cmd: "mvn -B -ntp package", outils: ["java", "maven"] };

notes.templates.add({
  id: "plugin",
  name: "Plugin Minecraft",
  lang: "java",
  description: "Paper ou Spigot, prêt à compiler en .jar (Maven)",
  fields: [
    { id: "api", label: "Serveur", options: [{ value: "paper", label: "Paper (conseillé)" }, { value: "spigot", label: "Spigot / Bukkit" }], default: () => notes.settings.get("serveur") },
    { id: "mc", label: "Version de Minecraft", options: VERSIONS, default: () => notes.settings.get("version") },
    { id: "pkg", label: "Package Java", default: (v) => `fr.${v.paquet}`, check: "^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$", hint: "En minuscules, avec des points : fr.pseudo.monplugin" },
    { id: "auteur", label: "Auteur", default: () => notes.settings.get("auteur") || "Moi" },
  ],
  open: (v) => `src/main/java/${v.pkg.replace(/\./g, "/")}/${v.ident}.java`,
  files(v) {
    const pkg = v.pkg;
    const dir = `src/main/java/${pkg.replace(/\./g, "/")}`;
    const cls = v.ident;
    const java = javaFor(v.mc);
    const apiVersion = v.mc.split(".").slice(0, 2).join(".");
    const perm = cls.toLowerCase();
    const paper = v.api === "paper";
    const repo = paper
      ? `        <repository>\n            <id>papermc</id>\n            <url>https://repo.papermc.io/repository/maven-public/</url>\n        </repository>`
      : `        <repository>\n            <id>spigotmc</id>\n            <url>https://hub.spigotmc.org/nexus/content/repositories/snapshots/</url>\n        </repository>\n        <repository>\n            <id>sonatype</id>\n            <url>https://oss.sonatype.org/content/groups/public/</url>\n        </repository>`;
    const dep = paper
      ? `            <groupId>io.papermc.paper</groupId>\n            <artifactId>paper-api</artifactId>`
      : `            <groupId>org.spigotmc</groupId>\n            <artifactId>spigot-api</artifactId>`;
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

    return {
      "pom.xml": `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
    <modelVersion>4.0.0</modelVersion>

    <groupId>${pkg}</groupId>
    <artifactId>${cls}</artifactId>
    <version>1.0.0</version>
    <packaging>jar</packaging>
    <name>${esc(v.nom)}</name>

    <properties>
        <maven.compiler.release>${java}</maven.compiler.release>
        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    </properties>

    <repositories>
${repo}
    </repositories>

    <dependencies>
        <!-- L'API du serveur : fournie par le serveur, pas incluse dans le .jar -->
        <dependency>
${dep}
            <version>${v.mc}-R0.1-SNAPSHOT</version>
            <scope>provided</scope>
        </dependency>
    </dependencies>

    <build>
        <finalName>\${project.artifactId}-\${project.version}</finalName>
        <resources>
            <!-- remplace \${project.version} dans plugin.yml -->
            <resource>
                <directory>src/main/resources</directory>
                <filtering>true</filtering>
            </resource>
        </resources>
        <plugins>
            <plugin>
                <groupId>org.apache.maven.plugins</groupId>
                <artifactId>maven-compiler-plugin</artifactId>
                <version>3.13.0</version>
            </plugin>
            <plugin>
                <groupId>org.apache.maven.plugins</groupId>
                <artifactId>maven-resources-plugin</artifactId>
                <version>3.3.1</version>
            </plugin>
            <plugin>
                <groupId>org.apache.maven.plugins</groupId>
                <artifactId>maven-jar-plugin</artifactId>
                <version>3.4.2</version>
            </plugin>
        </plugins>
    </build>
</project>
`,

      [`${dir}/${cls}.java`]: `package ${pkg};

import ${pkg}.commandes.CommandeBonjour;
import ${pkg}.evenements.BienvenueListener;
${paper ? "import net.kyori.adventure.text.Component;\nimport net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer;\n" : "import org.bukkit.ChatColor;\n"}import org.bukkit.command.PluginCommand;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.Objects;

/** Classe principale du plugin : le serveur appelle onEnable au démarrage et onDisable à l'arrêt.
 *  Attention : le nom de ce fichier doit rester ${cls}.java (le nom de la classe), et la ligne
 *  « package » doit correspondre aux dossiers. Ne colle pas ici la classe principale d'un autre plugin. */
public final class ${cls} extends JavaPlugin {
${paper ? `
    /** Couleurs de config.yml (&a, &e…) transformées en texte coloré de Minecraft. */
    private static final LegacyComponentSerializer COULEURS = LegacyComponentSerializer.legacyAmpersand();
` : ""}
    @Override
    public void onEnable() {
        // crée plugins/${cls}/config.yml s'il n'existe pas encore
        saveDefaultConfig();

        // commande /bonjour (déclarée dans plugin.yml : message clair si elle n'y est pas)
        PluginCommand bonjour = Objects.requireNonNull(getCommand("bonjour"), "Commande 'bonjour' absente de plugin.yml");
        bonjour.setExecutor(new CommandeBonjour(this));

        // événements : un joueur arrive sur le serveur…
        getServer().getPluginManager().registerEvents(new BienvenueListener(this), this);

        getLogger().info("${cls} est activé !");
    }

    @Override
    public void onDisable() {
        getLogger().info("${cls} est désactivé.");
    }

    /** Message de config.yml avec les couleurs (&a, &e…) et le nom du joueur. */
    public ${paper ? "Component" : "String"} message(String cle, String joueur) {
        String texte = getConfig().getString(cle, "&cMessage manquant dans config.yml : " + cle);
        return ${paper ? 'COULEURS.deserialize(texte.replace("{joueur}", joueur))' : "ChatColor.translateAlternateColorCodes('&', texte.replace(\"{joueur}\", joueur))"};
    }
}
`,

      [`${dir}/commandes/CommandeBonjour.java`]: `package ${pkg}.commandes;

import ${pkg}.${cls};
${paper ? "import net.kyori.adventure.text.Component;\n" : ""}import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;

/** Commande /bonjour */
public class CommandeBonjour implements CommandExecutor {

    private final ${cls} plugin;

    public CommandeBonjour(${cls} plugin) {
        this.plugin = plugin;
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (!(sender instanceof Player joueur)) {
            sender.sendMessage(${paper ? 'Component.text("Cette commande doit être tapée par un joueur.")' : '"Cette commande doit être tapée par un joueur."'});
            return true;
        }
        joueur.sendMessage(plugin.message("message-bonjour", joueur.getName()));
        return true;
    }
}
`,

      [`${dir}/evenements/BienvenueListener.java`]: `package ${pkg}.evenements;

import ${pkg}.${cls};
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;

/** Réagit aux événements du jeu (ici : un joueur rejoint le serveur). */
public class BienvenueListener implements Listener {

    private final ${cls} plugin;

    public BienvenueListener(${cls} plugin) {
        this.plugin = plugin;
    }

    @EventHandler
    public void quandUnJoueurArrive(PlayerJoinEvent event) {
        Player joueur = event.getPlayer();
        joueur.sendMessage(plugin.message("message-bienvenue", joueur.getName()));
    }
}
`,

      "src/main/resources/plugin.yml": `name: ${cls}
version: '\${project.version}'
main: ${pkg}.${cls}
api-version: '${apiVersion}'
author: ${JSON.stringify(v.auteur || "Moi")}
description: ${JSON.stringify(v.nom)}

commands:
  bonjour:
    description: Dit bonjour au joueur
    usage: /bonjour
    permission: ${perm}.bonjour

permissions:
  ${perm}.bonjour:
    description: Utiliser /bonjour
    default: true
`,

      "src/main/resources/config.yml": `# Configuration de ${cls}
# Couleurs : &a vert, &b bleu clair, &c rouge, &e jaune, &6 or, &l gras, &r normal
message-bienvenue: "&eBienvenue sur le serveur, &6{joueur}&e !"
message-bonjour: "&aBonjour {joueur} !"
`,

      ".notes/projet.json": JSON.stringify({ commandes: [COMPILE, { nom: "Nettoyer (supprime target)", cmd: "mvn -B -ntp clean", outils: ["java", "maven"] }] }, null, 2) + "\n",

      ".gitignore": "target/\n.idea/\n*.iml\n.vscode/\n",

      "README.md": `# ${v.nom}

Plugin Minecraft pour ${paper ? "Paper" : "Spigot"} ${v.mc} (Java ${java}).

## Compiler

Dans Notes : bouton **Lancer le projet** (▶ en haut de l'arbre) › *Compiler le plugin*.
Le fichier \`target/${cls}-1.0.0.jar\` est créé : copie-le dans le dossier \`plugins\` de ton serveur.

Encore plus simple : **Ctrl+Maj+P** › *Minecraft : compiler et copier dans le serveur*.

## Fichiers

- \`${dir}/${cls}.java\` : classe principale (onEnable / onDisable)
- \`${dir}/commandes/\` : les commandes (/bonjour)
- \`${dir}/evenements/\` : les événements (arrivée d'un joueur…)
- \`src/main/resources/plugin.yml\` : nom, version, commandes et permissions
- \`src/main/resources/config.yml\` : réglages modifiables sur le serveur

Astuce : dans un fichier .java, tape \`mc-\` pour voir les extraits de code (commande, listener, tâche…).
`,
    };
  },
});

/* ---------- extraits de code Java ---------- */
notes.snippets.add("java", {
  "mc-listener": "@EventHandler\npublic void quand$0(PlayerJoinEvent event) {\n\tPlayer joueur = event.getPlayer();\n\t\n}",
  "mc-commande": "public class Commande$0 implements CommandExecutor {\n\n\t@Override\n\tpublic boolean onCommand(CommandSender sender, Command command, String label, String[] args) {\n\t\tif (!(sender instanceof Player joueur)) {\n\t\t\tsender.sendMessage(\"Commande réservée aux joueurs.\");\n\t\t\treturn true;\n\t\t}\n\t\t\n\t\treturn true;\n\t}\n}",
  "mc-tache": "Bukkit.getScheduler().runTaskTimer(plugin, () -> {\n\t$0\n}, 0L, 20L); // toutes les 20 ticks = 1 seconde",
  "mc-plus-tard": "Bukkit.getScheduler().runTaskLater(plugin, () -> {\n\t$0\n}, 20L * 5); // dans 5 secondes",
  "mc-config": "String valeur = plugin.getConfig().getString(\"$0\", \"\");",
  "mc-message": "joueur.sendMessage(ChatColor.translateAlternateColorCodes('&', \"&a$0\"));",
  "mc-item": "ItemStack objet = new ItemStack(Material.DIAMOND_SWORD);\nItemMeta meta = objet.getItemMeta();\nmeta.setDisplayName(ChatColor.AQUA + \"$0\");\nobjet.setItemMeta(meta);\njoueur.getInventory().addItem(objet);",
  "mc-enregistrer": "getServer().getPluginManager().registerEvents(new $0(this), this);",
});

/* ---------- commandes ---------- */
/** Le projet ouvert est-il un projet Maven (pom.xml) ? */
async function isPluginProject(root) {
  return !!root && (await notes.fs.exists(notes.fs.join(root, "pom.xml")));
}

/** .jar le plus récent de target/ (sans les « original-… »). */
async function builtJar(root) {
  const target = notes.fs.join(root, "target");
  if (!(await notes.fs.exists(target))) return null;
  const files = (await notes.fs.list(target)).filter((f) => !f.dir && f.ext === "jar" && !f.name.startsWith("original-"));
  return files[0] || null;
}

async function serverFolder(root, ask) {
  const key = "serveur:" + root.toLowerCase();
  let dir = notes.storage.get(key, "");
  if (!dir || ask) {
    dir = await notes.ui.pickFolder("Dossier « plugins » de ton serveur Minecraft");
    if (!dir) return null;
    notes.storage.set(key, dir);
  }
  return dir;
}

async function copyToServer(askFolder) {
  const root = notes.project.root();
  if (!root) { notes.toast("Ouvre d'abord le projet du plugin.", "info"); return; }
  const jar = await builtJar(root);
  if (!jar) { notes.toast("Aucun .jar dans target : compile d'abord le plugin.", "info"); return; }
  const dir = await serverFolder(root, askFolder);
  if (!dir) return;
  await notes.fs.copy(jar.path, notes.fs.join(dir, jar.name));
  const rappel = notes.settings.get("copier") ? " Redémarre le serveur (ou /reload confirm)." : "";
  notes.toast(`${jar.name} copié dans ${dir.split(/[\\/]/).pop()}.${rappel}`, "ok");
}

notes.commands.register("compiler", "Minecraft : compiler le plugin", async () => {
  if (!(await isPluginProject(notes.project.root()))) { notes.toast("Ouvre d'abord le projet du plugin (avec son pom.xml).", "info"); return; }
  await notes.project.run(COMPILE.cmd, { tools: COMPILE.outils });
});

notes.commands.register("compiler-copier", "Minecraft : compiler et copier dans le serveur", async () => {
  const root = notes.project.root();
  if (!(await isPluginProject(root))) { notes.toast("Ouvre d'abord le projet du plugin (avec son pom.xml).", "info"); return; }
  const code = await notes.project.run(COMPILE.cmd, { tools: COMPILE.outils });
  if (code === 0) await copyToServer(false);
});

notes.commands.register("copier", "Minecraft : copier le plugin dans le serveur", () => copyToServer(false));
notes.commands.register("dossier-serveur", "Minecraft : changer le dossier plugins du serveur", () => copyToServer(true));

notes.commands.register("doc", "Minecraft : documentation de Paper", () => notes.openUrl("https://docs.papermc.io/paper/dev/getting-started/project-setup"));
notes.commands.register("javadoc", "Minecraft : Javadoc de l'API Paper", () => notes.openUrl("https://jd.papermc.io/paper/"));
