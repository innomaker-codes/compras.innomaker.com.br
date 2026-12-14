param(
  [string]$Servidor = 'nabo@192.168.0.201',
  [switch]$AtualizarApp,
  [switch]$SomenteCodigo,
  [switch]$Diagnosticar,
  [switch]$Conferir
)
$ErrorActionPreference = 'Stop'
if ($Servidor -notmatch '^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$') { throw 'Use usuario@servidor.' }
if ($SomenteCodigo) { $AtualizarApp = $true }
$raizProjeto = Split-Path -Parent $PSScriptRoot
Push-Location $raizProjeto
try {
  $pacoteRh = Join-Path $raizProjeto 'data/importacao-rh/pacote-rh.json'
  if (-not $SomenteCodigo -and -not (Test-Path -LiteralPath $pacoteRh -PathType Leaf)) { throw 'Falta data/importacao-rh/pacote-rh.json. Prepare a carga antes de enviar.' }
  if ($Diagnosticar) {
    if ($AtualizarApp) { throw 'Use -Diagnosticar sem -AtualizarApp. O diagnostico nao atualiza o servidor.' }
    & node scripts/montar-diagnostico-rh.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel preparar o diagnostico.' }
    if ($Conferir) { Write-Host 'Diagnostico preparado; nenhum acesso ao servidor foi realizado.'; return }
    Get-Command ssh -ErrorAction Stop | Out-Null
    $codigoDiagnostico = [System.IO.File]::ReadAllText((Join-Path $raizProjeto 'data/importacao-rh/diagnosticar-servidor.mjs'))
    $codificacaoAnterior = $OutputEncoding
    try {
      $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
      $codigoDiagnostico | & ssh $Servidor 'cd ~/apps/compras/deploy && docker compose --env-file .env.producao exec -T app node --input-type=module -'
      if ($LASTEXITCODE -ne 0) { throw 'O diagnostico no servidor falhou. Nenhum dado foi importado.' }
    } finally { $OutputEncoding = $codificacaoAnterior }
    return
  }
  if (-not $SomenteCodigo) {
    & node scripts/montar-verificacao-rh.mjs
    if ($LASTEXITCODE -ne 0) { throw 'A conferencia da carga falhou. Nada foi enviado.' }
  }
  if ($AtualizarApp) {
    if ($SomenteCodigo) { & node scripts/montar-implantacao-rh.mjs --somente-codigo }
    else { & node scripts/montar-implantacao-rh.mjs }
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel montar o pacote de atualizacao.' }
    $arquivoImplantacao = Join-Path $raizProjeto 'data/importacao-rh/implantacao-rh.tar.gz'
    $hashImplantacao = (Get-FileHash -LiteralPath $arquivoImplantacao -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($Conferir) {
      if ($SomenteCodigo) { Write-Host 'Pacote somente de codigo preparado; nenhum acesso ao servidor foi realizado.' }
      else { Write-Host 'Pacote com codigo e dados pronto; nenhum acesso ao servidor foi realizado.' }
      return
    }
    Get-Command ssh, scp -ErrorAction Stop | Out-Null
    $pastaImplantacao = '~/.compras-importacao/rh-app-' + $hashImplantacao.Substring(0,16)
    $modoPublicacao = if ($SomenteCodigo) { 'somente-codigo' } else { 'completo' }
    if ($SomenteCodigo) { Write-Host 'O comando faz backup e publica o codigo. A importacao dos cadastros nao sera executada.' }
    else { Write-Host 'O comando atualiza o app, faz backup e importa os dados. Digite a senha do servidor somente no terminal.' }
    & ssh $Servidor "umask 077; mkdir -p $pastaImplantacao && chmod 700 ~/.compras-importacao $pastaImplantacao"
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel abrir a pasta privada no servidor.' }
    & scp $arquivoImplantacao "${Servidor}:$pastaImplantacao/"
    if ($LASTEXITCODE -ne 0) { throw 'O envio falhou. Nenhuma atualizacao foi iniciada.' }
    & ssh $Servidor "set -eu; umask 077; cd $pastaImplantacao; chmod 600 implantacao-rh.tar.gz; printf '%s  %s\n' '$hashImplantacao' implantacao-rh.tar.gz | sha256sum -c -; mkdir -p atual; tar -xzf implantacao-rh.tar.gz -C atual; sh atual/aplicar-rh.sh `"`$PWD/atual`" $modoPublicacao"
    if ($LASTEXITCODE -ne 0) { throw 'A atualizacao/importacao nao foi confirmada. Preserve o erro e os logs indicados.' }
    if ($SomenteCodigo) { Write-Host 'Codigo publicado. Os cadastros do RH nao foram importados.' }
    else { Write-Host 'Codigo e dados do RH atualizados e conferidos no servidor.' }
    return
  }
  $scriptRh = Join-Path $raizProjeto 'data/importacao-rh/importar-rh.sh'
  $origemScriptRh = Join-Path $PSScriptRoot 'importacao/importar-rh.sh'
  [System.IO.File]::WriteAllText($scriptRh, [System.IO.File]::ReadAllText($origemScriptRh).Replace("`r`n", "`n"), [System.Text.UTF8Encoding]::new($false))
  $verificadorRh = Join-Path $raizProjeto 'data/importacao-rh/verificar-servidor.mjs'
  $hashPacote = (Get-FileHash -LiteralPath $pacoteRh -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashScript = (Get-FileHash -LiteralPath $scriptRh -Algorithm SHA256).Hash.ToLowerInvariant()
  $hashVerificador = (Get-FileHash -LiteralPath $verificadorRh -Algorithm SHA256).Hash.ToLowerInvariant()
  Write-Host "Carga privada preparada. Destino: $Servidor. SHA256: $hashPacote"
  if ($Conferir) { Write-Host 'Conferencia local concluida; nenhum acesso ao servidor foi realizado.'; return }
  Get-Command ssh, scp -ErrorAction Stop | Out-Null
  $pastaRemota = '~/.compras-importacao/rh-' + $hashPacote.Substring(0,16)
  Write-Host 'Digite a senha do usuario do servidor no proprio terminal quando solicitada. Ela nao sera salva.'
  & ssh $Servidor "umask 077; mkdir -p $pastaRemota && chmod 700 ~/.compras-importacao $pastaRemota"
  if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel abrir a pasta privada no servidor.' }
  & scp $pacoteRh $scriptRh $verificadorRh "${Servidor}:$pastaRemota/"
  if ($LASTEXITCODE -ne 0) { throw 'O envio falhou. A importacao nao foi iniciada.' }
  $comandoRh = "set -eu; cd $pastaRemota; chmod 600 pacote-rh.json importar-rh.sh verificar-servidor.mjs; printf '%s  %s\n' '$hashPacote' pacote-rh.json '$hashScript' importar-rh.sh '$hashVerificador' verificar-servidor.mjs | sha256sum -c -; sh importar-rh.sh `"`$PWD/pacote-rh.json`" `"`$PWD/verificar-servidor.mjs`""
  & ssh $Servidor $comandoRh
  if ($LASTEXITCODE -ne 0) { throw 'O servidor nao confirmou a carga completa. Guarde a mensagem de erro; nao repita com outros dados.' }
  Write-Host 'Importacao no servidor concluida e conferida. Atualize a pagina Funcionarios no site.'
} finally { Pop-Location }
