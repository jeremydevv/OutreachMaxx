# Exercise the native packaged window on a fresh GitHub-hosted Windows desktop.
# Keep profile data and the app's accessibility tree on this runner.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This check requires a disposable Windows runner.'
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$binary = Get-Item -LiteralPath (Join-Path $PSScriptRoot '..\dist\win-unpacked\OutreachMaxx.exe')
$profileName = if ($env:OUTREACH_BUILD_CHANNEL -eq 'development') { 'OutreachMaxx Development' } else { 'OutreachMaxx Desktop' }
$profilePath = Join-Path $env:APPDATA $profileName
if (Test-Path -LiteralPath $profilePath) { throw 'The test profile must be empty.' }

function Get-OutreachWindow {
    $script:application.Refresh()
    if ($script:application.HasExited) {
        throw "Application exited with $($script:application.ExitCode)."
    }
    $handle = $script:application.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { return $null }
    return [System.Windows.Automation.AutomationElement]::FromHandle($handle)
}

function Wait-OutreachControl([string]$Name) {
    $match = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name
    )
    $deadline = [DateTime]::UtcNow.AddSeconds(40)
    do {
        Start-Sleep -Milliseconds 300
        try {
            $window = Get-OutreachWindow
            if ($null -eq $window) { continue }
            $control = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $match)
            if ($control -and $control.Current.IsEnabled -and !$control.Current.IsOffscreen) { return $control }
        } catch [System.Windows.Automation.ElementNotAvailableException] {
            continue
        }
    } while ([DateTime]::UtcNow -lt $deadline)

    if (!$window) { throw 'No visible application window appeared.' }
    $items = $window.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition
    )
    Write-Host "Waiting for $Name. Window class $($window.Current.ClassName), $($items.Count) accessible controls."
    foreach ($item in $items) {
        foreach ($line in ($item.Current.Name -split '[\r\n]+')) {
            if ($line -match '^(Error|[A-Za-z]*Error:|Uncaught|Cannot |A JavaScript error|Failed to |The code execution|Welcome to OutreachMaxx)') {
                Write-Host ($line.Substring(0, [Math]::Min(180, $line.Length)) -replace '[A-Za-z0-9_-]{32,}', '[redacted]')
            }
        }
    }
    throw "Could not find the $Name control in the packaged app."
}

$application = Start-Process -FilePath $binary.FullName -WorkingDirectory $binary.DirectoryName -PassThru -ArgumentList @(
    '--force-renderer-accessibility', '--disable-gpu', '--no-first-run'
)
try {
    $local = Wait-OutreachControl 'Continue locally'
    $null = Wait-OutreachControl 'Sign in with your browser'
    if (!(Test-Path -LiteralPath $profilePath)) { throw 'The expected release channel profile was not created.' }
    $invoke = $local.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invoke.Invoke()
    $null = Wait-OutreachControl 'AI assistance'
    Write-Host "Packaged desktop launch verified for $profileName"
} finally {
    if (!$application.HasExited) {
        $null = $application.CloseMainWindow()
        if (!$application.WaitForExit(5000)) { $application.Kill() }
    }
}
