Unicode true
RequestExecutionLevel user
CRCCheck off
WindowIcon Off
AutoCloseWindow True
Name "My Tools"
Caption "My Tools"

!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define APP_NAME "My Tools"
!define APP_EXE "My Tools.exe"
!define CACHE_DIR "$LOCALAPPDATA\My Tools\app\${VERSION}"
!define CACHE_MARKER "${CACHE_DIR}\.complete"

OutFile "${OUT_FILE}"
SetCompressor zlib

Function .onInit
  ; If the cache is complete, skip the extraction UI and launch silently.
  IfFileExists "${CACHE_DIR}\${APP_EXE}" 0 needExtract
  IfFileExists "${CACHE_MARKER}" cached
  Goto needExtract
cached:
  SetSilent silent
needExtract:
FunctionEnd

Function .onGUIInit
  ; Only show the splash screen when the first extraction is needed.
  IfFileExists "${CACHE_DIR}\${APP_EXE}" 0 showSplash
  IfFileExists "${CACHE_MARKER}" skipSplash
showSplash:
  InitPluginsDir
  File /oname=$PLUGINSDIR\splash.bmp "${SPLASH_IMAGE}"
  BgImage::SetBg $PLUGINSDIR\splash.bmp
  BgImage::Redraw
skipSplash:
FunctionEnd

Section
  HideWindow

  IfFileExists "${CACHE_DIR}\${APP_EXE}" 0 extract
  IfFileExists "${CACHE_MARKER}" launch

extract:
  RMDir /r "${CACHE_DIR}"
  CreateDirectory "${CACHE_DIR}"
  SetOutPath "${CACHE_DIR}"
  File /r "${APP_DIR}\*.*"

  FileOpen $0 "${CACHE_MARKER}" w
  FileWrite $0 "${VERSION}"
  FileClose $0

  BgImage::Destroy

launch:
  SetOutPath "${CACHE_DIR}"
  ; A stray ELECTRON_RUN_AS_NODE env var would turn the app into plain Node.
  System::Call 'Kernel32::SetEnvironmentVariable(t, p)i ("ELECTRON_RUN_AS_NODE", 0).r0'
  ; Keep compatibility with electron-builder portable environment variables.
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "${APP_EXE}").r0'

  ${GetParameters} $R0
  Exec '"${CACHE_DIR}\${APP_EXE}" $R0'
  Quit
SectionEnd
