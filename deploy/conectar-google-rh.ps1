param([Parameter(Mandatory=$true)][string]$ClienteOAuth,[string]$Servidor='nabo@192.168.0.201',[switch]$Substituir)
$ErrorActionPreference='Stop'
if($Servidor -notmatch '^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$'){throw 'Use usuario@servidor.'}
$raizRh=Split-Path -Parent $PSScriptRoot
$arquivoCliente=(Resolve-Path -LiteralPath $ClienteOAuth).Path
Push-Location $raizRh
try{
  $argumentosRh=@('scripts/conectar-google-rh.mjs',$arquivoCliente)
  if($Substituir){$argumentosRh+='--substituir'}
  & node @argumentosRh
  if($LASTEXITCODE -ne 0){throw 'A conexao Google nao foi concluida.'}
  $credencialRh=Join-Path $PSScriptRoot 'google-rh/credencial.json'
  & ssh $Servidor 'umask 077; mkdir -p ~/.compras-importacao/google-rh; chmod 700 ~/.compras-importacao/google-rh'
  if($LASTEXITCODE -ne 0){throw 'Nao foi possivel preparar o servidor.'}
  & scp $credencialRh "${Servidor}:~/.compras-importacao/google-rh/credencial.json"
  if($LASTEXITCODE -ne 0){throw 'Falha ao enviar a conexao privada.'}
  $instalarRh=@'
set -eu
cd "$HOME/apps/compras/deploy"
docker compose --env-file .env.producao exec -T app node -e 'const fs=require("fs"),p=require("path");const d=p.resolve(process.env.ANEXOS_DIR||"./data/anexos",".integracoes");fs.mkdirSync(d,{recursive:true,mode:448});fs.writeFileSync(p.join(d,"google-rh.json"),fs.readFileSync(0),{mode:384});' < "$HOME/.compras-importacao/google-rh/credencial.json"
'@
  & ssh $Servidor $instalarRh
  if($LASTEXITCODE -ne 0){throw 'O servidor nao confirmou a instalacao da conexao. Nenhum segredo foi exibido.'}
  Write-Host 'Conexao Google instalada no volume privado. Abra RH > Painel > Conexao com Google e processe as pendencias.'
}finally{Pop-Location}
