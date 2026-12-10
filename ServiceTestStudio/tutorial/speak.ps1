# Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
# Speaks each line of a narration list into WAV files with an offline Windows voice (no internet needed).
#   powershell -File tutorial/speak.ps1 -List narration.json -OutDir narration [-Voice "Microsoft Zira Desktop"] [-Rate 0]
# narration.json: [{ "id": "n001", "text": "..." }, ...]
param(
    [Parameter(Mandatory = $true)][string]$List,
    [Parameter(Mandatory = $true)][string]$OutDir,
    [string]$Voice = 'Microsoft Zira Desktop',
    [int]$Rate = 0
)
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $synth.SelectVoice($Voice) } catch { Write-Warning "Voice '$Voice' not found; using the default voice." }
$synth.Rate = $Rate
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
New-Item -ItemType Directory -Force $OutDir | Out-Null
$items = Get-Content -Raw -Encoding UTF8 $List | ConvertFrom-Json
foreach ($item in $items) {
    $synth.SetOutputToWaveFile((Join-Path $OutDir "$($item.id).wav"), $format)
    $synth.Speak($item.text)
}
$synth.SetOutputToNull()
$synth.Dispose()
Write-Output "Spoke $($items.Count) line(s) into $OutDir"
