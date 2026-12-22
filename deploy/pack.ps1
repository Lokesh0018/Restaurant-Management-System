# Run on your Windows PC (PowerShell) to make rms-deploy.tgz for uploading to the VPS.
# Leaves out node_modules, build output, local data and every .env file (secrets stay on each machine).
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  tar -czf rms-deploy.tgz `
    --exclude=node_modules --exclude=web/dist --exclude=server/.data `
    --exclude=.env --exclude=deploy/.env --exclude=deploy/backups --exclude=rms-deploy.tgz `
    package.json package-lock.json Dockerfile .dockerignore database server web deploy docs README.md
  Write-Host "Created $root\rms-deploy.tgz"
} finally { Pop-Location }
