param(
  [string]$Servidor = 'nabo@192.168.0.201',
  [switch]$Conferir
)
$ErrorActionPreference = 'Stop'
if ($Servidor -notmatch '^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$') { throw 'Use usuario@servidor.' }
$raizProjeto = Split-Path -Parent $PSScriptRoot
Push-Location $raizProjeto
try {
  & node scripts/preparar-rh-grades.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Ha pendencias nas grades; nada foi enviado.' }
  & node scripts/montar-importacao-grades.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao preparar a carga privada de grades.' }
  $codigo = Join-Path $raizProjeto 'data/importacao-rh/aplicar-grades.mjs'
  $shell = Join-Path $raizProjeto 'data/importacao-rh/importar-grades.sh'
  [System.IO.File]::WriteAllText($shell,[System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'importacao/importar-grades.sh')).Replace("`r`n","`n"),[System.Text.UTF8Encoding]::new($false))
  $hashCodigo = (Get-FileHash -LiteralPath $codigo -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashShell = (Get-FileHash -LiteralPath $shell -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Conferir) { Write-Host 'Carga privada preparada; nenhum acesso ao servidor foi realizado.'; return }
  Get-Command ssh,scp -ErrorAction Stop | Out-Null
  $pastaRemota = '~/.compras-importacao/grades-' + $hashCodigo.Substring(0,16)
  Write-Host 'Importacao de grades: faz backup, preserva historicos e nao altera usuarios. Digite a senha somente no terminal.'
  & ssh $Servidor "umask 077; mkdir -p $pastaRemota && chmod 700 ~/.compras-importacao $pastaRemota"
  if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel abrir a pasta privada no servidor.' }
  & scp $codigo $shell "${Servidor}:$pastaRemota/"
  if ($LASTEXITCODE -ne 0) { throw 'O envio falhou; nenhuma importacao foi iniciada.' }
  & ssh $Servidor "set -eu; cd $pastaRemota; chmod 600 aplicar-grades.mjs importar-grades.sh; printf '%s  %s\n' '$hashCodigo' aplicar-grades.mjs '$hashShell' importar-grades.sh | sha256sum -c -; sh importar-grades.sh `"`$PWD/aplicar-grades.mjs`""
  if ($LASTEXITCODE -ne 0) { throw 'O servidor nao confirmou a importacao. Preserve a mensagem de erro; nao repita com outros dados.' }
  Write-Host 'Grades importadas no servidor. Atualize a pagina Planilha de horarios.'
} finally { Pop-Location }
