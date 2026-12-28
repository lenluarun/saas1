; Per-user preview and licensed desktop installer. No script host or administrator rights required.
; Keep the signed channel's shortcut, version history and updater independent.
#ifdef OgdDesktop
  #define InstallRoot "{localappdata}\Programs\Lenlu Groups\Lenlu BM"
  #define Shortcut "{userprograms}\Lenlu BM"
  #define StartupCheck "--verify-ogd"
#else
  #define StartupCheck "--verify-install"
#ifdef TestRoot
  #define InstallRoot TestRoot + "\program"
  #define Shortcut TestRoot + "\Lenlu BM (Preview)"
#else
 #ifdef LocalStage
  #define InstallRoot "{localappdata}\Programs\Lenlu Groups\Lenlu BM Local Test"
  #define Shortcut "{userprograms}\Lenlu BM (Local Test)"
 #else
  #define InstallRoot "{localappdata}\Programs\Lenlu Groups\Lenlu BM Preview"
  #define Shortcut "{userprograms}\Lenlu BM (Preview)"
 #endif
#endif
#endif

[Setup]
#ifdef OgdDesktop
AppId=LenluBMDesktop
AppName=Lenlu BM
OutputBaseFilename={#OutputName}
SetupMutex=LenluBMDesktopSetup
#else
#ifdef LocalStage
AppName=Lenlu BM (Local Test)
#else
AppName=Lenlu BM (Preview)
#endif
OutputBaseFilename=Lenlu-BM-Windows-x64-Setup
SetupMutex=LenluBMPreviewSetup
#endif
AppVersion={#Version}
VersionInfoVersion={#Version}.0
AppPublisher=Lenlu Groups
SetupIconFile={#Icon}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
#ifndef OgdDesktop
#ifdef TestRoot
AppId=LenluBMPreviewTest
CreateUninstallRegKey=no
#else
 #ifdef LocalStage
AppId=LenluBMLocalTest
 #else
AppId=LenluBMPreview
 #endif
#endif
#endif
DefaultDirName={#InstallRoot}
UsePreviousAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
WizardStyle=modern
LicenseFile={#Runtime}\terms.txt
UninstallDisplayIcon={app}\LenluBM.ico
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=no

[Files]
Source: "{#Runtime}\*"; Excludes: "*.ps1"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "{#Icon}"; DestDir: "{app}"; DestName: "LenluBM.ico"; Flags: ignoreversion

#ifdef OgdDesktop
[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked
#endif

[Icons]
#ifdef OgdDesktop
Name: "{userprograms}\Lenlu BM (Private Sheets)"; Filename: "{app}\LenluBM.exe"; Parameters: "--private-sheets"; WorkingDir: "{app}"; IconFilename: "{app}\LenluBM.ico"
Name: "{userdesktop}\Lenlu BM"; Filename: "{app}\LenluBM.exe"; WorkingDir: "{app}"; IconFilename: "{app}\LenluBM.ico"; Tasks: desktopicon
#endif
Name: "{#Shortcut}"; Filename: "{app}\LenluBM.exe"; WorkingDir: "{app}"; IconFilename: "{app}\LenluBM.ico"

[Run]
Filename: "{app}\LenluBM.exe"; WorkingDir: "{app}"; Description: "Open Lenlu BM and sign in"; Flags: postinstall nowait skipifsilent

[Code]
function InitializeSetup(): Boolean;
begin
  { Unattended installation also requires explicit acceptance of these exact terms. }
  Result := not WizardSilent or
    (ExpandConstant('{param:AcceptLicense|}') = '{#LicenseHash}');
  if not Result then
    Log('Open Setup to review and accept the Lenlu BM license.');
end;

{ Match the published version scheme, e.g. 1.9.9 -> 199, 2.0.0 -> 200. }
function VersionCode(Value: String): Integer;
var
  N: Integer;
begin
  Result := -1;
  N := Length(Value);
  if (N < 5) or (Value[N - 3] <> '.') or (Value[N - 1] <> '.') then Exit;
  Delete(Value, N - 1, 1);
  Delete(Value, N - 3, 1);
  Result := StrToIntDef(Value, -1);
end;

{ Run the packaged Qt application before changing any existing installation.
  ExtractTemporaryFiles retains the destination path beneath Setup's temp folder. }
function VerifyWorkspace(): String;
var
  ExitCode: Integer;
  Stage: String;
begin
  Result := 'Cannot unpack the Lenlu BM package.';
  Stage := ExpandConstant('{tmp}') + '\{app}';
  try
    ExtractTemporaryFiles('{app}\*');
  except
    Result := GetExceptionMessage;
    Exit;
  end;
  if not Exec(Stage + '\LenluBM.exe', '{#StartupCheck}', Stage,
      SW_HIDE, ewWaitUntilTerminated, ExitCode) then begin
    Result := 'Windows could not start Lenlu BM. ' + SysErrorMessage(ExitCode);
    Exit;
  end;
#ifdef TestRoot
  if FileExists('{#TestRoot}\simulate-failure') then ExitCode := 1;
#endif
  if ExitCode <> 0 then
    Result := 'Lenlu BM failed its startup check. Setup cannot continue.'
  else begin
    Log('Lenlu BM passed the startup check.');
    Result := '';
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Previous: AnsiString;
  OldVersion: Integer;
begin
  Result := '';
  if CompareText(ExpandConstant('{app}'), ExpandConstant('{#InstallRoot}')) <> 0 then
    Result := 'Use the default Lenlu BM installation folder.'
  else if FileExists(ExpandConstant('{app}\version.txt')) then begin
    OldVersion := -1;
    if LoadStringFromFile(ExpandConstant('{app}\version.txt'), Previous) then
      OldVersion := VersionCode(Trim(String(Previous)));
    if OldVersion < 100 then
      Result := 'Cannot check the installed version. Remove this installation in Windows Settings first.'
    else if OldVersion > VersionCode('{#Version}') then
      Result := 'A newer Lenlu BM version is already installed.';
  end;
  if Result = '' then Result := VerifyWorkspace();
end;
