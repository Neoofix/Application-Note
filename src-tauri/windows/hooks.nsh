; Inclus par l'installeur NSIS (tauri.conf.json > bundle.windows.nsis.installerHooks).
; Notes enregistre elle-meme "Ouvrir avec Notes" dans HKCU (src-tauri/src/windows.rs) :
; on retire ces cles quand l'application est desinstallee.
; La liste des extensions doit rester identique a EXTENSIONS dans windows.rs.
; Fichier en UTF-8 avec BOM (accents des messages).

; Page « Programmation » : a la premiere installation (-setup.exe, pas en mode /P des mises a jour),
; on demande quels langages installer. Le choix est ecrit dans HKCU\Software\Neoofix\Notes :
;   Langages         = "fait" (la question n'est plus posee)
;   OutilsAInstaller = "python,node,gcc,dotnet,java,go,minecraft" (Notes les installe au lancement,
;                      avec la progression dans sa console, puis efface la valeur)
; Ils s'installent aussi plus tard dans Notes > Parametres > Programmation.
!include LogicLib.nsh
!include nsDialogs.nsh

!macro NOTES_CASE VAR TEXT Y
  ${NSD_CreateCheckbox} 12u ${Y}u 100% 12u "${TEXT}"
  Pop ${VAR}
!macroend

!macro NOTES_SI_COCHE VAR ID
  ${NSD_GetState} ${VAR} $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $1 "$1${ID},"
  ${EndIf}
!macroend

; Page inseree entre l'installation des fichiers et la page de fin.
!macro NSIS_HOOK_PREFINISHPAGE
  Var NotesLgPython
  Var NotesLgNode
  Var NotesLgGcc
  Var NotesLgDotnet
  Var NotesLgJava
  Var NotesLgGo
  Var NotesLgMinecraft

  Page custom NotesLangagesPage NotesLangagesLeave

  Function NotesLangagesPage
    ${If} $PassiveMode = 1
      Abort
    ${EndIf}
    ${If} ${Silent}
      Abort
    ${EndIf}
    ReadRegStr $0 HKCU "Software\Neoofix\Notes" "Langages"
    ${If} $0 != ""
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Programmation" "Quels langages veux-tu utiliser dans Notes ?"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 26u "Coche les langages que tu veux programmer : Notes installera leurs outils (compilateur, interpréteur) à son premier lancement, pour que le bouton « Exécuter » marche. Tu peux ne rien cocher et le faire plus tard dans Paramètres › Programmation."
    Pop $0
    !insertmacro NOTES_CASE $NotesLgPython "Python" 30
    !insertmacro NOTES_CASE $NotesLgNode "JavaScript et TypeScript  (Node.js)" 44
    !insertmacro NOTES_CASE $NotesLgGcc "C et C++  (GCC)" 58
    !insertmacro NOTES_CASE $NotesLgDotnet "C#  (.NET)" 72
    !insertmacro NOTES_CASE $NotesLgJava "Java" 86
    !insertmacro NOTES_CASE $NotesLgGo "Go" 100
    !insertmacro NOTES_CASE $NotesLgMinecraft "Plugins Minecraft  (Java + Maven + extension officielle)" 114
    ${NSD_CreateLabel} 0 130u 100% 12u "Téléchargement avec winget (le gestionnaire de Windows) : de 30 Mo à 300 Mo par langage."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function NotesLangagesLeave
    StrCpy $1 ""
    !insertmacro NOTES_SI_COCHE $NotesLgPython "python"
    !insertmacro NOTES_SI_COCHE $NotesLgNode "node"
    !insertmacro NOTES_SI_COCHE $NotesLgGcc "gcc"
    !insertmacro NOTES_SI_COCHE $NotesLgDotnet "dotnet"
    !insertmacro NOTES_SI_COCHE $NotesLgJava "java"
    !insertmacro NOTES_SI_COCHE $NotesLgGo "go"
    !insertmacro NOTES_SI_COCHE $NotesLgMinecraft "minecraft"
    WriteRegStr HKCU "Software\Neoofix\Notes" "Langages" "fait"
    ${If} $1 != ""
      WriteRegStr HKCU "Software\Neoofix\Notes" "OutilsAInstaller" $1
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Neoofix\Notes"
  DeleteRegKey HKCU "Software\Classes\Neoofix.Notes"
  DeleteRegKey HKCU "Software\Classes\Applications\Notes.exe"
  DeleteRegValue HKCU "Software\Classes\.txt\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.text\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.log\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.json\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.jsonc\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.csv\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.tsv\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.ini\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.cfg\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.conf\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.xml\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.yml\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.yaml\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.toml\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.js\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.mjs\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.cjs\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.jsx\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.ts\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.tsx\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.css\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.scss\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.less\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.html\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.htm\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.vue\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.svelte\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.py\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.rs\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.java\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.kt\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.c\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.cpp\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.h\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.hpp\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.cs\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.go\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.php\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.rb\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.lua\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.swift\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.dart\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.bat\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.cmd\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.ps1\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.sh\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.sql\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.srt\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.nfo\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.properties\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.env\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.rtf\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.docx\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.docm\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.doc\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.xlsx\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.xlsm\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.xls\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.pptx\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.pptm\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.notes-verrou\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.odt\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.ods\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.odp\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.epub\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.ppt\OpenWithProgids" "Neoofix.Notes"
  DeleteRegValue HKCU "Software\Classes\.svg\OpenWithProgids" "Neoofix.Notes"
!macroend
