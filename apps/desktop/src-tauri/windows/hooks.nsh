; Installer hooks for Vani (Tauri NSIS, `bundle.windows.nsis.installerHooks`).
;
; 0.4.0 renamed the app from "DialTap" to "Vani". The NSIS install folder (%LOCALAPPDATA%\<productName>),
; the uninstall entry and the shortcuts are named after productName, so without this an update from 0.3.0
; would install Vani next to DialTap and leave two copies (two call detectors, two Start menu entries).
; After Vani is installed, remove the old DialTap install silently. A silent uninstall keeps the app
; data in %LOCALAPPDATA%\ai.dialtip.capture, which Vani shares (same identifier): sign-in and settings stay.
;
; An update (the in-app updater runs the installer with /UPDATE) creates no new shortcuts, and the old
; uninstaller removes "DialTap.lnk", so create the Vani shortcuts here first: Start menu always, desktop
; only if the rep had a DialTap one.

!macro NSIS_HOOK_POSTINSTALL
  Push $R0
  Push $R1
  StrCpy $R0 ""
  ReadRegStr $R0 HKCU "Software\${MANUFACTURER}\DialTap" ""
  ${If} $R0 == ""
  ${AndIf} ${FileExists} "$LOCALAPPDATA\DialTap\uninstall.exe"
    StrCpy $R0 "$LOCALAPPDATA\DialTap"
  ${EndIf}
  ${If} $R0 != ""
  ${AndIf} $R0 != $INSTDIR
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}
    ${If} ${FileExists} "$DESKTOP\DialTap.lnk"
    ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
    DetailPrint "Removing the old DialTap app from $R0"
    ExecWait '"$R0\uninstall.exe" /S _?=$R0' $R1
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend
