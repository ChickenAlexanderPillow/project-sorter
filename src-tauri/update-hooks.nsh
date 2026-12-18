; Tauri's existing /S /R /UPDATE callers also need to wait for files to unlock.
!macro PepperCheckFile name
    IfFileExists "$INSTDIR\${name}" 0 +4
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${name}", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r0'
    IntCmp $0 -1 pepper_wait
    System::Call 'kernel32::CloseHandle(p r0)'
!macroend

!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
    Push $0
    Push $1
    ClearErrors
    ${GetOptions} $CMDLINE "/HANDOFF" $1
    ${IfNot} ${Errors}
      Rename "$EXEDIR\Pepper.pending" "$EXEDIR\Pepper.ready"
      ${If} ${Errors}
        Abort "Pepper is no longer waiting for this update."
      ${EndIf}
    ${EndIf}
    ClearErrors
    StrCpy $1 300
    pepper_check:
      !insertmacro PepperCheckFile "${MAINBINARYNAME}.exe"
      !insertmacro PepperCheckFile "resources\approvals\RenderPool.exe"
      !insertmacro PepperCheckFile "resources\approvals\node.exe"
      !insertmacro PepperCheckFile "resources\approvals\ffmpeg.exe"
      !insertmacro PepperCheckFile "resources\media-tools\ffprobe.exe"
      Goto pepper_ready
    pepper_wait:
      Sleep 200
      IntOp $1 $1 - 1
      IntCmp $1 0 0 0 pepper_check
      MessageBox MB_OK|MB_ICONEXCLAMATION "Pepper files are still in use. Close Pepper and try the update again."
      Abort
    pepper_ready:
    Pop $1
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Older clients pass /R and Tauri restarts them in .onInstSuccess.
  ${If} $UpdateMode = 1
    Push $0
    ClearErrors
    ${GetOptions} $CMDLINE "/HANDOFF" $0
    ${IfNot} ${Errors}
      ClearErrors
      Exec '"$INSTDIR\${MAINBINARYNAME}.exe"'
      ${If} ${Errors}
        MessageBox MB_OK|MB_ICONEXCLAMATION "Pepper was updated. Open Pepper from the Start menu to continue."
      ${EndIf}
    ${EndIf}
    ClearErrors
    Pop $0
  ${EndIf}
!macroend
