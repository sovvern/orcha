; Uninstalling also removes the saved sign-in and window settings. An update keeps them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\Orcha"
  ${endIf}
!macroend
