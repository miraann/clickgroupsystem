; Extra installer steps for ClickGroup POS Offline (electron-builder NSIS include).

!macro customInstall
  ; Waiter tablets reach this PC on port 4100. Windows often files a
  ; restaurant's Wi-Fi as a "Public" network, so the rule covers every profile,
  ; but only for devices on the same local network.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="ClickGroup POS Offline"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="ClickGroup POS Offline" dir=in action=allow protocol=TCP localport=4100 profile=any remoteip=localsubnet'

  ; The data folder (C:\ProgramData\ClickGroup POS Offline) belongs to the
  ; Windows account that runs the app: the app makes it and locks it to that
  ; account on first start. Folders of older versions were open to every user
  ; (S-1-5-32-545); until the app has locked one (.cg-locked), users may also
  ; change its permissions, so the app can lock it without administrator rights.
  SetShellVarContext all
  IfFileExists "$APPDATA\ClickGroup POS Offline\.cg-locked" cg_data_done
  IfFileExists "$APPDATA\ClickGroup POS Offline\*.*" 0 cg_data_done
  nsExec::Exec 'icacls "$APPDATA\ClickGroup POS Offline" /grant *S-1-5-32-545:(OI)(CI)(M,WDAC) /T /C /Q'
  cg_data_done:
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="ClickGroup POS Offline"'
  ; The data folder is kept on purpose: it holds the restaurant's sales.
!macroend
