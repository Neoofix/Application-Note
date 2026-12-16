"use strict";

/* ================== Modèles de projet : notes et organisation ==================
   Projets sans code (rien à lancer, pas de .notes/projet.json) : des notes Markdown reliées
   par des liens [[Nom]] (graphe et liens retour), rangées dans des dossiers.
   Même forme que les modèles de programmation (modeles.js), plus :
     group: "notes"  → section « Notes et organisation » de la fenêtre « Nouveau projet » ;
     icon / color    → pastille du modèle (tracé SVG 24×24, couleur).
   Règles pour le contenu :
     - chaque note a un nom unique dans le modèle (un lien [[Nom]] cherche la note par son nom,
       quel que soit son dossier) et sans point (« Chap. 1 » serait coupé en « Chap ») ;
     - chaque [[lien]] vise une note du modèle (vérifié par les tests) ; pour montrer la syntaxe,
       mettre l'exemple entre accents graves (jamais « [[ » tout seul : il avalerait le lien suivant) ;
     - écrire le Markdown comme Notes l'enregistre (cellule vide « |  | »…) : vérifié par les tests ;
     - pas de liste imbriquée (l'éditeur Markdown ne garde pas le retrait) ;
     - pas de lien [[Nom|texte]] dans un tableau (la barre couperait la cellule).
   Les dates viennent du jour de la création (`v.date` peut la fixer, pour les tests). */

const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const JOURS_FR = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const majuscule = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Date de création en français : iso (2026-12-16), long (mercredi 16 décembre 2026), court (16/12/2026)… */
function dateFr(v) {
  const d = v && v.date && typeof v.date.getFullYear === "function" ? v.date : new Date();
  const p = (n) => String(n).padStart(2, "0");
  const m = d.getMonth(), j = d.getDate(), a = d.getFullYear();
  return {
    iso: `${a}-${p(m + 1)}-${p(j)}`,
    long: `${JOURS_FR[d.getDay()]} ${j === 1 ? "1er" : j} ${MOIS_FR[m]} ${a}`,
    court: `${p(j)}/${p(m + 1)}/${a}`,
    annee: String(a),
    mois: `${MOIS_FR[m]} ${a}`,
    dossierMois: `${p(m + 1)} - ${majuscule(MOIS_FR[m])}`,
  };
}

/** Fichiers d'un modèle de notes : lignes en CRLF, comme les notes enregistrées par Notes. */
const notesFiles = (files) => Object.fromEntries(Object.entries(files).map(([k, t]) => [k, k.endsWith("/") ? "" : t.replace(/\r?\n/g, "\r\n")]));

/** Pastilles des modèles (tracés SVG 24×24, trait). */
const TPL_ICONS = {
  note: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  tree: '<path d="M3 3v13a2 2 0 0 0 2 2h4M3 7h6"/><rect x="11" y="3" width="10" height="7" rx="1.5"/><rect x="11" y="14" width="10" height="7" rx="1.5"/>',
  school: '<path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c3 3 9 3 12 0v-5M22 10v6"/>',
  tasks: '<path d="m3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>',
  feather: '<path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><path d="M16 8 2 22M17.5 15H9"/>',
  cook: '<path d="M3 2v7a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6a2 2 0 0 0 2 2h3Zm0 0v7"/>',
};

const NOTE_TEMPLATES = [
  /* ---------- Notes simples (id « notes » gardé : déjà utilisé) ---------- */
  {
    id: "notes", group: "notes", name: "Notes simples", lang: "md", icon: TPL_ICONS.note, color: "#e5a50a",
    description: "Un dossier de notes reliées entre elles, pour démarrer en douceur",
    open: "Accueil.md",
    files: (v) => {
      const d = dateFr(v);
      return notesFiles({
        "Accueil.md": `# ${v.nom}

Bienvenue ! Chaque fichier de ce dossier est une note. Écris, relie tes notes entre elles et retrouve tout en un instant.

## Pour commencer

1. Lis [[Premiers pas]] : l'essentiel en deux minutes.
2. Vide ta tête dans [[Idées]].
3. Crée une note avec le bouton « Nouvelle note ou fichier » au-dessus de l'arbre, ou un dossier juste à côté.

## Sommaire

- [[Premiers pas]] : le mode d'emploi
- [[Idées]] : tout ce qui passe par la tête

> Astuce : garde cette page comme sommaire, avec un lien vers chaque note importante.

---

*Projet créé le ${d.long}.*
`,
        "Premiers pas.md": `# Premiers pas

Retour à l'[[Accueil]].

## Relier les notes

Écris le nom d'une note entre doubles crochets : \`[[Idées]]\` devient un lien vers [[Idées]].

- Un clic sur le lien ouvre la note. Si elle n'existe pas encore, Notes la crée.
- Tape deux crochets ouvrants : Notes propose les notes du projet.
- Pour afficher un autre texte : \`[[Idées|ma boîte à idées]]\`.
- Sous chaque note, les **liens retour** montrent les notes qui parlent d'elle.
- Le bouton **Graphe**, au-dessus de l'arbre, dessine toutes les notes et leurs liens.

## Mettre en forme (Markdown)

| Tu écris | Tu obtiens |
| --- | --- |
| \`# Titre\` | un grand titre (\`##\` et \`###\` pour les sous-titres) |
| \`**gras**\` | **gras** |
| \`*italique*\` | *italique* |
| \`- élément\` | une liste à puces |
| \`1. élément\` | une liste numérotée |
| \`- [ ] tâche\` | une tâche à cocher (\`- [x]\` quand elle est faite) |
| \`> citation\` | une citation |
| \`---\` | une ligne de séparation |

## Ranger

- Clic droit dans l'arbre : nouveau dossier, renommer (F2), dupliquer (Ctrl+D), supprimer (la note part dans la Corbeille de Windows).
- Glisse une note sur un dossier pour la déplacer ; garde Ctrl enfoncé pour la copier.
- Ctrl+Maj+F cherche un mot dans tout le projet.
`,
        "Idées.md": `# Idées

Note tout ici, en vrac. Trie plus tard : une idée qui grandit mérite sa propre note.

- [ ] Une idée à creuser
- [ ] Un livre, un film ou un lieu à découvrir
- [ ] Quelque chose à essayer

Retour à l'[[Accueil]].
`,
      });
    },
  },

  /* ---------- Notes organisées (méthode PARA + journal + modèles) ---------- */
  {
    id: "notes-organisees", group: "notes", name: "Notes organisées", lang: "md", icon: TPL_ICONS.tree, color: "#4c9be8",
    description: "Tout ranger : boîte de réception, projets, domaines, ressources, archives, journal",
    open: "Accueil.md",
    files: (v) => {
      const d = dateFr(v);
      return notesFiles({
        "Accueil.md": `# ${v.nom}

Ton espace pour tout ranger. Nouveau ici ? Lis d'abord [[Comment ranger]].

## Aujourd'hui

- Journal du jour : [[${d.iso}]]
- À trier : [[À trier]]
- Projet en cours : [[Exemple de projet]]

## Les dossiers

| Dossier | Ce qu'on y met |
| --- | --- |
| **00 Boîte de réception** | Tout ce qui arrive, en vrac. À vider chaque semaine. |
| **10 Projets** | Un objectif avec une fin : déménager, préparer un exposé, organiser un voyage… |
| **20 Domaines** | Ce qu'on entretient sans date de fin : santé, maison, travail, argent… |
| **30 Ressources** | Ce qui peut servir un jour : lectures, liens, astuces… |
| **40 Archives** | Les projets terminés et ce qui ne sert plus. Rien ne se perd. |
| **Journal** | Une note par jour, nommée par sa date. |
| **Modèles** | Des notes toutes prêtes à dupliquer. |

## Domaines

- [[Maison]]
- [[Santé et sport]]

## Ressources

- [[Lectures]]
- [[Liens utiles]]

## Modèles

- [[Modèle de projet]]
- [[Modèle de réunion]]
- [[Modèle de journal]]
- [[Modèle de fiche de lecture]]

---

*Créé le ${d.long}.*
`,
        "Comment ranger.md": `# Comment ranger

Retour à l'[[Accueil]].

Cette organisation s'inspire de la méthode **PARA** : Projets, Domaines (*Areas*), Ressources, Archives. Les numéros devant les dossiers les gardent dans le bon ordre.

## La règle d'or

Une seule question : **« Quand vais-je m'en servir ? »**

1. Pour un objectif précis, avec une date de fin : **10 Projets**.
2. Pour une responsabilité de tous les jours : **20 Domaines**.
3. Un jour peut-être, par curiosité : **30 Ressources**.
4. Plus jamais, mais je veux le garder : **40 Archives**.
5. Je ne sais pas encore : **00 Boîte de réception**, je déciderai plus tard.

## Le rituel de la semaine (10 minutes)

- [ ] Vider [[À trier]] : ranger, transformer en tâche ou supprimer.
- [ ] Relire chaque projet (comme [[Exemple de projet]]) et cocher ce qui est fait.
- [ ] Déplacer les projets terminés dans **40 Archives**.
- [ ] Relire le journal de la semaine.

## Créer une note à partir d'un modèle

1. Dans l'arbre, sélectionne une note du dossier **Modèles**.
2. Ctrl+D la duplique, F2 renomme la copie.
3. Glisse la copie dans le bon dossier.

## Bonnes habitudes

- **Un sujet = une note.** Dix petites notes reliées valent mieux qu'une note géante.
- **Relier plutôt que classer.** Un lien comme [[Maison]] vaut souvent mieux qu'un dossier de plus.
- **Des noms clairs** : « Réunion budget 2027 » plutôt que « Réunion 3 ».
- **Pas de perfection** : la boîte de réception est là pour ça.
`,
        "00 Boîte de réception/À trier.md": `# À trier

Tout ce qui arrive, sans réfléchir : une idée, un numéro, une chose à faire. On range une fois par semaine (voir [[Comment ranger]]).

- [ ] Exemple : rappeler le garage pour la révision
- [ ] Exemple : idée de cadeau pour un anniversaire
- Exemple : un article à lire plus tard
`,
        "10 Projets/Exemple de projet.md": `# Exemple de projet

**État :** en cours · **Échéance :** à définir · **Domaine :** [[Maison]]

## Objectif

Une phrase qui décrit le résultat attendu, une fois le projet terminé.

## Prochaines actions

- [x] Créer la note du projet
- [ ] Première petite étape, faisable en moins d'une heure
- [ ] Deuxième étape

## Notes

Les idées, les contacts, les liens utiles…

## Journal du projet

- ${d.court} : projet lancé.

---

Pour un nouveau projet, duplique le [[Modèle de projet]].
`,
        "20 Domaines/Maison.md": `# Maison

Un domaine n'a pas de fin : on l'entretient. Garde ici tout ce qui concerne la maison.

## À surveiller

- [ ] Entretien de la chaudière (une fois par an)
- [ ] Assurance habitation : date de renouvellement

## Contacts utiles

| Qui | Pour quoi | Téléphone |
| --- | --- | --- |
| Plombier | Fuites, chauffe-eau | à compléter |
| Propriétaire ou syndic | Parties communes, travaux | à compléter |

## Projets liés

- [[Exemple de projet]]
`,
        "20 Domaines/Santé et sport.md": `# Santé et sport

## Rendez-vous

| Date | Avec qui | Pourquoi |
| --- | --- | --- |
| à fixer | Médecin traitant | Bilan annuel |

## Objectifs

- [ ] Bouger 30 minutes par jour
- [ ] Dormir sept heures par nuit

## Notes

Traitements, allergies, conseils reçus…
`,
        "30 Ressources/Lectures.md": `# Lectures

Livres, articles, vidéos : ce que je veux lire, ce que j'ai lu, ce que j'en ai retenu.

## À lire

- [ ] Titre, auteur

## Déjà lus

| Titre | Auteur | Note | Lu en |
| --- | --- | --- | --- |
| Exemple de livre | Auteur | 4/5 | ${d.mois} |

Pour garder une trace d'un livre, duplique le [[Modèle de fiche de lecture]].
`,
        "30 Ressources/Liens utiles.md": `# Liens utiles

Les sites, outils et documents qu'on retrouve toujours trop tard.

- Un lien s'écrit \`[texte](https://adresse.fr)\` ; un clic l'ouvre dans le navigateur.
- Ajoute une ligne qui dit à quoi sert chaque lien.

## Outils

- Nom du site : à quoi il sert

## Administratif

- Impôts, banque, mutuelle : où trouver quoi
`,
        "40 Archives/": "",
        [`Journal/${d.iso}.md`]: `# ${majuscule(d.long)}

Retour à l'[[Accueil]] · Nouveau jour : duplique le [[Modèle de journal]].

## Trois priorités

- [ ] La chose la plus importante aujourd'hui
- [ ] Une deuxième
- [ ] Une troisième

## Notes du jour

Ce qui s'est passé, ce que j'ai appris, ce qui m'a marqué.

## Une chose positive

Même petite.
`,
        "Modèles/Modèle de projet.md": `# Nom du projet

**État :** à lancer · **Échéance :** JJ/MM/AAAA · **Domaine :** à préciser

## Objectif

À quoi ressemblera le projet une fois terminé ?

## Prochaines actions

- [ ] Première étape

## Ressources

- Documents, contacts, liens…

## Journal du projet

- JJ/MM/AAAA : projet lancé.

---

*Modèle : duplique cette note (Ctrl+D), renomme la copie (F2) et range-la dans 10 Projets.*
`,
        "Modèles/Modèle de réunion.md": `# Réunion : sujet

**Date :** JJ/MM/AAAA · **Lieu :** … · **Participants :** …

## Ordre du jour

1. Premier point
2. Deuxième point

## Notes

Ce qui a été dit, point par point.

## Décisions

- Décision prise, et pourquoi.

## Actions

| Quoi | Qui | Pour quand |
| --- | --- | --- |
| Action à faire | Prénom | JJ/MM |

---

*Modèle : duplique cette note (Ctrl+D), renomme la copie (F2) et range-la avec le projet concerné.*
`,
        "Modèles/Modèle de journal.md": `# Jour JJ mois AAAA

## Trois priorités

- [ ] La chose la plus importante aujourd'hui
- [ ] Une deuxième
- [ ] Une troisième

## Notes du jour

Ce qui s'est passé, ce que j'ai appris, ce qui m'a marqué.

## Une chose positive

Même petite.

---

*Modèle : duplique cette note (Ctrl+D), nomme la copie avec la date (AAAA-MM-JJ) et range-la dans Journal.*
`,
        "Modèles/Modèle de fiche de lecture.md": `# Titre du livre

**Auteur :** … · **Lu en :** mois AAAA · **Note :** …/5

## En une phrase

De quoi parle ce livre ?

## Idées principales

1. Première idée
2. Deuxième idée
3. Troisième idée

## Citations

> « Une phrase qui m'a marqué. » (page …)

## Ce que j'en retiens

Ce que je vais appliquer, ce qui m'a fait changer d'avis.

---

*Modèle : duplique cette note (Ctrl+D), renomme la copie (F2) et range-la dans 30 Ressources.*
`,
      });
    },
  },

  /* ---------- Cours et études ---------- */
  {
    id: "notes-cours", group: "notes", name: "Cours et études", lang: "md", icon: TPL_ICONS.school, color: "#8b6cf0",
    description: "Matières, cours, exercices, fiches de révision, devoirs et examens",
    open: "Accueil.md",
    files: (v) => {
      const d = dateFr(v);
      return notesFiles({
        "Accueil.md": `# ${v.nom}

Tout ce qu'il faut pour suivre les cours et réviser sereinement.

## Organisation

- [[Emploi du temps]] : la semaine en un coup d'œil
- [[Devoirs à faire]] : à cocher au fur et à mesure
- [[Examens]] : les dates et le plan de révision
- [[Méthode de travail]] : prendre des notes et réviser efficacement

## Matières

- [[Mathématiques]]
- [[Français]]

Pour ajouter une matière : duplique le dossier **Matières › Français** (clic droit › Dupliquer), renomme le dossier et sa page principale, puis ajoute un lien ici.

---

*Créé le ${d.long}.*
`,
        "Emploi du temps.md": `# Emploi du temps

| Heure | Lundi | Mardi | Mercredi | Jeudi | Vendredi |
| --- | --- | --- | --- | --- | --- |
| 8h – 9h | Mathématiques | Français |  | Mathématiques |  |
| 9h – 10h | Français |  | Mathématiques |  | Français |
| 10h – 11h |  |  |  |  |  |
| 11h – 12h |  |  |  |  |  |
| 13h – 14h |  |  |  |  |  |
| 14h – 15h |  |  |  |  |  |
| 15h – 16h |  |  |  |  |  |
| 16h – 17h |  |  |  |  |  |

Remplace les exemples par tes vrais cours. Retour à l'[[Accueil]].
`,
        "Devoirs à faire.md": `# Devoirs à faire

Coche quand c'est fait. En fin de semaine, descends les devoirs terminés dans « Fait ».

## Cette semaine

- [ ] **Mathématiques** : exercices de [[Maths - Exercices chapitre 1]], pour lundi
- [ ] **Français** : lire le premier chapitre du roman, pour jeudi

## Plus tard

- [ ] Exposé à préparer, pour le JJ/MM

## Fait

- [x] Fiche de révision du chapitre 1 de maths : [[Maths - Fiche chapitre 1]]
`,
        "Examens.md": `# Examens

| Date | Matière | Sujet | Prêt ? |
| --- | --- | --- | --- |
| JJ/MM | Mathématiques | Chapitre 1 : les fonctions affines | pas encore |
| JJ/MM | Français | à préciser | pas encore |

## Plan de révision

Commence deux semaines avant. Une séance courte chaque jour vaut mieux qu'une nuit blanche.

- [ ] J-14 : relire les cours et compléter les fiches de révision
- [ ] J-10 : refaire les exercices sans regarder la correction
- [ ] J-7 : s'interroger avec les fiches de révision
- [ ] J-3 : faire un sujet type en temps limité
- [ ] J-1 : relire les fiches tranquillement, puis bien dormir

Voir aussi la [[Méthode de travail]].
`,
        "Méthode de travail.md": `# Méthode de travail

Retour à l'[[Accueil]].

## Prendre des notes en cours

- Une note par chapitre, dans le dossier **Cours** de la matière.
- Des titres clairs (\`##\`), une idée par ligne, les définitions en **gras**.
- Une section « Questions » pour ce qu'il faut redemander au professeur.

## Réviser efficacement

1. **Se tester plutôt que relire** : cacher la réponse et essayer de la retrouver. C'est le principe des fiches de révision, comme [[Maths - Fiche chapitre 1]].
2. **Espacer les révisions** : le lendemain, une semaine après, un mois après.
3. **Mélanger les exercices** de plusieurs chapitres.
4. **Expliquer à voix haute**, comme si tu faisais le cours.

## Le dossier d'une matière

- la page principale : professeur, manuel, liste des chapitres, notes obtenues ;
- **Cours** : une note par chapitre ;
- **Exercices** : les énoncés et leurs corrections ;
- **Fiches de révision** : des questions courtes pour s'entraîner.

Astuce : commence le nom des notes par la matière (« Maths - Chapitre 2 ») : deux notes ne doivent pas porter le même nom, même dans des dossiers différents.
`,
        "Matières/Mathématiques/Mathématiques.md": `# Mathématiques

**Professeur :** … · **Manuel :** … · **Coefficient :** …

## Chapitres

1. Les fonctions affines : [[Maths - Chapitre 1|cours]], [[Maths - Exercices chapitre 1|exercices]], [[Maths - Fiche chapitre 1|fiche de révision]]
2. Chapitre suivant : crée sa note dans le dossier **Cours**

## Notes obtenues

| Date | Évaluation | Note |
| --- | --- | --- |
| JJ/MM | Contrôle du chapitre 1 | …/20 |

Retour à l'[[Accueil]].
`,
        "Matières/Mathématiques/Cours/Maths - Chapitre 1.md": `# Chapitre 1 : les fonctions affines

Matière : [[Mathématiques]] · Exercices : [[Maths - Exercices chapitre 1]] · Révision : [[Maths - Fiche chapitre 1]]

## Définition

Une **fonction affine** s'écrit \`f(x) = ax + b\`, où *a* et *b* sont deux nombres fixés.

- *a* est le **coefficient directeur** : il donne la pente de la droite.
- *b* est l'**ordonnée à l'origine** : la droite coupe l'axe vertical au point \`(0 ; b)\`.

## À retenir

- Si *a* est positif, la fonction est croissante ; s'il est négatif, elle est décroissante.
- Sa représentation graphique est une **droite**.
- Si *b* vaut 0, c'est une fonction **linéaire** : la droite passe par l'origine.

## Exemple

Pour \`f(x) = 2x + 1\` : \`f(0) = 1\` et \`f(3) = 2 × 3 + 1 = 7\`.

## Questions pour le professeur

- Rien pour l'instant.
`,
        "Matières/Mathématiques/Exercices/Maths - Exercices chapitre 1.md": `# Exercices du chapitre 1

Cours : [[Maths - Chapitre 1]]

## Exercice 1

Soit \`f(x) = 3x − 2\`. Calculer \`f(0)\`, \`f(2)\` et \`f(−1)\`.

**Correction :** \`f(0) = −2\`, \`f(2) = 4\` et \`f(−1) = −5\`.

## Exercice 2

La fonction \`g(x) = −x + 5\` est-elle croissante ou décroissante ? Pourquoi ?

**Correction :** elle est décroissante, car son coefficient directeur (−1) est négatif.
`,
        "Matières/Mathématiques/Fiches de révision/Maths - Fiche chapitre 1.md": `# Fiche de révision : chapitre 1

Lis la question, cherche la réponse de tête, puis vérifie. Cours : [[Maths - Chapitre 1]]

## Quelle est la forme d'une fonction affine ?

> \`f(x) = ax + b\`

## Comment s'appelle le nombre a ?

> Le coefficient directeur : il donne la pente de la droite.

## Comment savoir si une fonction affine est croissante ?

> Elle est croissante quand son coefficient directeur est positif.

## Qu'est-ce qu'une fonction linéaire ?

> Une fonction affine avec b = 0 : sa droite passe par l'origine.
`,
        "Matières/Français/Français.md": `# Français

**Professeur :** … · **Manuel :** … · **Coefficient :** …

## Chapitres

1. Premier chapitre : crée sa note dans le dossier **Cours** (clic droit sur le dossier › Nouvelle note ou fichier).

## Lectures obligatoires

- [ ] Titre, auteur, pour le JJ/MM

Retour à l'[[Accueil]].
`,
        "Matières/Français/Cours/": "",
        "Matières/Français/Exercices/": "",
        "Matières/Français/Fiches de révision/": "",
      });
    },
  },

  /* ---------- Gestion de projet ---------- */
  {
    id: "notes-gestion", group: "notes", name: "Gestion de projet", lang: "md", icon: TPL_ICONS.tasks, color: "#2fa36b",
    description: "Tâches, calendrier, réunions, décisions et risques d'un projet",
    open: "Accueil.md",
    files: (v) => {
      const d = dateFr(v);
      const lancement = `${d.iso} Réunion de lancement`;
      return notesFiles({
        "Accueil.md": `# ${v.nom}

**Lancé le :** ${d.court} · **Responsable :** … · **État :** en cours

## En bref

Le projet en deux phrases : quoi, pour qui, pour quand. Les détails sont dans [[Objectifs et périmètre]].

## Pilotage

- [[Tâches]] : qui fait quoi, et où on en est
- [[Calendrier]] : les grandes étapes et leurs dates
- [[Équipe]] : les rôles et les contacts
- [[Décisions]] : ce qui a été décidé, et pourquoi
- [[Risques]] : ce qui pourrait mal tourner, et la parade

## Réunions

- [[${lancement}]]
- Pour une nouvelle réunion, duplique le [[Modèle de compte rendu]] (Ctrl+D).

## Ressources

- [[Documents et liens]]
`,
        "Objectifs et périmètre.md": `# Objectifs et périmètre

Retour à l'[[Accueil]].

## Pourquoi ce projet ?

Le problème à résoudre, ou l'occasion à saisir.

## Objectifs

Des objectifs mesurables : on doit pouvoir dire sans hésiter s'ils sont atteints.

1. Exemple : mettre en ligne le nouveau site avant le 31 mars
2. Deuxième objectif

## Livrables

- Ce qui sera remis à la fin : document, site, évènement, produit…

## Hors périmètre

Ce que le projet ne fera **pas** : l'écrire évite bien des malentendus.

- …

## Contraintes

- **Budget :** …
- **Date limite :** …
- **Moyens :** …

## Critères de réussite

- [ ] Premier critère
- [ ] Deuxième critère
`,
        "Tâches.md": `# Tâches

Une tâche par ligne, avec un responsable et une échéance. Quand elle avance, coupe la ligne et colle-la dans la bonne section.

## À faire

- [ ] Valider les objectifs avec l'équipe (Prénom, pour le JJ/MM)
- [ ] Rassembler les documents utiles dans [[Documents et liens]] (Prénom, pour le JJ/MM)

## En cours

- [ ] Rédiger [[Objectifs et périmètre]] (Prénom, pour le JJ/MM)

## Bloqué

- [ ] Exemple : attendre le devis du fournisseur (relancé le JJ/MM)

## Fait

- [x] Réunion de lancement : [[${lancement}]]
`,
        "Calendrier.md": `# Calendrier

Les jalons sont les grandes étapes du projet. Mets à jour la colonne « État » à chaque réunion.

| Jalon | Date prévue | État |
| --- | --- | --- |
| Lancement du projet | ${d.court} | fait |
| Objectifs validés | JJ/MM/AAAA | à venir |
| Première version | JJ/MM/AAAA | à venir |
| Tests et corrections | JJ/MM/AAAA | à venir |
| Livraison | JJ/MM/AAAA | à venir |
| Bilan du projet | JJ/MM/AAAA | à venir |

## Dates à ne pas oublier

- Congés de l'équipe, dates limites extérieures, évènements…

Retour à l'[[Accueil]].
`,
        "Équipe.md": `# Équipe

| Nom | Rôle | Contact | Disponibilités |
| --- | --- | --- | --- |
| Prénom Nom | Responsable du projet | adresse e-mail | lundi au vendredi |
| Prénom Nom | à préciser | à compléter | à compléter |

## Qui décide de quoi ?

- **Budget :** …
- **Planning :** …
- **Choix techniques :** …

Retour à l'[[Accueil]].
`,
        "Décisions.md": `# Décisions

Note chaque décision importante : dans trois mois, plus personne ne se souviendra pourquoi elle a été prise.

| Date | Décision | Pourquoi | Qui a décidé |
| --- | --- | --- | --- |
| ${d.court} | Lancer le projet | voir [[Objectifs et périmètre]] | l'équipe |

Retour à l'[[Accueil]].
`,
        "Risques.md": `# Risques

Ce qui pourrait mal tourner, et ce qu'on fera dans ce cas. À relire à chaque réunion.

| Risque | Probabilité | Impact | Que faire ? |
| --- | --- | --- | --- |
| Retard d'un fournisseur | moyenne | fort | Commander tôt, prévoir une solution de secours |
| Une personne clé absente | faible | moyen | Documenter le travail dans ce projet |

Probabilité et impact : faible, moyen(ne) ou fort(e).

Retour à l'[[Accueil]].
`,
        [`Réunions/${lancement}.md`]: `# Réunion de lancement

**Date :** ${d.court} · **Participants :** toute l'équipe ([[Équipe]])

## Ordre du jour

1. Présenter le projet et ses [[Objectifs et périmètre|objectifs]]
2. Répartir les rôles
3. Fixer les grandes étapes du [[Calendrier]]

## Notes

Ce qui a été dit, point par point.

## Décisions

- Les décisions prises sont recopiées dans [[Décisions]].

## Actions

| Quoi | Qui | Pour quand |
| --- | --- | --- |
| Compléter les objectifs | Prénom | JJ/MM |
| Proposer un calendrier | Prénom | JJ/MM |
`,
        "Réunions/Modèle de compte rendu.md": `# Réunion : sujet

**Date :** JJ/MM/AAAA · **Participants :** …

## Ordre du jour

1. Premier point
2. Deuxième point

## Notes

Ce qui a été dit, point par point.

## Décisions

- À recopier dans [[Décisions]].

## Actions

| Quoi | Qui | Pour quand |
| --- | --- | --- |
| Action à faire | Prénom | JJ/MM |

---

*Modèle : duplique cette note (Ctrl+D) et renomme la copie (F2) avec la date et le sujet, par exemple « ${d.iso} Point d'étape ».*
`,
        "Ressources/Documents et liens.md": `# Documents et liens

Les documents de référence du projet : cahier des charges, devis, maquettes, adresses utiles…

- Glisse un fichier depuis l'Explorateur sur le dossier **Ressources** de l'arbre : il est copié dans le projet.
- Un lien s'écrit \`[texte](https://adresse.fr)\`.

## Documents

- …

## Liens

- …

Retour à l'[[Accueil]].
`,
      });
    },
  },

  /* ---------- Journal ---------- */
  {
    id: "notes-journal", group: "notes", name: "Journal", lang: "md", icon: TPL_ICONS.calendar, color: "#e0607e",
    description: "Une page par jour, rangée par année et par mois, avec objectifs et gratitude",
    open: (v) => `Journal/${dateFr(v).annee}/${dateFr(v).dossierMois}/${dateFr(v).iso}.md`,
    files: (v) => {
      const d = dateFr(v);
      return notesFiles({
        "Accueil.md": `# ${v.nom}

**Aujourd'hui :** [[${d.iso}]]

## Comment ça marche

- Une page par jour, rangée dans **Journal › année › mois** et nommée par sa date (AAAA-MM-JJ) : les pages se trient toutes seules.
- Pour un nouveau jour : duplique le [[Modèle du jour]] (Ctrl+D), renomme la copie avec la date (F2) et glisse-la dans le dossier du mois.
- À la fin du mois, fais le point avec le [[Modèle de bilan du mois]] (à ranger dans **Bilans**).

## Pour aller plus loin

- [[Objectifs]] : ce que je veux accomplir, et les habitudes à tenir
- [[Gratitude]] : les petits bonheurs, à relire les jours gris

> Cinq minutes par jour suffisent : la régularité compte plus que la longueur.
`,
        [`Journal/${d.annee}/${d.dossierMois}/${d.iso}.md`]: `# ${majuscule(d.long)}

**Humeur :** …/5 · [[Accueil]]

## Trois priorités

- [ ] La chose la plus importante aujourd'hui
- [ ] Une deuxième
- [ ] Une troisième

## Ce qui s'est passé

Les faits, les rencontres, ce que j'ai appris.

## Trois choses positives

1. …
2. …
3. …

(Les plus belles vont dans [[Gratitude]].)

## Pour demain

- Ce que je ne veux pas oublier.
`,
        "Modèles/Modèle du jour.md": `# Jour JJ mois AAAA

**Humeur :** …/5 · [[Accueil]]

## Trois priorités

- [ ] La chose la plus importante aujourd'hui
- [ ] Une deuxième
- [ ] Une troisième

## Ce qui s'est passé

Les faits, les rencontres, ce que j'ai appris.

## Trois choses positives

1. …
2. …
3. …

## Pour demain

- Ce que je ne veux pas oublier.

---

*Modèle : duplique cette note (Ctrl+D), nomme la copie avec la date (AAAA-MM-JJ) et range-la dans le dossier du mois.*
`,
        "Modèles/Modèle de bilan du mois.md": `# Bilan de mois AAAA

## Ce qui a bien marché

- …

## Ce qui a moins bien marché

- …

## Ce que j'ai appris

- …

## Où j'en suis de mes objectifs

Relis [[Objectifs]] et note tes progrès.

## Pour le mois prochain

- [ ] Une chose à commencer
- [ ] Une chose à arrêter
- [ ] Une chose à continuer

---

*Modèle : duplique cette note (Ctrl+D), renomme la copie (« Bilan de ${d.mois} ») et range-la dans Bilans.*
`,
        "Objectifs.md": `# Objectifs

Retour à l'[[Accueil]].

## Cette année

1. Un objectif clair et mesurable (ex. : lire 12 livres)
2. Un deuxième objectif
3. Un troisième objectif

## Ce mois-ci

- [ ] Une étape vers le premier objectif
- [ ] Une étape vers le deuxième

## Habitudes à tenir

| Habitude | Lun | Mar | Mer | Jeu | Ven | Sam | Dim |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Écrire dans le journal |  |  |  |  |  |  |  |
| Marcher 30 minutes |  |  |  |  |  |  |  |
| Lire 20 pages |  |  |  |  |  |  |  |

Coche les cases d'un « x » chaque jour.
`,
        "Gratitude.md": `# Gratitude

Une ligne par jour suffit : un sourire, un repas, un message, un moment calme. À relire quand ça ne va pas.

- ${d.court} : j'ai commencé ce journal.

Retour à l'[[Accueil]].
`,
        "Bilans/": "",
      });
    },
  },

  /* ---------- Écriture (roman) ---------- */
  {
    id: "notes-ecriture", group: "notes", name: "Écriture (roman)", lang: "md", icon: TPL_ICONS.feather, color: "#e0864a",
    description: "Chapitres, personnages, lieux, plan, chronologie et idées pour écrire un livre",
    open: "Accueil.md",
    files: (v) => {
      const d = dateFr(v);
      return notesFiles({
        "Accueil.md": `# ${v.nom}

## Le pitch

En une ou deux phrases : qui est le héros, que veut-il, et qu'est-ce qui l'en empêche ?

## Avancement

| Chapitre | État | Mots |
| --- | --- | --- |
| [[Chapitre 1]] | premier jet | 0 |
| [[Chapitre 2]] | à écrire | 0 |

Le nombre de mots d'une note s'affiche en bas de l'éditeur.

## Construire l'histoire

- [[Plan]] : la structure en trois actes et la liste des chapitres
- [[Chronologie]] : les évènements dans l'ordre
- [[Idées]] : les scènes à placer, les répliques, les questions
- [[Suivi d'écriture]] : objectifs et progression

## L'univers

- Personnages : [[Personnage principal]] (et le [[Modèle de personnage]] pour les suivants)
- Lieux : [[Lieu principal]] (et le [[Modèle de lieu]])

---

*Commencé le ${d.long}.*
`,
        "Plan.md": `# Plan

Retour à l'[[Accueil]].

## Acte I : la mise en place (environ un quart du livre)

- Le monde ordinaire du héros.
- **L'élément déclencheur** : ce qui bouleverse sa vie.
- Le héros s'engage : il ne peut plus faire demi-tour.

## Acte II : la confrontation (environ la moitié)

- Les obstacles s'accumulent, les enjeux montent.
- **Le point milieu** : une révélation qui change tout.
- **Le moment le plus sombre** : tout semble perdu.

## Acte III : le dénouement (environ un quart)

- **Le point culminant** : l'affrontement final.
- La résolution : ce qui a changé pour le héros et pour son monde.

## Liste des chapitres

1. [[Chapitre 1]] : résumé en une ligne
2. [[Chapitre 2]] : résumé en une ligne
`,
        "Chronologie.md": `# Chronologie

Les évènements dans l'ordre où ils se produisent (pas forcément l'ordre du livre).

| Quand | Évènement | Personnages | Chapitre |
| --- | --- | --- | --- |
| Avant l'histoire | Ce qui s'est passé avant le début | [[Personnage principal]] | aucun |
| Jour 1 | L'élément déclencheur | [[Personnage principal]] | [[Chapitre 1]] |
| Jour 2 | … | … | [[Chapitre 2]] |
`,
        "Idées.md": `# Idées

Tout ce qui vient en tête, à n'importe quel moment. On trie plus tard.

## Scènes à écrire

- [ ] Une scène à placer quelque part

## Répliques

> « Une phrase qu'un personnage pourrait dire. »

## Questions à résoudre

- Pourquoi le héros ne demande-t-il pas d'aide ?

## Pour plus tard

- Une idée pour une suite, une nouvelle, un autre livre…

Retour à l'[[Accueil]].
`,
        "Suivi d'écriture.md": `# Suivi d'écriture

**Objectif :** 500 mots par jour · **Date visée pour le premier jet :** JJ/MM/AAAA

| Date | Mots écrits | Remarques |
| --- | --- | --- |
| ${d.court} | 0 | Début du projet |

> Le premier jet n'a pas besoin d'être bon : il a besoin d'exister.

Retour à l'[[Accueil]].
`,
        "Chapitres/Chapitre 1.md": `# Chapitre 1

> **Résumé :** ce qui se passe dans ce chapitre, en deux lignes.
> **Point de vue :** [[Personnage principal]] · **Lieu :** [[Lieu principal]]

---

Commence à écrire ici…
`,
        "Chapitres/Chapitre 2.md": `# Chapitre 2

> **Résumé :** ce qui se passe dans ce chapitre, en deux lignes.
> **Point de vue :** … · **Lieu :** …

---

Suite de l'histoire, après le [[Chapitre 1]].
`,
        "Personnages/Personnage principal.md": `# Personnage principal

## Identité

- **Nom :** …
- **Âge :** …
- **Métier ou occupation :** …

## Apparence

Ce qu'on remarque en premier, sa façon de bouger, de s'habiller.

## Caractère

Qualités, défauts, manies, façon de parler.

## Ce qu'il veut

Son but dans l'histoire (ce qu'il croit vouloir) et son vrai besoin (ce qu'il découvrira).

## Ce dont il a peur

Sa plus grande peur, et le secret qu'il cache.

## Son évolution

Qui il est au [[Chapitre 1]], et qui il sera à la fin.

## Relations

- Avec les autres personnages : alliés, rivaux, famille…
`,
        "Personnages/Modèle de personnage.md": `# Nom du personnage

**Rôle :** allié, rival, mentor… · **Première apparition :** chapitre …

## Identité

- **Âge :** …
- **Métier ou occupation :** …

## Apparence

…

## Caractère

…

## Ce qu'il veut, ce dont il a peur

…

## Relations

- …

---

*Modèle : duplique cette note (Ctrl+D) et renomme la copie (F2) avec le nom du personnage.*
`,
        "Lieux/Lieu principal.md": `# Lieu principal

## Description

Ce qu'on voit, ce qu'on entend, ce qu'on sent en arrivant.

## Ambiance

Le jour, la nuit, selon les saisons.

## Ce qui s'y passe

- Une scène du [[Chapitre 1]]

## Détails à ne pas oublier

- Les noms des rues, des commerces, des habitants…
`,
        "Lieux/Modèle de lieu.md": `# Nom du lieu

## Description

Ce qu'on voit, ce qu'on entend, ce qu'on sent.

## Ambiance

…

## Ce qui s'y passe

- …

---

*Modèle : duplique cette note (Ctrl+D) et renomme la copie (F2) avec le nom du lieu.*
`,
      });
    },
  },

  /* ---------- Carnet de recettes ---------- */
  {
    id: "notes-recettes", group: "notes", name: "Carnet de recettes", lang: "md", icon: TPL_ICONS.cook, color: "#d95550",
    description: "Recettes rangées par catégorie, menu de la semaine et liste de courses",
    open: "Accueil.md",
    files: (v) => notesFiles({
      "Accueil.md": `# ${v.nom}

## Entrées

- [[Velouté de potiron]]

## Plats

- [[Quiche lorraine]]

## Desserts

- [[Gâteau au yaourt]]

## Organisation

- [[Menu de la semaine]] : prévoir les repas
- [[Liste de courses]] : ne rien oublier au magasin

Pour une nouvelle recette, duplique le [[Modèle de recette]] (Ctrl+D), renomme la copie (F2), range-la dans sa catégorie et ajoute un lien ici.
`,
      "Entrées/Velouté de potiron.md": `# Velouté de potiron

**Pour :** 4 personnes · **Préparation :** 15 min · **Cuisson :** 25 min

## Ingrédients

- 1 kg de potiron
- 2 pommes de terre
- 1 oignon
- 1 litre de bouillon de légumes
- 10 cl de crème fraîche
- Sel, poivre

## Étapes

1. Éplucher le potiron et les pommes de terre, puis les couper en cubes.
2. Faire revenir l'oignon émincé dans un filet d'huile.
3. Ajouter les légumes et le bouillon, puis cuire 25 minutes à petit feu.
4. Mixer, ajouter la crème, saler et poivrer.

## Astuces

- Une pincée de muscade ou de cumin relève le goût.

Retour à l'[[Accueil]].
`,
      "Plats/Quiche lorraine.md": `# Quiche lorraine

**Pour :** 6 personnes · **Préparation :** 15 min · **Cuisson :** 40 min

## Ingrédients

- 1 pâte brisée
- 200 g de lardons
- 3 œufs
- 20 cl de crème fraîche
- 20 cl de lait
- Sel, poivre, muscade

## Étapes

1. Préchauffer le four à 180 °C.
2. Étaler la pâte dans un moule et la piquer avec une fourchette.
3. Faire dorer les lardons à la poêle, puis les répartir sur la pâte.
4. Battre les œufs avec la crème et le lait ; saler peu, poivrer, ajouter la muscade.
5. Verser sur les lardons et cuire 40 minutes.

## Astuces

- Servie avec une salade verte, c'est un repas complet.

Retour à l'[[Accueil]].
`,
      "Desserts/Gâteau au yaourt.md": `# Gâteau au yaourt

**Pour :** 6 personnes · **Préparation :** 10 min · **Cuisson :** 35 min

Le pot de yaourt sert de mesure pour tout le reste.

## Ingrédients

- 1 pot de yaourt nature
- 2 pots de sucre
- 3 pots de farine
- 3 œufs
- Un demi-pot d'huile
- 1 sachet de levure chimique

## Étapes

1. Préchauffer le four à 180 °C et beurrer un moule.
2. Mélanger le yaourt, le sucre et les œufs.
3. Ajouter la farine et la levure, puis l'huile.
4. Verser dans le moule et cuire 35 minutes : la lame d'un couteau doit ressortir sèche.

## Astuces

- Un zeste de citron ou des pépites de chocolat, et c'est un autre gâteau.

Retour à l'[[Accueil]].
`,
      "Modèles/Modèle de recette.md": `# Nom de la recette

**Pour :** … personnes · **Préparation :** … min · **Cuisson :** … min

## Ingrédients

- …

## Étapes

1. …

## Astuces

- …

---

*Modèle : duplique cette note (Ctrl+D), renomme la copie (F2) et range-la dans Entrées, Plats ou Desserts.*
`,
      "Menu de la semaine.md": `# Menu de la semaine

| Jour | Midi | Soir |
| --- | --- | --- |
| Lundi | [[Quiche lorraine]] | [[Velouté de potiron]] |
| Mardi |  |  |
| Mercredi |  |  |
| Jeudi |  |  |
| Vendredi |  |  |
| Samedi |  |  |
| Dimanche |  | [[Gâteau au yaourt]] en dessert |

Quand le menu est prêt, reporte les ingrédients dans la [[Liste de courses]].
`,
      "Liste de courses.md": `# Liste de courses

## Fruits et légumes

- [ ] Potiron
- [ ] Pommes de terre
- [ ] Oignons

## Frais

- [ ] Œufs
- [ ] Crème fraîche
- [ ] Lardons
- [ ] Yaourt nature

## Épicerie

- [ ] Farine
- [ ] Sucre
- [ ] Levure chimique

Retour à l'[[Accueil]].
`,
    }),
  },
];
