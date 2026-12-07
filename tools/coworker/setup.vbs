' Web GIS: double-click to install or update Web GIS on this laptop (docs/dev/coworker-setup.md). In the team folder it is
' "Install or update Web GIS" (in Install) and "INSTALL Web GIS" (at the top of the team folder; Install, People and Shared store are in its "Other" folder).
' It opens the setup window (setup-window.ps1 in Install) with no black command window, and waits for OneDrive to bring
' that file first if it is not on this laptop yet. No administrator rights.
Option Explicit
Dim fso, sh, here, inst, ps1, i, cmd, rc
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
'Where the install set is: beside this file (it is the set), in "Other\Install" (team folder since 7 Dec 2026, so
' the folder shows just this file; owner), or in "Install" (the earlier layout). A new coworker's OneDrive may not have
' brought either yet: then wait for the current layout.
If fso.FileExists(here & "\installer.mjs") Then
  inst = here
ElseIf fso.FolderExists(here & "\Other\Install") Then
  inst = here & "\Other\Install"
ElseIf fso.FolderExists(here & "\Install") Then
  inst = here & "\Install"
Else
  inst = here & "\Other\Install"
End If
ps1 = inst & "\setup-window.ps1"
For i = 1 To 30
  If fso.FileExists(ps1) Then Exit For
  WScript.Sleep 2000
Next
If Not fso.FileExists(ps1) Then
  MsgBox "OneDrive is still bringing the Web GIS folder to this laptop." & vbCrLf & vbCrLf & _
    "Wait a minute or two (the OneDrive cloud icon in the taskbar shows how far it is), then double-click this again.", _
    vbInformation, "Web GIS"
  WScript.Quit 1
End If
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File """ & ps1 & """ -Source """ & inst & """"
rc = sh.Run(cmd, 0, True)
If rc <> 0 Then
  MsgBox "The Web GIS setup window could not be opened (PowerShell answered " & rc & ")." & vbCrLf & vbCrLf & _
    "Please tell the owner of the app. The details may be in " & sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\WebGIS\private\logs\launcher.log.", _
    vbExclamation, "Web GIS"
  WScript.Quit rc
End If
