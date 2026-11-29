; E.D.I.T.H 2.0 — per-user installer.
;
; Deliberately per-user (PrivilegesRequired=lowest): no administrator prompt to
; install, no files in Program Files, and the per-user data directory stays
; writable by the app. The only elevation is the OPTIONAL firewall task, which
; has an obvious reason attached to it and can be declined.
;
; The app itself performs Playwright's browser download on first run rather
; than bundling several hundred megabytes that most users never use.

#define MyAppName "E.D.I.T.H"
; The release workflow passes the tag's version: ISCC.exe /DMyAppVersion=2.0.1
; A plain local build falls back to the version below.
#ifndef MyAppVersion
  #define MyAppVersion "2.0"
#endif
#define MyAppPublisher "FatihMakes"
#define MyAppExeName "EDITH.exe"

[Setup]
AppId={{6E1C2A54-8A0E-4D7B-9F3A-2B7C1D5E9A10}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\EDITH
DefaultGroupName=E.D.I.T.H
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=EDITH-Setup-{#MyAppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#MyAppExeName}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"
Name: "firewall"; Description: "Allow the phone dashboard through Windows Firewall (recommended, asks once)"; GroupDescription: "Network:"
Name: "autostart"; Description: "Start E.D.I.T.H when I sign in"; GroupDescription: "Startup:"

[Files]
Source: "..\dist\EDITH\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\E.D.I.T.H"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall E.D.I.T.H"; Filename: "{uninstallexe}"
Name: "{autodesktop}\E.D.I.T.H"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; \
    ValueType: string; ValueName: "EDITH"; ValueData: """{app}\{#MyAppExeName}"""; \
    Flags: uninsdeletevalue; Tasks: autostart

[Run]
; One-time firewall rule for the dashboard ports, replacing the runtime UAC
; prompts the app used to cause. Declining the task simply skips this line.
Filename: "{sys}\netsh.exe"; \
    Parameters: "advfirewall firewall add rule name=""EDITH Dashboard"" protocol=TCP dir=in localport=8000,8001 action=allow"; \
    Flags: runhidden; Tasks: firewall; StatusMsg: "Allowing the dashboard through the firewall..."
Filename: "{app}\{#MyAppExeName}"; Description: "Launch E.D.I.T.H"; \
    Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\netsh.exe"; \
    Parameters: "advfirewall firewall delete rule name=""EDITH Dashboard"""; \
    Flags: runhidden
