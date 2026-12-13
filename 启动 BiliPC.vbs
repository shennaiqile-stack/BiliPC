Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
pyExe = "C:\Users\19075\AppData\Local\Python\bin\pythonw.exe"
If Not fso.FileExists(pyExe) Then
    pyExe = "C:\Users\19075\AppData\Local\Python\bin\python.exe"
End If
WshShell.CurrentDirectory = scriptDir
WshShell.Run """" & pyExe & """ """ & scriptDir & "\server.py""", 0, False
