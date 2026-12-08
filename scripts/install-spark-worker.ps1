# Run as the Windows user who paired the Firebase worker. No admin needed
# on machines that allow per-user scheduled tasks.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$python = Join-Path $root '.venv\Scripts\pythonw.exe'
if (!(Test-Path -LiteralPath $python)) { throw 'Create the project .venv first.' }
if (!(Test-Path -LiteralPath (Join-Path $root 'data\spark-worker.json'))) { throw 'Pair the Spark worker first.' }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $python -Argument '-m spark.worker run' -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
Register-ScheduledTask -TaskName 'Autopilot AI Spark Worker' -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Description 'Render Spark jobs from the local inbox only.' | Out-Null
Start-ScheduledTask -TaskName 'Autopilot AI Spark Worker'
Write-Host 'Spark worker started. It will also start at your next Windows sign-in.'
