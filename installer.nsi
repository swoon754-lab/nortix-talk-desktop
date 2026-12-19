; Nortix Talk+ — Windows installer (built on Linux with makensis, no Wine)
; Defines from the command line:
;   OUTFILE  output .exe
;   SRC64    path to win-unpacked (x64)
;   SRC32    path to win-ia32-unpacked (optional, Windows 7 build)
;   TITLE    edition label, e.g. "Windows 10 / 11"
;   NEEDWIN10 1 = refuse on Windows older than 10

Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
ManifestDPIAware true
RequestExecutionLevel user

!addplugindir /x86-unicode "${RES}/plugins/x86-unicode"

!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"

!define APPNAME   "Nortix Talk+"
!define APPID     "app.nortix.talk"
!define EXENAME   "NortixTalkPlus.exe"
!define VERSION   "3.0.22"
!define UNKEY     "Software\Microsoft\Windows\CurrentVersion\Uninstall\NortixTalkPlus"

Name "${APPNAME}"
Caption "${APPNAME} ${VERSION} — ${TITLE}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Nortix Talk+"
InstallDirRegKey HKCU "Software\Nortix\NortixTalkPlus" "InstallDir"
BrandingText "Nortix Talk+ ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "CompanyName" "Nortix"
VIAddVersionKey "FileDescription" "${APPNAME} installer (${TITLE})"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "© Nortix"

!define MUI_ICON   "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXENAME}"
!define MUI_FINISHPAGE_RUN_TEXT "Запустити Nortix Talk+"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Ukrainian"
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  !ifdef NEEDWIN10
    ${IfNot} ${AtLeastWin10}
      MessageBox MB_ICONSTOP "Ця версія потрібна для Windows 10 / 11.$\r$\nДля Windows 7 / 8 використайте файл «Nortix Talk+ windows 7»."
      Abort
    ${EndIf}
  !endif
  !ifndef SRC32
    ${IfNot} ${RunningX64}
      MessageBox MB_ICONSTOP "Потрібна 64-бітна Windows.$\r$\nДля 32-бітної системи використайте файл «Nortix Talk+ windows 7» (він підтримує 32 і 64 біти)."
      Abort
    ${EndIf}
  !endif
FunctionEnd

Section "Install"
  ; close a running copy so its files can be replaced
  nsExec::Exec 'taskkill /F /T /IM ${EXENAME}'
  Sleep 500

  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"

  !ifdef SRC32
    ${If} ${RunningX64}
      File /r "${SRC64}\*.*"
    ${Else}
      File /r "${SRC32}\*.*"
    ${EndIf}
  !else
    File /r "${SRC64}\*.*"
  !endif

  WriteUninstaller "$INSTDIR\Uninstall Nortix Talk+.exe"

  ; shortcuts (with AppUserModelID so Windows notifications work)
  CreateShortCut "$DESKTOP\Nortix Talk+.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  WinShell::SetLnkAUMI "$DESKTOP\Nortix Talk+.lnk" "${APPID}"
  CreateDirectory "$SMPROGRAMS\Nortix Talk+"
  CreateShortCut "$SMPROGRAMS\Nortix Talk+\Nortix Talk+.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  WinShell::SetLnkAUMI "$SMPROGRAMS\Nortix Talk+\Nortix Talk+.lnk" "${APPID}"
  CreateShortCut "$SMPROGRAMS\Nortix Talk+\Видалити Nortix Talk+.lnk" "$INSTDIR\Uninstall Nortix Talk+.exe"

  ; Apps & Features entry
  WriteRegStr HKCU "Software\Nortix\NortixTalkPlus" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Nortix"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXENAME}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall Nortix Talk+.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /T /IM ${EXENAME}'
  Sleep 500
  Delete "$DESKTOP\Nortix Talk+.lnk"
  RMDir /r "$SMPROGRAMS\Nortix Talk+"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\Nortix\NortixTalkPlus"
  ; chats & keys in %APPDATA%\Nortix Talk+ are kept on purpose
SectionEnd
