<#
  Windows installer smoke + upgrade test (docs/DESKTOP.md § Verification), run by
  .github/workflows/desktop.yml on a clean windows-latest runner:

   1. silent install of v1 (per-user NSIS) → files, uninstall entry, zappro:// scheme;
   2. launch → the window is up (screenshot), autostart is OFF by default;
   3. second launch with a zappro:// link → still ONE app process (single instance);
   4. a marker in the app data folder + the WebView profile;
   5. silent install of v2 over v1 → version 1.0.1, marker and profile untouched, launches;
   6. silent uninstall → program and uninstall entry gone; user data folder kept.
  Fails (exit 1) on the first broken expectation. Screenshots go to $OutDir.
#>
param(
  [Parameter(Mandatory)] [string] $V1,
  [Parameter(Mandatory)] [string] $V2,
  [Parameter(Mandatory)] [string] $OutDir,
  [string] $V1Version = '1.0.0',
  [string] $V2Version = '1.0.1',
  [string] $Identifier = 'com.zappro.connect',
  [string] $Product = 'Zap Pro Connect'
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Add-Type -AssemblyName System.Drawing, System.Windows.Forms

function Check([bool] $ok, [string] $what) {
  if ($ok) { Write-Host "PASS  $what" } else { Write-Host "FAIL  $what"; exit 1 }
}
function Shot([string] $name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $OutDir "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
function UninstallEntry {
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like "$Product*" } | Select-Object -First 1
}
function Install([string] $setup) {
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  Check ($p.ExitCode -eq 0) "silent install of $(Split-Path $setup -Leaf) (exit $($p.ExitCode))"
}
function AppExe {
  $dir = (UninstallEntry).InstallLocation
  if (-not $dir) { $dir = Join-Path $env:LOCALAPPDATA $Product }
  Get-ChildItem -Path $dir.Trim('"') -Filter *.exe | Where-Object { $_.Name -notlike 'uninstall*' } | Select-Object -First 1
}
function AppProcs([string] $exeName) {
  @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exeName)) -ErrorAction SilentlyContinue)
}
function Launch([string] $tag) {
  $exe = AppExe
  Check ($null -ne $exe) "app executable installed ($($exe.FullName))"
  Start-Process -FilePath $exe.FullName | Out-Null
  $deadline = (Get-Date).AddSeconds(60)
  do { Start-Sleep 2; $p = AppProcs $exe.Name | Where-Object { $_.MainWindowTitle } } until ($p -or (Get-Date) -gt $deadline)
  Check ($null -ne $p) "$tag window is open (title '$($p.MainWindowTitle)')"
  Start-Sleep 8   # let the WebView render the sign-in screen
  Shot "$tag-window"
  return $exe
}
function StopApp([string] $exeName) {
  AppProcs $exeName | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep 3
}

$data = Join-Path $env:LOCALAPPDATA $Identifier
$marker = Join-Path $data 'zpc-upgrade-marker.txt'

# 1. install v1
Install $V1
$entry = UninstallEntry
Check ($null -ne $entry) 'uninstall entry registered (per user)'
Check ($entry.DisplayVersion -eq $V1Version) "installed version $V1Version (got $($entry.DisplayVersion))"
Check (Test-Path 'HKCU:\Software\Classes\zappro') 'zappro:// scheme registered'
$cmd = (Get-ItemProperty 'HKCU:\Software\Classes\zappro\shell\open\command' -ErrorAction SilentlyContinue).'(default)'
Check ($cmd -like '*%1*') "zappro:// opens the app ($cmd)"

# 2. launch; autostart off by default
$exe = Launch 'v1'
$run = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
$auto = $run.PSObject.Properties | Where-Object { $_.Value -like "*$($exe.Name)*" }
Check ($null -eq $auto) 'start with Windows is OFF by default'

# 3. single instance (+ a deep link to the running app)
Start-Process -FilePath $exe.FullName -ArgumentList 'zappro://login' | Out-Null
Start-Sleep 8
$count = (AppProcs $exe.Name).Count
Check ($count -eq 1) "single instance: $count app process after a second launch with a deep link"
Start-Process 'zappro://login' | Out-Null   # through the registered scheme, as a browser would
Start-Sleep 8
$count = (AppProcs $exe.Name).Count
Check ($count -eq 1) "deep link via the OS handler reaches the running app ($count process)"
Shot 'v1-after-deep-link'

# 4. data that must survive the upgrade
Check (Test-Path (Join-Path $data 'EBWebView')) "WebView profile created ($data\EBWebView)"
Set-Content -Path $marker -Value "written by v1 at $(Get-Date -Format o)"
$profileFiles = (Get-ChildItem -Recurse -File (Join-Path $data 'EBWebView') | Measure-Object).Count
StopApp $exe.Name

# 5. upgrade to v2 over v1
Install $V2
$entry = UninstallEntry
Check ($entry.DisplayVersion -eq $V2Version) "upgraded to $V2Version (got $($entry.DisplayVersion))"
Check (Test-Path $marker) 'app data marker kept by the upgrade'
Check (Test-Path (Join-Path $data 'EBWebView')) 'WebView profile (sessions, preferences) kept by the upgrade'
Write-Host "      profile files before upgrade: $profileFiles"
$exe = Launch 'v2'
StopApp $exe.Name

# 6. uninstall
$uninst = ((UninstallEntry).UninstallString).Trim('"')
$p = Start-Process -FilePath $uninst -ArgumentList '/S' -Wait -PassThru
Start-Sleep 5
Check ($null -eq (UninstallEntry)) "uninstalled (exit $($p.ExitCode)); uninstall entry removed"
Check (-not (Test-Path $exe.FullName)) 'program files removed'
Check (Test-Path $marker) 'user data folder kept after uninstall (a reinstall finds it)'
Write-Host 'ALL WINDOWS INSTALLER CHECKS PASSED'
