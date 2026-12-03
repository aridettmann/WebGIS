' Web GIS on the owner's laptop: opens the live app of this repo with no black window (owner, 3 Dec 2026: "make it so
' that is how I interact with it as well"). The "Web GIS" shortcuts made by tools\owner-shortcuts.ps1 run this.
' Already running on port 8800: opens it in its own Edge app window (the default browser if Edge is missing).
' Not running: shows the "Starting Web GIS" page at once (tools\coworker\starting.html, which opens the app by itself
' when it answers) and runs "Start Web GIS.cmd" hidden (WEBGIS_NOBROWSER=1, WEBGIS_HIDDEN=1: it never waits for a key).
' If it does not start, a message window says where the reason is (logs\server.err.log). For tests: WEBGIS_PORT another
' port (as Start Web GIS.cmd), WEBGIS_NO_WINDOW=1 opens no window.
Option Explicit
Dim fso, sh, repo, port, url, rc, splash
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
repo = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
port = sh.ExpandEnvironmentStrings("%WEBGIS_PORT%")
If port = "%WEBGIS_PORT%" Or port = "" Then port = "8800"
url = "http://127.0.0.1:" & port & "/"

Function Answers()
  Dim x
  Answers = False
  On Error Resume Next
  Set x = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  x.setTimeouts 2000, 2000, 4000, 4000
  x.Open "GET", url & "api/health", False
  x.Send
  If Err.Number = 0 Then Answers = (x.Status = 200)
  On Error GoTo 0
End Function

Function EdgePath()
  Dim tries, t
  EdgePath = ""
  tries = Array(sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%"), sh.ExpandEnvironmentStrings("%ProgramFiles%"), sh.ExpandEnvironmentStrings("%LOCALAPPDATA%"))
  For Each t In tries
    If fso.FileExists(t & "\Microsoft\Edge\Application\msedge.exe") Then
      EdgePath = t & "\Microsoft\Edge\Application\msedge.exe"
      Exit Function
    End If
  Next
End Function

Sub OpenApp(target)
  Dim edge
  If sh.ExpandEnvironmentStrings("%WEBGIS_NO_WINDOW%") = "1" Then Exit Sub ' tests
  edge = EdgePath()
  If edge <> "" Then
    sh.Run """" & edge & """ --app=" & target, 1, False
  Else
    sh.Run "explorer.exe """ & target & """", 1, False
  End If
End Sub

If Answers() Then
  OpenApp url
  WScript.Quit 0
End If
splash = repo & "\tools\coworker\starting.html"
If fso.FileExists(splash) Then OpenApp "file:///" & Replace(Replace(splash, "\", "/"), " ", "%20") & "#" & port
sh.Environment("Process")("WEBGIS_NOBROWSER") = "1"
sh.Environment("Process")("WEBGIS_HIDDEN") = "1"
rc = sh.Run("cmd.exe /d /c """"" & repo & "\Start Web GIS.cmd""""", 0, True)
If rc <> 0 Then
  MsgBox "Web GIS did not start." & vbCrLf & vbCrLf & "The reason should be in " & repo & "\logs\server.err.log", vbExclamation, "Web GIS"
ElseIf Not fso.FileExists(splash) Then
  OpenApp url
End If
