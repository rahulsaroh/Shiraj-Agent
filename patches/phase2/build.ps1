param([Parameter(Mandatory)][string]$CoreSource,[Parameter(Mandatory)][string]$AgentSource)
$ErrorActionPreference = 'Stop'
$metadata = Get-Content (Join-Path $PSScriptRoot 'sources.json') -Raw | ConvertFrom-Json
function Initialize-PhaseSource([string]$source,[string]$name) {
  if (Test-Path -LiteralPath $name) { throw "Destination exists $name" }
  $patch = Join-Path $PSScriptRoot "$name.patch"
  if ((Get-FileHash $patch).Hash -ne $metadata.$name.sha256) { throw "Patch mismatch $name" }
  git clone --no-checkout -- $source $name
  if ($LASTEXITCODE) { throw "Clone failed $name" }
  git -C $name checkout --detach $metadata.$name.revision
  if ($LASTEXITCODE) { throw "Revision unavailable $name" }
  git -C $name apply --check $patch
  if ($LASTEXITCODE) { throw "Patch incompatible $name" }
  git -C $name apply $patch
  if ($LASTEXITCODE) { throw "Patch failed $name" }
}
Initialize-PhaseSource $AgentSource 'aionrs-phase2'
Initialize-PhaseSource $CoreSource 'aioncore-proto'
$quotaPatch = Join-Path $PSScriptRoot 'provider-quota.patch'
if ((Get-FileHash $quotaPatch).Hash -ne $metadata.providerQuotaSha256) { throw 'Provider quota patch mismatch' }
git -C aioncore-proto apply --check $quotaPatch
if ($LASTEXITCODE) { throw 'Provider quota patch incompatible' }
git -C aioncore-proto apply $quotaPatch
if ($LASTEXITCODE) { throw 'Provider quota patch failed' }
Push-Location aioncore-proto
try {
  cargo build --locked --bin aioncore -p aionui-app
  if ($LASTEXITCODE) { throw 'AionCore build failed' }
} finally { Pop-Location }
