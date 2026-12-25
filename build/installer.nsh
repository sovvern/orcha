; The installer leaves a copy of itself for automatic updates, which Orcha does not have.
!macro customInstall
  RMDir /r "$LOCALAPPDATA\orcha-map-updater"
!macroend

; Uninstalling also removes the saved sign-in and window settings. An update keeps them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\Orcha"
  ${endIf}
!macroend
