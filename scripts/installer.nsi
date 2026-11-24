Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "${PAYLOAD_INCLUDE}"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FreeRebuildLocal"
Name "Flyme 本地版"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Free-Rebuild"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
BrandingText "Flyme · 本地版"
VIProductVersion "${PRODUCT_VERSION}.0"
VIAddVersionKey "ProductName" "Flyme 本地版"
VIAddVersionKey "FileDescription" "Flyme 当前用户安装程序"
VIAddVersionKey "ProductVersion" "${PRODUCT_VERSION}"
VIAddVersionKey "FileVersion" "${PRODUCT_VERSION}.0"
VIAddVersionKey "LegalCopyright" "本地行为重建，非原厂源码"
!define MUI_LICENSEPAGE_TEXT_TOP "请阅读测试版来源、安装范围和数据保留说明。"
!define MUI_LICENSEPAGE_BUTTON "继续"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${NOTICE_FILE}"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Var PreviousHash
Var OwnedLocation
Var HelperExit
Var HelperError
Var ErrorHandle
Var Transaction

!macro HelperEnvironment
  System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", w "1")'
  System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_OPTIONS", p 0)'
  System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_PATH", p 0)'
  System::Call 'kernel32::SetEnvironmentVariableW(w "FREE_REBUILD_INSTALLER_ERROR", w "$PLUGINSDIR\installer-error.txt")'
  System::Call 'kernel32::SetEnvironmentVariableW(w "FREE_REBUILD_INSTALLER_TRANSACTION", p 0)'
  System::Call 'kernel32::SetEnvironmentVariableW(w "FREE_REBUILD_INSTALLER_TRANSACTION_FILE", w "$PLUGINSDIR\transaction-path.txt")'
!macroend

!macro LoadTransaction
  FileOpen $ErrorHandle "$PLUGINSDIR\transaction-path.txt" r
  FileReadUTF16LE $ErrorHandle $Transaction
  FileClose $ErrorHandle
  ${If} $Transaction == ""
    !insertmacro HelperFailure "无法读取事务备份位置，请保留错误信息。"
  ${EndIf}
  System::Call 'kernel32::SetEnvironmentVariableW(w "FREE_REBUILD_INSTALLER_TRANSACTION", w "$Transaction")'
!macroend

!macro CleanupUninstallTransaction
  StrCpy $0 "$TEMP\Free-Rebuild-installer-backups\transaction-"
  StrLen $1 $0
  StrCpy $2 $Transaction $1
  ${If} $2 == $0
    RMDir /r "$Transaction"
  ${EndIf}
!macroend

!macro CheckInstallMetadata
  IfErrors install_metadata_failed
!macroend

!macro HelperFailure PREFIX
  StrCpy $HelperError "安装安全检查或文件操作失败，未删除用户数据。"
  IfFileExists "$PLUGINSDIR\installer-error.txt" 0 +4
    FileOpen $ErrorHandle "$PLUGINSDIR\installer-error.txt" r
    FileReadUTF16LE $ErrorHandle $HelperError
    FileClose $ErrorHandle
  MessageBox MB_OK|MB_ICONSTOP "${PREFIX}$\r$\n$HelperError" /SD IDOK
  ${If} $HelperExit == 23
    SetErrorLevel 23
  ${Else}
    SetErrorLevel 1
  ${EndIf}
  Quit
!macroend

Section "安装"
  SetShellVarContext current
  ReadRegStr $OwnedLocation HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ReadRegStr $PreviousHash HKCU "${UNINSTALL_KEY}" "PayloadManifestSha256"
  ${If} $OwnedLocation != ""
  ${AndIf} $OwnedLocation != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "已有其他目录的当前用户安装：$OwnedLocation。请先使用该目录的卸载程序；本次不会覆盖其登记或数据。" /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  ; Released restart updaters launch this setup with /S and keep FLYME_UPDATE_PLAN.
  ; Give the user a visible installation status while the old window is closed.
  ReadEnvStr $0 "FLYME_UPDATE_PLAN"
  ${If} ${Silent}
  ${AndIf} $0 != ""
    Banner::show /set 76 "正在安装 Flyme ${PRODUCT_VERSION}，完成后会自动打开。" /set 1030 "如果重新打开了旧版，请退出旧版和托盘。" "Flyme 正在更新"
    Banner::getWindow
    Pop $0
    ShowWindow $0 ${SW_SHOWNOACTIVATE}
  ${EndIf}
  InitPluginsDir
  !insertmacro PayloadFiles "$PLUGINSDIR\payload"
  ClearErrors
  WriteUninstaller "$PLUGINSDIR\payload\Uninstall.exe"
  ${If} ${Errors}
    !insertmacro HelperFailure "无法生成卸载程序，安装目录未改动。"
  ${EndIf}
  !insertmacro HelperEnvironment
  ExecWait '"$PLUGINSDIR\payload\Free-Rebuild.exe" "$PLUGINSDIR\payload\_installer\manage.cjs" install "$PLUGINSDIR\payload" "$INSTDIR" "$PreviousHash" "${MANIFEST_SHA256}"' $HelperExit
  ${If} $HelperExit != 0
    !insertmacro HelperFailure "安装已停止。"
  ${EndIf}
  !insertmacro LoadTransaction
  SetOutPath "$INSTDIR"
  ClearErrors
  CreateDirectory "$SMPROGRAMS\Flyme"
  !insertmacro CheckInstallMetadata
  CreateShortcut "$SMPROGRAMS\Flyme\Flyme.lnk" "$INSTDIR\Free-Rebuild.exe"
  !insertmacro CheckInstallMetadata
  CreateShortcut "$SMPROGRAMS\Flyme\卸载 Flyme.lnk" "$INSTDIR\Uninstall.exe"
  !insertmacro CheckInstallMetadata
  CreateShortcut "$DESKTOP\Flyme.lnk" "$INSTDIR\Free-Rebuild.exe"
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Flyme 本地版"
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Flyme 本地项目"
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Free-Rebuild.exe"
  !insertmacro CheckInstallMetadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "PayloadManifestSha256" "${MANIFEST_SHA256}"
  !insertmacro CheckInstallMetadata
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  !insertmacro CheckInstallMetadata
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  !insertmacro CheckInstallMetadata
  ExecWait '"$PLUGINSDIR\payload\Free-Rebuild.exe" "$PLUGINSDIR\payload\_installer\manage.cjs" finalize "$INSTDIR"' $HelperExit
  ${If} $HelperExit != 0
    !insertmacro HelperFailure "程序已安装，但临时事务清理失败。请保留错误信息。"
  ${EndIf}
  Goto install_done
  install_metadata_failed:
    ExecWait '"$PLUGINSDIR\payload\Free-Rebuild.exe" "$PLUGINSDIR\payload\_installer\manage.cjs" rollback "$INSTDIR"' $HelperExit
    ${If} $HelperExit == 0
      MessageBox MB_OK|MB_ICONSTOP "快捷方式或安装登记写入失败，程序和原安装登记已恢复，可关闭占用后重试。用户数据未改动。" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
    !insertmacro HelperFailure "安装登记失败，且未能完整恢复；请保留事务备份并检查错误。"
  install_done:
    ReadEnvStr $0 "FLYME_UPDATE_PLAN"
    ${If} ${Silent}
    ${AndIf} $0 != ""
      Banner::destroy
    ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $OwnedLocation HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ReadRegStr $PreviousHash HKCU "${UNINSTALL_KEY}" "PayloadManifestSha256"
  ${If} $OwnedLocation != $INSTDIR
  ${OrIf} $PreviousHash != "${MANIFEST_SHA256}"
    MessageBox MB_OK|MB_ICONSTOP "此卸载器与当前用户安装登记不匹配，未改动程序或用户数据。" /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  InitPluginsDir
  !insertmacro HelperEnvironment
  ExecWait '"$INSTDIR\Free-Rebuild.exe" "$INSTDIR\_installer\manage.cjs" begin-uninstall "$INSTDIR" "${MANIFEST_SHA256}"' $HelperExit
  ${If} $HelperExit != 0
    !insertmacro HelperFailure "卸载已停止。"
  ${EndIf}
  !insertmacro LoadTransaction
  ClearErrors
  !insertmacro RemovePayload
  ExecWait '"$Transaction\files\Free-Rebuild.exe" "$Transaction\files\_installer\manage.cjs" commit-uninstall "$INSTDIR" "${MANIFEST_SHA256}"' $HelperExit
  ${If} $HelperExit != 0
    !insertmacro HelperFailure "卸载登记清理失败，已尝试恢复程序及原登记。"
  ${EndIf}
  !insertmacro RemoveEmptyDirectories
  !insertmacro CleanupUninstallTransaction
  MessageBox MB_OK|MB_ICONINFORMATION "程序已卸载。原 data 目录及其他用户文件已保留；其中的配置、登录会话和加密凭据不会被删除。" /SD IDOK
  Goto uninstall_done
  uninstall_rollback:
    ExecWait '"$Transaction\files\Free-Rebuild.exe" "$Transaction\files\_installer\manage.cjs" rollback "$INSTDIR"' $HelperExit
    ${If} $HelperExit == 0
      MessageBox MB_OK|MB_ICONSTOP "部分程序文件无法删除，程序和安装登记已恢复。用户数据已保留，请正常退出占用程序后重试。" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
    !insertmacro HelperFailure "文件卸载失败，且未能完整恢复；请保留事务备份并检查错误。"
  uninstall_done:
SectionEnd
