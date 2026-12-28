$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if(-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
 throw 'Open PowerShell as Administrator under the intended worker account and paste the command again.'
}
if(-not [Environment]::Is64BitOperatingSystem){throw 'A 64-bit Windows machine is required.'}
$root=Join-Path $HOME '.rackpilot'
$null=New-Item -ItemType Directory -Force -Path $root
$node=Join-Path $root 'node.exe'
$setup=Join-Path $root 'setup-agent.cjs'
$taskName='Rackpilot Worker'
$old=Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if($old -and ($old.Actions.Execute -ne $node -or $old.Principal.UserId -notin @($identity.Name,$identity.User.Value,$env:USERNAME))){throw 'An existing task belongs to another installation.'}
if($old){Stop-ScheduledTask -TaskName $taskName;Start-Sleep -Seconds 2}
Write-Host 'Installing private Node.js 24...'
$hash='48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
if(!(Test-Path -LiteralPath $node) -or (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ne $hash){
 $dl=Join-Path $root ('node-'+[guid]::NewGuid()+'.tmp')
 Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.24.0/win-x64/node.exe' -OutFile $dl
 if((Get-FileHash -LiteralPath $dl -Algorithm SHA256).Hash -ne $hash){throw 'Node.js checksum mismatch'}
 Move-Item -LiteralPath $dl -Destination $node -Force
}
[IO.File]::WriteAllBytes($setup,[Convert]::FromBase64String('__SETUP__'))
& $node $setup
if($LASTEXITCODE -ne 0){throw 'Worker setup failed. Review the output above.'}
$action=New-ScheduledTaskAction -Execute $node -Argument 'start-agent.cjs' -WorkingDirectory $root
$principal=New-ScheduledTaskPrincipal -UserId $identity.User.Value -LogonType S4U -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([timespan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
$trigger=New-ScheduledTaskTrigger -AtStartup
$null=Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force -Description 'Rackpilot server agent'
$status=Join-Path $root 'agent-status'
if(Test-Path -LiteralPath $status){Remove-Item -LiteralPath $status}
Start-ScheduledTask -TaskName $taskName
foreach($i in 1..45){
 Start-Sleep -Seconds 1
 if(Test-Path -LiteralPath $status){
  Write-Host 'Rackpilot Worker is configured for startup. You can close this terminal.'
  Write-Host (Get-Content -LiteralPath $status -Raw | ConvertFrom-Json)
  return
 }
}
throw 'Worker did not report ready. Check Rackpilot Worker in Task Scheduler and whether port 7822 is already in use.'
