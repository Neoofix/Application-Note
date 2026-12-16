"use strict";

/* ================== Modèles de projet ==================
   « Nouveau projet » crée tous les fichiers de base d'un langage, prêts à compiler
   et à lancer avec le bouton « Lancer le projet ». Chaque modèle :
     { id, name, lang (extension pour le badge), description, fields, files(v), open }
   `files(v)` renvoie { "chemin/relatif": "contenu" } ; `v` contient le nom du projet
   (`nom`), un identifiant (`ident`, ex. MonJeu), un nom en minuscules (`slug`, ex. mon-jeu),
   `paquet` (ex. monjeu) et les champs du modèle. Les extensions en ajoutent avec
   notes.templates.add(). Le fichier .notes/projet.json donne les commandes du projet.
   `group: "notes"` range un modèle dans la section « Notes et organisation » (sinon « Programmation »). */

const projectFile = (...commandes) => JSON.stringify({ commandes }, null, 2) + "\n";
const readme = (v, text) => `# ${v.nom}\n\n${text}\n`;

const TEMPLATES = [
  // modèles de notes (« Notes simples », « Notes organisées », « Cours »…) : modeles-notes.js
  ...NOTE_TEMPLATES,
  {
    id: "python", name: "Python", lang: "py", description: "Programme Python avec ses dépendances (requirements.txt)",
    open: "main.py",
    files: (v) => ({
      "main.py": `"""${v.nom}"""\n\nfrom outils import saluer\n\n\ndef main():\n    nom = input("Comment tu t'appelles ? ")\n    print(saluer(nom))\n\n\nif __name__ == "__main__":\n    main()\n`,
      "outils.py": `def saluer(nom: str) -> str:\n    """Renvoie un message de bienvenue."""\n    return f"Bonjour {nom} !"\n`,
      "requirements.txt": "# Une bibliothèque par ligne, par exemple :\n# requests\n",
      ".gitignore": "__pycache__/\n.venv/\n*.pyc\n",
      ".notes/projet.json": projectFile(
        { nom: "Lancer main.py", cmd: "python -u main.py", outils: ["python"] },
        { nom: "Installer les dépendances (pip)", cmd: "python -m pip install -r requirements.txt", outils: ["python"] },
      ),
      "README.md": readme(v, "Programme Python.\n\n- **Lancer** : bouton ▶ « Lancer le projet » (ou F5 dans main.py).\n- Ajoute les bibliothèques dans `requirements.txt`, puis « Installer les dépendances »."),
    }),
  },
  {
    id: "node", name: "JavaScript (Node.js)", lang: "js", description: "Programme Node.js avec package.json",
    open: "index.js",
    files: (v) => ({
      "package.json": JSON.stringify({ name: v.slug, version: "1.0.0", description: v.nom, main: "index.js", type: "module", scripts: { start: "node index.js" } }, null, 2) + "\n",
      "index.js": `import { saluer } from "./outils.js";\n\nconsole.log(saluer("${v.nom.replace(/["\\]/g, "")}"));\n`,
      "outils.js": `export function saluer(nom) {\n  return \`Bonjour depuis \${nom} !\`;\n}\n`,
      ".gitignore": "node_modules/\n",
      ".notes/projet.json": projectFile(
        { nom: "Lancer (npm start)", cmd: "npm start", outils: ["node"] },
        { nom: "Installer les dépendances (npm install)", cmd: "npm install", outils: ["node"] },
      ),
      "README.md": readme(v, "Programme Node.js.\n\n- **Lancer** : bouton ▶ « Lancer le projet » (npm start).\n- Ajouter une bibliothèque : `npm install nom` (dans un terminal), puis « Installer les dépendances »."),
    }),
  },
  {
    id: "ts", name: "TypeScript", lang: "ts", description: "TypeScript lancé directement par Node.js",
    open: "src/index.ts",
    files: (v) => ({
      "package.json": JSON.stringify({ name: v.slug, version: "1.0.0", description: v.nom, type: "module", scripts: { start: "node --experimental-strip-types --no-warnings src/index.ts" } }, null, 2) + "\n",
      "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, allowImportingTsExtensions: true, noEmit: true }, include: ["src"] }, null, 2) + "\n",
      "src/index.ts": `import { saluer } from "./outils.ts";\n\nconst message: string = saluer("monde");\nconsole.log(message);\n`,
      "src/outils.ts": `export function saluer(nom: string): string {\n  return \`Bonjour \${nom} !\`;\n}\n`,
      ".gitignore": "node_modules/\ndist/\n",
      ".notes/projet.json": projectFile({ nom: "Lancer (npm start)", cmd: "npm start", outils: ["node"] }),
      "README.md": readme(v, "Projet TypeScript (Node.js 22 ou plus).\n\n- **Lancer** : bouton ▶ « Lancer le projet »."),
    }),
  },
  {
    id: "web", name: "Site web", lang: "html", description: "Page HTML, CSS et JavaScript",
    open: "index.html",
    files: (v) => ({
      "index.html": `<!DOCTYPE html>\n<html lang="fr">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${v.nom.replace(/</g, "&lt;")}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <main>\n    <h1>${v.nom.replace(/</g, "&lt;")}</h1>\n    <p>Ma première page.</p>\n    <button id="bouton">Clique-moi</button>\n  </main>\n  <script src="script.js"></script>\n</body>\n</html>\n`,
      "style.css": `body {\n  margin: 0;\n  font-family: system-ui, sans-serif;\n  background: #f6f6f8;\n  color: #1d1d1f;\n}\n\nmain {\n  max-width: 720px;\n  margin: 60px auto;\n  padding: 0 20px;\n}\n\nbutton {\n  padding: 10px 18px;\n  border: 0;\n  border-radius: 10px;\n  background: #ffcf3f;\n  font-weight: 600;\n  cursor: pointer;\n}\n`,
      "script.js": `const bouton = document.getElementById("bouton");\nlet clics = 0;\n\nbouton.addEventListener("click", () => {\n  clics++;\n  bouton.textContent = \`Cliqué \${clics} fois\`;\n});\n`,
      ".notes/projet.json": projectFile({ nom: "Ouvrir dans le navigateur", ouvrir: "index.html" }),
    }),
  },
  {
    id: "c", name: "C", lang: "c", description: "Plusieurs fichiers .c, compilés avec un Makefile",
    open: "src/main.c",
    files: (v) => ({
      "src/main.c": `#include <stdio.h>\n#include "outils.h"\n\nint main(void) {\n    printf("%d + %d = %d\\n", 2, 3, additionner(2, 3));\n    printf("Bonjour depuis ${v.nom.replace(/["\\]/g, "").replace(/%/g, "%%")} !\\n");\n    return 0;\n}\n`,
      "src/outils.c": `#include "outils.h"\n\nint additionner(int a, int b) {\n    return a + b;\n}\n`,
      "include/outils.h": `#ifndef OUTILS_H\n#define OUTILS_H\n\nint additionner(int a, int b);\n\n#endif\n`,
      "Makefile": `# Compile tous les fichiers de src/ en un programme : app.exe\nCC = gcc\nCFLAGS = -std=c17 -Wall -Wextra -Iinclude\nSRC = $(wildcard src/*.c)\n\napp.exe: $(SRC) $(wildcard include/*.h)\n\t$(CC) $(CFLAGS) $(SRC) -o app.exe\n`,
      ".gitignore": "*.exe\n*.o\n",
      ".notes/projet.json": projectFile({ nom: "Compiler et lancer", cmd: "mingw32-make -s && app.exe", outils: ["gcc"] }, { nom: "Compiler seulement", cmd: "mingw32-make", outils: ["gcc"] }),
      "README.md": readme(v, "Programme en C.\n\n- `src/` : les fichiers .c ; `include/` : les fichiers .h.\n- **Lancer** : bouton ▶ « Lancer le projet » (compile avec le Makefile puis lance app.exe)."),
    }),
  },
  {
    id: "cpp", name: "C++", lang: "cpp", description: "Projet C++ (Makefile et CMakeLists.txt)",
    open: "src/main.cpp",
    files: (v) => ({
      "src/main.cpp": `#include <iostream>\n#include "salut.hpp"\n\nint main() {\n    std::cout << saluer("${v.nom.replace(/["\\]/g, "")}") << std::endl;\n    return 0;\n}\n`,
      "src/salut.cpp": `#include "salut.hpp"\n\nstd::string saluer(const std::string& nom) {\n    return "Bonjour depuis " + nom + " !";\n}\n`,
      "include/salut.hpp": `#pragma once\n#include <string>\n\nstd::string saluer(const std::string& nom);\n`,
      "Makefile": `# Compile tous les fichiers de src/ en un programme : app.exe\nCXX = g++\nCXXFLAGS = -std=c++20 -Wall -Wextra -Iinclude\nSRC = $(wildcard src/*.cpp)\n\napp.exe: $(SRC) $(wildcard include/*.hpp)\n\t$(CXX) $(CXXFLAGS) $(SRC) -o app.exe\n`,
      "CMakeLists.txt": `cmake_minimum_required(VERSION 3.16)\nproject(${v.ident} CXX)\n\nset(CMAKE_CXX_STANDARD 20)\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\n\nfile(GLOB SOURCES src/*.cpp)\nadd_executable(${v.ident} \${SOURCES})\ntarget_include_directories(${v.ident} PRIVATE include)\n`,
      ".gitignore": "*.exe\n*.o\nbuild/\n",
      ".notes/projet.json": projectFile({ nom: "Compiler et lancer", cmd: "mingw32-make -s && app.exe", outils: ["gcc"] }, { nom: "Compiler seulement", cmd: "mingw32-make", outils: ["gcc"] }),
      "README.md": readme(v, "Programme en C++.\n\n- `src/` : les fichiers .cpp ; `include/` : les fichiers .hpp.\n- **Lancer** : bouton ▶ « Lancer le projet » (Makefile + g++).\n- `CMakeLists.txt` permet aussi d'ouvrir le projet dans Visual Studio ou CLion."),
    }),
  },
  {
    id: "cs", name: "C#", lang: "cs", description: "Application console .NET (.csproj)",
    open: "Program.cs",
    files: (v) => ({
      [`${v.ident}.csproj`]: `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n    <RootNamespace>${v.ident}</RootNamespace>\n  </PropertyGroup>\n\n</Project>\n`,
      "Program.cs": `using ${v.ident};\n\nConsole.Write("Comment tu t'appelles ? ");\nvar nom = Console.ReadLine() ?? "";\nConsole.WriteLine(Salut.Message(nom));\n`,
      "Salut.cs": `namespace ${v.ident};\n\npublic static class Salut\n{\n    public static string Message(string nom) => $"Bonjour {nom} !";\n}\n`,
      ".gitignore": "bin/\nobj/\n.vs/\n",
      ".notes/projet.json": projectFile({ nom: "Lancer (dotnet run)", cmd: "dotnet run", outils: ["dotnet"] }, { nom: "Compiler (dotnet build)", cmd: "dotnet build", outils: ["dotnet"] }, { nom: "Créer l'exécutable (publish)", cmd: "dotnet publish -c Release", outils: ["dotnet"] }),
      "README.md": readme(v, "Application console C# (.NET 10).\n\n- **Lancer** : bouton ▶ « Lancer le projet » (dotnet run).\n- Le projet s'ouvre aussi dans Visual Studio (fichier .csproj)."),
    }),
  },
  {
    id: "java", name: "Java", lang: "java", description: "Programme Java (plusieurs classes, sans Maven)",
    open: "src/Main.java",
    files: (v) => ({
      "src/Main.java": `import java.util.Scanner;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner clavier = new Scanner(System.in);\n        System.out.print("Comment tu t'appelles ? ");\n        String nom = clavier.nextLine();\n        System.out.println(Salut.message(nom));\n    }\n}\n`,
      "src/Salut.java": `public class Salut {\n    public static String message(String nom) {\n        return "Bonjour " + nom + " !";\n    }\n}\n`,
      ".gitignore": "build/\n*.class\n",
      ".notes/projet.json": projectFile({ nom: "Compiler et lancer", cmd: "javac -encoding UTF-8 -d build -sourcepath src src/Main.java && java -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp build Main", outils: ["java"] }),
      "README.md": readme(v, "Programme Java.\n\n- `src/` : les classes (Main.java contient `main`).\n- **Lancer** : bouton ▶ « Lancer le projet » (javac puis java)."),
    }),
  },
  {
    id: "rust", name: "Rust", lang: "rs", description: "Projet Cargo",
    open: "src/main.rs",
    files: (v) => ({
      "Cargo.toml": `[package]\nname = "${v.crate}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n`,
      "src/main.rs": `mod salut;\n\nfn main() {\n    println!("{}", salut::message("${v.nom.replace(/["\\{}]/g, "")}"));\n}\n`,
      "src/salut.rs": `pub fn message(nom: &str) -> String {\n    format!("Bonjour depuis {nom} !")\n}\n`,
      ".gitignore": "target/\n",
      ".notes/projet.json": projectFile({ nom: "Lancer (cargo run)", cmd: "cargo run", outils: ["rust"] }, { nom: "Compiler en version finale", cmd: "cargo build --release", outils: ["rust"] }),
      "README.md": readme(v, "Projet Rust.\n\n- **Lancer** : bouton ▶ « Lancer le projet » (cargo run)."),
    }),
  },
  {
    id: "go", name: "Go", lang: "go", description: "Module Go",
    open: "main.go",
    files: (v) => ({
      "go.mod": `module ${v.slug || "projet"}\n\ngo 1.22\n`,
      "main.go": `package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println(saluer("${v.nom.replace(/["\\]/g, "")}"))\n}\n`,
      "salut.go": `package main\n\nfunc saluer(nom string) string {\n\treturn "Bonjour depuis " + nom + " !"\n}\n`,
      ".gitignore": "*.exe\n",
      ".notes/projet.json": projectFile({ nom: "Lancer (go run)", cmd: "go run .", outils: ["go"] }, { nom: "Compiler (go build)", cmd: "go build", outils: ["go"] }),
      "README.md": readme(v, "Programme Go.\n\n- **Lancer** : bouton ▶ « Lancer le projet » (go run .)."),
    }),
  },
  {
    id: "php", name: "PHP", lang: "php", description: "Script PHP",
    open: "index.php",
    files: (v) => ({
      "index.php": `<?php\n\nrequire __DIR__ . '/outils.php';\n\necho saluer('${v.nom.replace(/['\\]/g, "")}') . PHP_EOL;\n`,
      "outils.php": `<?php\n\nfunction saluer(string $nom): string\n{\n    return "Bonjour depuis $nom !";\n}\n`,
      ".notes/projet.json": projectFile({ nom: "Lancer index.php", cmd: "php index.php", outils: [] }, { nom: "Serveur web local (localhost:8000)", cmd: "php -S localhost:8000", outils: [] }),
      "README.md": readme(v, "Script PHP (PHP doit être installé).\n\n- **Lancer** : bouton ▶ « Lancer le projet »."),
    }),
  },
  {
    id: "ps1", name: "PowerShell", lang: "ps1", description: "Script d'automatisation Windows",
    open: "script.ps1",
    files: (v) => ({
      "script.ps1": `# ${v.nom}\n$nom = Read-Host "Comment tu t'appelles"\nWrite-Host "Bonjour $nom !"\n`,
      ".notes/projet.json": projectFile({ nom: "Lancer script.ps1", cmd: "powershell -NoProfile -ExecutionPolicy Bypass -File script.ps1", outils: [] }),
    }),
  },
];

const CRATE_RESERVED = new Set(("test std core alloc proc_macro build deps examples incremental "
  + "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut "
  + "pub ref return self super static struct trait true type unsafe use where while abstract become box do final macro "
  + "override priv try typeof unsized virtual yield").split(" "));

/** Valeurs données aux modèles, tirées du nom du projet. */
function templateVars(nom) {
  const plain = nom.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const words = plain.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let ident = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("") || "Projet";
  if (/^\d/.test(ident)) ident = "P" + ident;
  const slug = words.join("-").toLowerCase() || "projet";
  // Cargo refuse un nom qui commence par un chiffre ou qui est réservé (test, std, mots-clés…)
  let crate = slug.replace(/-/g, "_");
  if (/^\d/.test(crate) || CRATE_RESERVED.has(crate)) crate = "projet_" + crate;
  return { nom: nom.trim(), ident, slug, crate, paquet: words.join("").toLowerCase().replace(/^\d+/, "") || "projet" };
}
