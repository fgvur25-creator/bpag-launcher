#ifndef MyAppVersion
  #define MyAppVersion "1.3.0"
#endif

[Setup]
AppId={{8D4F6C21-B9A1-4C9E-A553-425041474C41}
AppName=BPAG Launcher
AppVersion={#MyAppVersion}
AppVerName=BPAG Launcher v{#MyAppVersion}
AppPublisher=BPAG
AppPublisherURL=https://github.com/fgvur25-creator/bpag-launcher
AppSupportURL=https://github.com/fgvur25-creator/bpag-launcher/releases
AppUpdatesURL=https://github.com/fgvur25-creator/bpag-launcher/releases
DefaultDirName={autopf}\BPAG Launcher
DisableDirPage=no
DefaultGroupName=BPAG Launcher
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename=BPAG-Launcher-Setup
SetupIconFile=..\assets\bpag-icon.ico
UninstallDisplayIcon={app}\BPAG Launcher.exe
UninstallDisplayName=BPAG Launcher v{#MyAppVersion}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
CloseApplicationsFilter=*.exe
RestartApplications=no
AllowNoIcons=no
VersionInfoVersion={#MyAppVersion}.0
VersionInfoCompany=BPAG
VersionInfoProductName=BPAG Launcher
VersionInfoDescription=BPAG Launcher Installer

[Languages]
Name: "thai"; MessagesFile: "compiler:Languages\Thai.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "สร้างไอคอน BPAG Launcher บนหน้าจอ (Desktop)"; GroupDescription: "ทางลัดและสิทธิ์การใช้งาน:"
Name: "defender"; Description: "เพิ่มข้อยกเว้น Windows Defender ให้ตัวรันเชอร์และ Larp (แนะนำ)"; GroupDescription: "ทางลัดและสิทธิ์การใช้งาน:"

[Dirs]
Name: "{app}"; Permissions: users-modify
Name: "{app}\resources"; Permissions: users-modify
Name: "{app}\resources\app"; Permissions: users-modify
Name: "{app}\resources\Larp"; Permissions: users-modify
Name: "{app}\resources\Larp\data"; Permissions: users-modify
Name: "{app}\resources\Larp\cache"; Permissions: users-modify
Name: "{app}\resources\Larp\logs"; Permissions: users-modify

[Files]
Source: "..\dist\BPAG Launcher\*"; DestDir: "{app}"; Excludes: "resources\Larp\options.ini,resources\Larp\controls.ini"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\dist\BPAG Launcher\resources\Larp\options.ini"; DestDir: "{app}\resources\Larp"; Flags: ignoreversion onlyifdoesntexist
Source: "..\dist\BPAG Launcher\resources\Larp\controls.ini"; DestDir: "{app}\resources\Larp"; Flags: ignoreversion onlyifdoesntexist

[Icons]
Name: "{autoprograms}\BPAG Launcher"; Filename: "{app}\BPAG Launcher.exe"; WorkingDir: "{app}"; AppUserModelID: "com.bpag.launcher"
Name: "{autodesktop}\BPAG Launcher"; Filename: "{app}\BPAG Launcher.exe"; WorkingDir: "{app}"; AppUserModelID: "com.bpag.launcher"; Tasks: desktopicon

[Run]
Filename: "{sys}\icacls.exe"; Parameters: """{app}"" /grant *S-1-5-32-545:(OI)(CI)M /T /Q"; Flags: runhidden waituntilterminated
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command ""try {{ Add-MpPreference -ExclusionPath '{app}', '{app}\resources\Larp' -ErrorAction SilentlyContinue }} catch {{}}"""; Tasks: defender; Flags: runhidden waituntilterminated
Filename: "{app}\BPAG Launcher.exe"; Description: "{cm:LaunchProgram,BPAG Launcher}"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallDelete]
Type: filesandordirs; Name: "{app}\resources\app"
Type: filesandordirs; Name: "{app}\locales"
