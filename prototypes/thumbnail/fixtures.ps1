# Produce local, synthetic clean exports for the browser prototype only.
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.Rate=2
$ffmpeg=(Get-Command ffmpeg.exe).Source
if(Test-Path 'C:\ProgramData\chocolatey\lib\ffmpeg\tools\ffmpeg\bin\ffmpeg.exe'){$ffmpeg='C:\ProgramData\chocolatey\lib\ffmpeg\tools\ffmpeg\bin\ffmpeg.exe'}
New-Item -Type Directory -Force media | Out-Null
$groups=Get-Content -Raw -Encoding utf8 demo-lines.json | ConvertFrom-Json
foreach($kind in 'interview','product'){
  $titles=if($kind -eq 'product'){@('Live match centre','Live play','Possession','Mobile view')}else{@('The new sportsbook','Live betting','Personalisation','Looking ahead')}
  $brand=if($kind -eq 'product'){'NORTHSTAR'}else{'SPORTSBOOK   /   INTERVIEW'}
  for($i=0;$i -lt 4;$i++){
    $voice.SetOutputToWaveFile("$PSScriptRoot\media\$kind-$i.wav")
    $voice.Speak($groups.$kind[$i])
    $voice.SetOutputToNull()
  }
  foreach($version in 1,2){
    $intro=if($version -eq 1){12}else{0}
    $duration=48+$intro
    $filters="drawbox=x=55:y=60:w=8:h=42:color=0x42eec0:t=fill,drawtext=fontfile=../../public/fonts/manrope/Manrope-Variable.ttf:text='$brand':x=85:y=64:fontsize=28:fontcolor=0x7af1cd"
    $audio=''
    $inputs=@()
    for($i=0;$i -lt 4;$i++){
      $start=if($i -eq 0){0}else{$i*12+$intro}
      $end=($i+1)*12+$intro
      $filters+=",drawtext=fontfile=../../public/fonts/manrope/Manrope-Variable.ttf:text='$($titles[$i])':x=55:y=205:fontsize=70:fontcolor=white:enable='between(t,$start,$($end-0.01))'"
      $inputs+=@('-i',"media/$kind-$i.wav")
      $audio+="[$($i+1):a]adelay=$($start*1000):all=1[a$i];"
    }
    $filters+=",drawbox=x=55:y=356:w=850:h=3:color=0x345272:t=fill,drawtext=fontfile=../../public/fonts/manrope/Manrope-Variable.ttf:text='●':x='55+830*t/$duration':y=344:fontsize=26:fontcolor=0x42eec0,drawtext=fontfile=../../public/fonts/manrope/Manrope-Variable.ttf:text='SAMPLE EXPORT    /    V$version':x=55:y=455:fontsize=22:fontcolor=0xafc3e8"
    & $ffmpeg -v error -y -f lavfi -i "color=c=0x0b1f38:s=960x540:r=8:d=$duration" @inputs -filter_complex "[0:v]$filters[v];$audio[a0][a1][a2][a3]amix=inputs=4:normalize=0,apad[a]" -map '[v]' -map '[a]' -t $duration -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -movflags +faststart "media/$kind-$version.mp4"
    if($LASTEXITCODE){throw 'Sample encode failed'}
  }
}
$voice.Dispose()
