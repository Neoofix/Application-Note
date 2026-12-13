; Inclus par l'installeur NSIS (tauri.conf.json > bundle.windows.nsis.installerHooks).
; Notes enregistre elle-meme "Ouvrir avec Notes" dans HKCU (src-tauri/src/windows.rs) :
; on retire ces cles quand l'application est desinstallee.
; La liste des extensions doit rester identique a EXTENSIONS dans windows.rs.
; Fichier en UTF-8 avec BOM (accents des messages).

; Outils de programmation (mode IDE) : proposes a la premiere installation.
; Le choix est garde dans HKCU\Software\Neoofix\Notes (OutilsCode) pour ne plus le demander
; aux mises a jour. Ils s'installent aussi plus tard dans Parametres > Programmation.
!macro NOTES_WINGET NAME ID
  DetailPrint "Installation de ${NAME}…"
  nsExec::ExecToLog 'winget install --id ${ID} -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity'
  Pop $1
  ${If} $1 != 0
    DetailPrint "${NAME} : non installé (code $1). Réessaie depuis Notes › Paramètres › Programmation."
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
    ReadRegStr $0 HKCU "Software\Neoofix\Notes" "OutilsCode"
    ${If} $0 == ""
      ${If} ${Cmd} `MessageBox MB_YESNO|MB_ICONQUESTION "Installer aussi les outils de programmation ?$\r$\n$\r$\nNotes devient alors un vrai IDE : le bouton « Exécuter » lance ton code Python, JavaScript, C, C++, C# et Java.$\r$\n$\r$\nTéléchargement d'environ 1 Go avec winget, cela peut prendre plusieurs minutes. Tu pourras aussi les installer plus tard dans Paramètres › Programmation." IDYES`
        WriteRegStr HKCU "Software\Neoofix\Notes" "OutilsCode" "oui"
        !insertmacro NOTES_WINGET "Python" "Python.Python.3.13"
        !insertmacro NOTES_WINGET "Node.js (JavaScript)" "OpenJS.NodeJS.LTS"
        !insertmacro NOTES_WINGET "GCC (C et C++)" "BrechtSanders.WinLibs.POSIX.UCRT"
        !insertmacro NOTES_WINGET ".NET (C#)" "Microsoft.DotNet.SDK.10"
        !insertmacro NOTES_WINGET "Java" "EclipseAdoptium.Temurin.21.JDK"
        DetailPrint "Outils de programmation : terminé."
      ${Else}
        WriteRegStr HKCU "Software\Neoofix\Notes" "OutilsCode" "non"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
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
!macroend
