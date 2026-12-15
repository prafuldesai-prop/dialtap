; Installer hooks for Vani (Tauri NSIS, `bundle.windows.nsis.installerHooks`).
;
; The app was "DialTip" (office build, 0.2.x), then "DialTap" (0.3.0), and is "Vani" since 0.4.0.
; The NSIS install folder (%LOCALAPPDATA%\<productName>), the uninstall entry and the shortcuts are named
; after productName, so without this an update from an older build would install Vani next to it and
; leave two copies (two call detectors, two Start menu entries). After Vani is installed, remove any old
; DialTip or DialTap install silently. A silent uninstall keeps the app data in
; %LOCALAPPDATA%\ai.dialtip.capture, which all three share (same identifier).
;
; An update (the in-app updater runs the installer with /UPDATE) creates no new shortcuts, and the old
; uninstaller removes its own .lnk, so create the Vani shortcuts first: Start menu always, desktop only
; if the rep had one for the old app.

!macro VANI_REMOVE_OLD OLDNAME
  StrCpy $R0 ""
  ReadRegStr $R0 HKCU "Software\${MANUFACTURER}\${OLDNAME}" ""
  ${If} $R0 == ""
  ${AndIf} ${FileExists} "$LOCALAPPDATA\${OLDNAME}\uninstall.exe"
    StrCpy $R0 "$LOCALAPPDATA\${OLDNAME}"
  ${EndIf}
  ${If} $R0 != ""
  ${AndIf} $R0 != $INSTDIR
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}
    ${If} ${FileExists} "$DESKTOP\${OLDNAME}.lnk"
    ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
    DetailPrint "Removing the old ${OLDNAME} app from $R0"
    ExecWait '"$R0\uninstall.exe" /S _?=$R0' $R1
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $R0
  Push $R1
  !insertmacro VANI_REMOVE_OLD "DialTap"
  !insertmacro VANI_REMOVE_OLD "DialTip"
  Pop $R1
  Pop $R0
!macroend
