[CmdletBinding()]
param(
  [string]$ProjectName = "mercado-ctrlplay",
  [string]$VercelScope = "",
  [string]$ProjectRoot = "C:\Users\Pc\Downloads\Mercado-CTRL-PLAY",
  [string]$PublicEnvFile = ".env.public.local",
  [string]$SecretsEnvFile = ".env.secrets.local",
  [string]$ProductionUrl = "https://mercado-ctrlplay.vercel.app/"
)

$ErrorActionPreference = "Stop"

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Comando '$Name' não encontrado. Instale Node.js, pnpm e Vercel CLI antes de continuar."
  }
}

$VercelCli = "vercel.cmd"
$PnpmCli = "pnpm.cmd"
$NpmCli = "npm.cmd"

function Read-EnvFile([string]$Path) {
  if (-not (Test-Path $Path)) { throw "Arquivo não encontrado: $Path. Copie o modelo correspondente e preencha os valores." }
  $values = @{}
  foreach ($line in Get-Content $Path) {
    $trimmed = $line.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed.StartsWith("#")) { continue }
    $separator = $trimmed.IndexOf("=")
    if ($separator -lt 1) { continue }
    $key = $trimmed.Substring(0, $separator).Trim()
    $value = $trimmed.Substring($separator + 1).Trim()
    if ($value.StartsWith('"') -and $value.EndsWith('"')) { $value = $value.Substring(1, $value.Length - 2) }
    if ($value.StartsWith("'") -and $value.EndsWith("'")) { $value = $value.Substring(1, $value.Length - 2) }
    if ($value -and $value -notmatch "^(COLE_|SEU-|GERE_|https://SEU-|SUA_|PREENCHA_)" ) { $values[$key] = $value }
  }
  return $values
}

function Add-VercelEnv([hashtable]$Values, [string[]]$Targets) {
  foreach ($key in $Values.Keys) {
    foreach ($target in $Targets) {
      Write-Host "Configurando $key [$target]..." -ForegroundColor DarkCyan
      # Remove a versão anterior, se existir, para tornar o script repetível.
      try {
        & $VercelCli env remove $key --environment $target --yes 2>$null | Out-Null
      } catch {
        # A CLI retorna erro quando a variável ainda não existe; nesse caso,
        # basta continuar para o env add abaixo.
      }
      $Values[$key] | & $VercelCli env add $key --environment $target --yes
      if ($LASTEXITCODE -ne 0) {
        throw "Falha ao configurar $key em $target. Se a variável já existir, remova-a no projeto correto com: vercel env rm $key $target"
      }
    }
  }
}

if (-not (Test-Path $ProjectRoot)) { throw "Pasta do projeto não encontrada: $ProjectRoot" }
Set-Location $ProjectRoot

Require-Command "node"
Require-Command $NpmCli
Require-Command $PnpmCli
Require-Command $VercelCli

if (-not (Test-Path "package.json")) { throw "A pasta informada não contém package.json: $ProjectRoot" }

Write-Host "Atualizando a Vercel CLI para uma versão com suporte a --environment..." -ForegroundColor Yellow
& $NpmCli install --global vercel@latest --silent
if ($LASTEXITCODE -ne 0) { throw "Não foi possível atualizar a Vercel CLI." }

$PublicEnvFile = if ([System.IO.Path]::IsPathRooted($PublicEnvFile)) {
  $PublicEnvFile
} else {
  Join-Path $ProjectRoot $PublicEnvFile
}
$SecretsEnvFile = if ([System.IO.Path]::IsPathRooted($SecretsEnvFile)) {
  $SecretsEnvFile
} else {
  Join-Path $ProjectRoot $SecretsEnvFile
}

Write-Host "1/7 - Desconectando a conta Vercel atual para evitar publicar no workspace errado..." -ForegroundColor Yellow
& $VercelCli logout | Out-Host
Write-Host "Faça login no navegador com a NOVA conta Vercel autorizada para este projeto." -ForegroundColor Yellow
& $VercelCli login
if ($LASTEXITCODE -ne 0) { throw "O login da Vercel não foi concluído." }
& $VercelCli whoami

$publicValues = Read-EnvFile $PublicEnvFile
$secretValues = Read-EnvFile $SecretsEnvFile
if (-not $secretValues.ContainsKey("SUPABASE_URL") -or -not $secretValues.ContainsKey("SUPABASE_SERVICE_ROLE_KEY")) {
  throw "O arquivo de secrets precisa conter SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY preenchidos."
}
if (-not $secretValues.ContainsKey("APP_SESSION_SECRET") -or -not $secretValues.ContainsKey("PICKUP_TOKEN_SECRET")) {
  throw "Preencha APP_SESSION_SECRET e PICKUP_TOKEN_SECRET com valores aleatórios longos."
}
if ($secretValues.Values -match "^(COLE_|SEU-|GERE_|https://SEU-|SUA_|PREENCHA_)") {
  throw "Ainda existem placeholders no arquivo de secrets. Preencha os valores reais do seu Supabase e os segredos da aplicação."
}

Write-Host "2/7 - Vinculando o projeto '$ProjectName' à conta recém-autenticada..." -ForegroundColor Yellow
$linkArgs = @("link", "--yes", "--project", $ProjectName)
if ($VercelScope) { $linkArgs += @("--scope", $VercelScope) }
& $VercelCli @linkArgs

Write-Host "3/7 - Instalando dependências com lockfile..." -ForegroundColor Yellow
& $PnpmCli install --frozen-lockfile

Write-Host "4/7 - Executando validações e build local..." -ForegroundColor Yellow
& $PnpmCli check
& $PnpmCli test
& $PnpmCli build

Write-Host "5/7 - Enviando variáveis para Production, Preview e Development..." -ForegroundColor Yellow
Add-VercelEnv $publicValues @("production", "preview", "development")
Add-VercelEnv $secretValues @("production", "preview", "development")

Write-Host "6/7 - Revisando configuração do projeto antes da publicação..." -ForegroundColor Yellow
& $VercelCli project ls
Write-Host "A publicação de PRODUÇÃO vai criar uma URL pública. Digite PUBLICAR para confirmar." -ForegroundColor Yellow
$confirmation = Read-Host "Confirmação"
if ($confirmation -cne "PUBLICAR") { throw "Publicação cancelada pelo usuário." }

Write-Host "7/7 - Publicando em produção..." -ForegroundColor Yellow
& $VercelCli deploy --prod --yes
if ($LASTEXITCODE -ne 0) { throw "O deploy da Vercel falhou." }

Write-Host "Validando a URL pública: $ProductionUrl" -ForegroundColor Yellow
try {
  $health = Invoke-WebRequest -Uri ($ProductionUrl.TrimEnd('/') + "/api/health") -UseBasicParsing -TimeoutSec 30
  if ($health.StatusCode -ne 200) { throw "Health check retornou HTTP $($health.StatusCode)." }
  Write-Host "Deploy concluído e health check aprovado na conta Vercel recém-autenticada." -ForegroundColor Green
} catch {
  throw "O deploy terminou, mas o health check falhou em $ProductionUrl. Verifique o deployment na Vercel. Detalhes: $($_.Exception.Message)"
}
