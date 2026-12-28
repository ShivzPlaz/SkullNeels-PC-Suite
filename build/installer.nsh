; SkullNeel's PC Suite — NSIS Custom Installer Hooks
; Stops running app and user-mode telemetry helper by image name only (NO /T tree-kill,
; so detached PowerShell updater handoffs stay alive during silent upgrades).
; Never deletes user data under %APPDATA%\SkullNeelsPCSuite or %LOCALAPPDATA%\SkullNeelsPCSuite.

!macro customCheckAppRunning
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "${APP_EXECUTABLE_FILENAME}" /F'
  nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "sn_telemetry.exe" /F'
!macroend
