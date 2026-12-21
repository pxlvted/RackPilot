param([switch]$Remove)
$ErrorActionPreference='Stop'
$folder=[Environment]::GetFolderPath('Startup')
$path=Join-Path $folder 'Rackpilot controller.lnk'
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut($path)
$target=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$arguments='"'+(Join-Path $PSScriptRoot 'supervisor.js')+'"'
if((Test-Path -LiteralPath $path) -and $shortcut.Arguments -ne $arguments){throw 'A different Startup shortcut already uses this name.'}
if($Remove){
 if(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path}
 Write-Output 'Rackpilot sign-in startup disabled.'
 return
}
$shortcut.TargetPath=$target
$shortcut.WorkingDirectory=$PSScriptRoot
$shortcut.Arguments=$arguments
$shortcut.Description='Rackpilot local controller and model recovery'
$shortcut.WindowStyle=7
$shortcut.Save()
$check=$shell.CreateShortcut($path)
if($check.TargetPath -ne $target -or $check.Arguments -ne $arguments){throw 'Startup shortcut verification failed.'}
Write-Output "Verified $path"
