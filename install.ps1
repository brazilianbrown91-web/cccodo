# NetPulse one-line installer for Windows.
# Paste this into PowerShell (no admin needed):
#   irm https://raw.githubusercontent.com/brazilianbrown91-web/cccodo/main/install.ps1 | iex
# It installs Python if needed, downloads NetPulse to %USERPROFILE%\NetPulse, sets it up,
# puts a "NetPulse" shortcut on the Desktop and starts it. Running it again updates NetPulse
# and keeps your data (backend\netpulse.db, backend\.env, agent\config.json).

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Test-Python {
    foreach ($candidate in @('py -3', 'python')) {
        try {
            $parts = $candidate -split ' '
            $exe = $parts[0]
            $pyArgs = @($parts | Select-Object -Skip 1) + @('-c', 'import sys;sys.exit(0 if sys.version_info>=(3,10) else 1)')
            & $exe @pyArgs 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) { return $true }
        } catch { }
    }
    return $false
}

$Dir = Join-Path $env:USERPROFILE 'NetPulse'
Write-Host "NetPulse installer -> $Dir" -ForegroundColor Green

# 1. Python
Step 'Checking Python'
if (-not (Test-Python)) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Host 'Python is missing and winget is not available.' -ForegroundColor Red
        Write-Host 'Install Python from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then run this again.'
        return
    }
    Step 'Installing Python 3.12 (a few minutes)'
    winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (Test-Python)) {
        Write-Host 'Python was installed. Close this window, open PowerShell again and paste the same line.' -ForegroundColor Yellow
        return
    }
}
Write-Host 'Python OK'

# 2. Download
Step 'Downloading NetPulse'
$tmp = Join-Path $env:TEMP ('netpulse-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
$zip = Join-Path $tmp 'netpulse.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/brazilianbrown91-web/cccodo/archive/refs/heads/main.zip' -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Join-Path $tmp 'cccodo-main'
New-Item -ItemType Directory -Path $Dir -Force | Out-Null
Copy-Item -Path (Join-Path $src '*') -Destination $Dir -Recurse -Force
Remove-Item -Recurse -Force $tmp
Write-Host 'Downloaded'

# 3. Setup
Step 'Installing the server and the agent (a few minutes)'
$env:NETPULSE_NOPAUSE = '1'
Push-Location $Dir
& cmd.exe /c setup.bat
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) {
    Write-Host 'Setup failed. Take a screenshot of the messages above and send it.' -ForegroundColor Red
    return
}

# 4. Desktop shortcut
Step 'Creating the NetPulse shortcut on the Desktop'
$desktop = [Environment]::GetFolderPath('Desktop')
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut((Join-Path $desktop 'NetPulse.lnk'))
$lnk.TargetPath = Join-Path $Dir 'start.bat'
$lnk.WorkingDirectory = $Dir
$lnk.Save()
$lnk2 = $ws.CreateShortcut((Join-Path $desktop 'NetPulse Agent setup.lnk'))
$lnk2.TargetPath = Join-Path $Dir 'start-agent.bat'
$lnk2.WorkingDirectory = Join-Path $Dir 'agent'
$lnk2.Save()

# 5. Start
Step 'Starting NetPulse'
Start-Process -FilePath (Join-Path $Dir 'start.bat') -WorkingDirectory $Dir
Write-Host "`nDone. Next time just double-click 'NetPulse' on your Desktop." -ForegroundColor Green
