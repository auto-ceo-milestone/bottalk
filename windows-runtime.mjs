import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export const download = 'https://aka.ms/vc14/vc_redist.x64.exe'

// Only the Microsoft-signed installer can request elevation. BotTalk stays unelevated.
const install = String.raw`
$ErrorActionPreference = 'Stop'
$dir = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
$rc = 1
try {
  New-Item -ItemType Directory -Path $dir | Out-Null
  $file = Join-Path $dir 'vc_redist.x64.exe'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -UseBasicParsing -Uri '${download}' -OutFile $file -TimeoutSec 90
  $sig = Get-AuthenticodeSignature -LiteralPath $file
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(^|,\s*)CN=Microsoft Corporation(,|$)') {
    $rc = 10
  } else {
    $key = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction SilentlyContinue
    $action = if ($key.Installed -eq 1) { '/repair' } else { '/install' }
    $proc = Start-Process -FilePath $file -ArgumentList $action,'/quiet','/norestart' -Verb RunAs -PassThru -Wait
    $rc = $proc.ExitCode
  }
} catch {
  if (($_.Exception.HResult -band 65535) -eq 1223 -or $_.Exception.NativeErrorCode -eq 1223) { $rc = 1223 }
} finally {
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $rc
`

export function ensureRuntime(command, home, {
  platform = process.platform, arch = process.arch, root = process.env.SystemRoot,
  exists = fs.existsSync, run = spawnSync, log = console.error,
} = {}) {
  if (platform !== 'win32' || arch !== 'x64' || !['open','setup','pickle'].includes(command)) return
  const dll = path.join(root,'System32','vcruntime140.dll')
  if (exists(dll)) return
  // Avoid repeating UAC on normal launches after a cancellation. Explicit setup retries.
  const marker = path.join(home,'vc14-x64.attempt')
  if (command === 'open' && exists(marker)) {
    log('피클 실행 구성 요소가 없습니다. 다시 설치하려면 node .\\bottalk.mjs setup 을 실행하세요.')
    return
  }
  fs.mkdirSync(home,{recursive:true})
  fs.writeFileSync(marker,'vc14-x64\n')
  log('피클 연결에 필요한 Microsoft Visual C++ x64를 설치합니다. 게시자가 Microsoft Corporation인지 확인하고 허용해 주세요.')
  const shell = path.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const {status} = run(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',install],{windowsHide:true,stdio:'ignore'})
  if (status === 3010 || status === 1641) return log('설치 완료. 윈도우 재시작 후 피클을 연결하세요.')
  if ((status === 0 || status === 1638) && exists(dll)) return log('피클 실행 구성 요소 설치를 확인했습니다.')
  const reason = status === 10 ? 'Microsoft 서명을 확인하지 못해 실행을 중단했습니다.'
    : [1223,1602].includes(status) ? '설치를 취소했습니다.' : '자동 설치 실패 ('+(status ?? 'PowerShell 실행 불가')+').'
  log(reason+' 봇톡은 계속 실행됩니다. 피클 연결 전 Microsoft 공식 설치 파일을 실행해 주세요. '+download)
}
