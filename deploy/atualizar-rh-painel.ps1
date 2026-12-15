param([string]$Servidor='nabo@192.168.0.201',[switch]$Conferir)
$ErrorActionPreference='Stop'
if($Servidor -notmatch '^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$'){throw 'Use usuario@servidor.'}
$raizRh=Split-Path -Parent $PSScriptRoot
Push-Location $raizRh
try{
  $argumentosRh=@{Servidor=$Servidor;SomenteCodigo=$true}
  if($Conferir){$argumentosRh.Conferir=$true}
  & node scripts/montar-pastas-rh.mjs
  if($LASTEXITCODE -ne 0){throw 'A carga privada de pastas nao foi preparada.'}
  $codigoRh=Join-Path $raizRh 'data/importacao-rh/aplicar-pastas-rh.mjs'
  $shellRh=Join-Path $raizRh 'data/importacao-rh/importar-pastas-rh.sh'
  [IO.File]::WriteAllText($shellRh,[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'importacao/importar-pastas-rh.sh')).Replace("`r`n","`n"),[Text.UTF8Encoding]::new($false))
  $hashCodigoRh=(Get-FileHash -LiteralPath $codigoRh -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashShellRh=(Get-FileHash -LiteralPath $shellRh -Algorithm SHA256).Hash.ToLowerInvariant()
  & (Join-Path $PSScriptRoot 'importar-rh.ps1') @argumentosRh
  if($Conferir){Write-Host 'Codigo e carga privada das pastas preparados; nenhum acesso ao servidor.';return}
  $pastaRemotaRh='~/.compras-importacao/pastas-rh-'+$hashCodigoRh.Substring(0,16)
  & ssh $Servidor "umask 077; mkdir -p $pastaRemotaRh; chmod 700 $pastaRemotaRh"
  if($LASTEXITCODE -ne 0){throw 'Nao foi possivel preparar a pasta privada no servidor.'}
  & scp $codigoRh $shellRh "${Servidor}:$pastaRemotaRh/"
  if($LASTEXITCODE -ne 0){throw 'O envio das pastas falhou.'}
  & ssh $Servidor "set -eu; cd $pastaRemotaRh; printf '%s  %s\n' '$hashCodigoRh' aplicar-pastas-rh.mjs '$hashShellRh' importar-pastas-rh.sh | sha256sum -c -; sh importar-pastas-rh.sh `"`$PWD/aplicar-pastas-rh.mjs`""
  if($LASTEXITCODE -ne 0){throw 'O servidor nao confirmou as pastas. Preserve a mensagem e confira os vinculos.'}
  Write-Host 'Painel publicado e pastas conferidas. A conexao Google exige autorizacao separada.'
}finally{Pop-Location}
