param([string]$Servidor='nabo@192.168.0.201',[switch]$Conferir)
$ErrorActionPreference='Stop'
if($Servidor -notmatch '^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$'){throw 'Use usuario@servidor.'}
$raizRh=Split-Path -Parent $PSScriptRoot
Push-Location $raizRh
try{
  & node scripts/preparar-complemento-rh.mjs
  if($LASTEXITCODE -ne 0){throw 'A conferencia da carga nao foi concluida.'}
  $arquivoRh=Join-Path $raizRh 'data/importacao-rh/complemento-rh.json'
  $shellRh=Join-Path $raizRh 'data/importacao-rh/importar-complemento-rh.sh'
  [IO.File]::WriteAllText($shellRh,[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'importacao/importar-complemento-rh.sh')).Replace("`r`n","`n"),[Text.UTF8Encoding]::new($false))
  $hashArquivoRh=(Get-FileHash -LiteralPath $arquivoRh -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashShellRh=(Get-FileHash -LiteralPath $shellRh -Algorithm SHA256).Hash.ToLowerInvariant()
  $publicacaoRh=@{Servidor=$Servidor;SomenteCodigo=$true}
  if($Conferir){$publicacaoRh.Conferir=$true}
  & (Join-Path $PSScriptRoot 'importar-rh.ps1') @publicacaoRh
  if($Conferir){Write-Host 'Codigo e carga complementar preparados. Nada foi enviado ao servidor.';return}
  $pastaRh='~/.compras-importacao/historico-'+$hashArquivoRh.Substring(0,16)
  & ssh $Servidor "umask 077; mkdir -p $pastaRh; chmod 700 $pastaRh"
  if($LASTEXITCODE -ne 0){throw 'Nao foi possivel preparar a pasta privada no servidor.'}
  & scp $arquivoRh $shellRh "${Servidor}:$pastaRh/"
  if($LASTEXITCODE -ne 0){throw 'O envio da carga falhou.'}
  & ssh $Servidor "set -eu; cd $pastaRh; printf '%s  %s\n' '$hashArquivoRh' complemento-rh.json '$hashShellRh' importar-complemento-rh.sh | sha256sum -c -; sh importar-complemento-rh.sh `"`$PWD/complemento-rh.json`""
  if($LASTEXITCODE -ne 0){throw 'O servidor nao confirmou toda a carga. Preserve o erro para conferencia.'}
  Write-Host 'Historico, pedidos e calendario conferidos. O fechamento oficial, quando incluido na carga, foi aplicado sem repetir creditos antigos.'
}finally{Pop-Location}
