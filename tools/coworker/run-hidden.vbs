' Web GIS: runs the program named in the arguments with no window and does not wait for it. Used by the
' "Web GIS (keep running)" sign-in task (tools/coworker/watchdog.mjs). A .cmd file is run through cmd.exe.
' With no arguments it does nothing (the installer uses that to check that VBScript works on this computer).
Option Explicit
Dim i, line
If WScript.Arguments.Count = 0 Then WScript.Quit 0
line = ""
For i = 0 To WScript.Arguments.Count - 1
  line = line & """" & WScript.Arguments(i) & """ "
Next
line = Trim(line)
If LCase(Right(WScript.Arguments(0), 4)) = ".cmd" Then line = "cmd.exe /d /c """ & line & """"
CreateObject("WScript.Shell").Run line, 0, False
