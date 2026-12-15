' Start BiliPC without a console window. Uses whichever Python 3.10+ is on PATH;
' no machine-specific Python path is hard-coded (that only worked on the author's PC).
Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
serverPath = scriptDir & "\server.py"

If Not fso.FileExists(serverPath) Then
    MsgBox "server.py was not found next to this script: " & serverPath, 16, "BiliPC"
    WScript.Quit 1
End If

WshShell.CurrentDirectory = scriptDir
On Error Resume Next

' Prefer the Python Launcher (pyw/py) when present, then pythonw/python from PATH.
WshShell.Run "pyw -3 """ & serverPath & """", 0, False
If Err.Number = 0 Then WScript.Quit 0
Err.Clear
WshShell.Run "pythonw """ & serverPath & """", 0, False
If Err.Number = 0 Then WScript.Quit 0
Err.Clear
WshShell.Run "python """ & serverPath & """", 0, False
If Err.Number = 0 Then WScript.Quit 0
Err.Clear
WshShell.Run "py -3 """ & serverPath & """", 0, False
If Err.Number = 0 Then WScript.Quit 0

MsgBox "Python 3.10+ was not found on PATH." & vbCrLf & _
       "Install Python from https://www.python.org/downloads/ and enable 'Add python.exe to PATH'.", _
       16, "BiliPC"
WScript.Quit 1
