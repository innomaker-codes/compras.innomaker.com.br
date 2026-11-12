param(
  [Parameter(Mandatory=$true)][string]$Arquivo,
  [Parameter(Mandatory=$true)][string]$Saida
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Arquivo).Path)
function Read-Part([string]$name) {
  $entry = $zip.GetEntry($name)
  if (-not $entry) { throw "Parte ausente: $name" }
  $reader = [IO.StreamReader]::new($entry.Open())
  try { return [xml]$reader.ReadToEnd() } finally { $reader.Dispose() }
}
try {
  $shared = Read-Part 'xl/sharedStrings.xml'
  $strings = @($shared.sst.si | ForEach-Object { $_.InnerText })
  $workbook = Read-Part 'xl/workbook.xml'
  $rels = Read-Part 'xl/_rels/workbook.xml.rels'
  $targets = @{}
  foreach ($rel in $rels.Relationships.Relationship) { $targets[$rel.Id] = $rel.Target }
  $sheets = @()
  foreach ($sheet in $workbook.workbook.sheets.sheet) {
    $rid = $sheet.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
    $target = $targets[$rid]
    $part = if ($target.StartsWith('/')) { $target.TrimStart('/') } else { 'xl/' + $target }
    $xml = Read-Part $part
    $rows = @()
    foreach ($row in $xml.worksheet.sheetData.row) {
      $cells = [ordered]@{}
      foreach ($cell in $row.c) {
        $value = if ($cell.t -eq 's') { $strings[[int]$cell.v] } elseif ($cell.t -eq 'inlineStr') { $cell.is.InnerText } else { [string]$cell.v }
        if ($value -ne '') { $cells[[string]$cell.r] = $value }
      }
      if ($cells.Count) { $rows += [pscustomobject]@{ numero = [int]$row.r; celulas = $cells } }
    }
    $sheets += [pscustomobject]@{ nome = [string]$sheet.name; estado = [string]$sheet.state; linhas = $rows }
  }
  $result = [pscustomobject]@{ arquivo = [IO.Path]::GetFileName($Arquivo); sha256 = (Get-FileHash -LiteralPath $Arquivo -Algorithm SHA256).Hash.ToLower(); abas = $sheets }
  $fullOutput = [IO.Path]::GetFullPath($Saida)
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($fullOutput)) | Out-Null
  [IO.File]::WriteAllText($fullOutput, ($result | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
  $sheets | ForEach-Object { '{0}: {1} linhas' -f $_.nome, $_.linhas.Count }
} finally { $zip.Dispose() }
