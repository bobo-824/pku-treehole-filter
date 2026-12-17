param([switch]$NoInstall)

$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $project

$stageRoot = Join-Path $env:TEMP 'treehole-update'
$stage = Join-Path $stageRoot 'win-unpacked'

function Get-AppProcesses {
  Get-Process | ForEach-Object {
    $path = $null
    try { $path = $_.Path } catch { $path = $null }
    if ($path -and $path -like '*pku-treehole-filter*') { $_ }
  }
}

function Get-ExeDir([string]$raw) {
  if ($raw -match '^"([^"]+)"') { return Split-Path -Parent $Matches[1] }
  return Split-Path -Parent (($raw -split ' /')[0])
}

function Find-InstallDir {
  $uninstall = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.UninstallString -like '*pku-treehole-filter*' } |
    Select-Object -First 1
  if ($uninstall) {
    $dir = Get-ExeDir $uninstall.UninstallString
    if (Test-Path $dir) { return $dir }
  }

  $run = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
  if ($run) {
    $entry = $run.PSObject.Properties | Where-Object { $_.Name -like 'electron.app.*' } | Select-Object -First 1
    if ($entry) {
      $dir = Get-ExeDir $entry.Value
      if (Test-Path $dir) { return $dir }
    }
  }

  $fallback = Join-Path $env:LOCALAPPDATA 'Programs\pku-treehole-filter'
  if (Test-Path $fallback) { return $fallback }
  return $null
}

try {
  Write-Host '正在构建最新版本…' -ForegroundColor Cyan
  & npm run build
  if ($LASTEXITCODE -ne 0) { throw '构建失败。' }

  Write-Host '正在打包…' -ForegroundColor Cyan
  & npx electron-builder --win --dir --config.electronDist=node_modules/electron/dist "--config.directories.output=$stageRoot"
  if ($LASTEXITCODE -ne 0) { throw '打包失败。' }
  if (-not (Test-Path $stage)) { throw "没有找到打包结果：$stage" }

  if ($NoInstall) {
    Write-Host "打包完成：$stage" -ForegroundColor Green
    exit 0
  }

  $target = Find-InstallDir
  if (-not $target) { throw '找不到已安装的树洞筛选器，请先用安装包安装一次。' }

  if (@(Get-AppProcesses).Count -gt 0) {
    Write-Host '树洞筛选器正在运行，更新前需要先关闭它。' -ForegroundColor Yellow
    $answer = Read-Host '按 Y 自动关闭并继续，按其他键取消'
    if ($answer -notmatch '^[Yy]') { throw '已取消。' }
    Get-AppProcesses | Stop-Process -Force
    for ($i = 0; $i -lt 40; $i++) {
      Start-Sleep -Milliseconds 500
      if (@(Get-AppProcesses).Count -eq 0) { break }
    }
    if (@(Get-AppProcesses).Count -gt 0) { throw '应用没有退出，已取消更新。' }
  }

  Write-Host "正在更新 $target …" -ForegroundColor Cyan
  robocopy $stage $target /E /R:3 /W:1 /NP /NFL /NDL | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "覆盖文件失败（robocopy 返回 $LASTEXITCODE）。" }

  $exe = Get-ChildItem -Path $target -Filter '*.exe' |
    Where-Object { $_.Name -notlike 'Uninstall*' } |
    Select-Object -First 1
  if (-not $exe) { throw '找不到应用主程序。' }

  Start-Process $exe.FullName
  Remove-Item $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host '更新完成，已重新启动。' -ForegroundColor Green
} catch {
  Write-Host "更新失败：$_" -ForegroundColor Red
}

Read-Host '按回车键关闭'
