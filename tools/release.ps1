# Builds the Windows app for x64 and ARM64 and zips each into release/.
# Usage: npm run release   (then: gh release create vX.Y.Z release/*.zip)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
New-Item -ItemType Directory -Force release | Out-Null
npm run voice; if ($LASTEXITCODE) { throw 'voice engine setup failed' }
npm run pack; if ($LASTEXITCODE) { throw 'x64 pack failed' }
npm run pack:arm64; if ($LASTEXITCODE) { throw 'arm64 pack failed' }
foreach ($arch in 'x64', 'arm64') {
  $src = "dist/Rabbit in the Hat-win32-$arch"
  $zip = "release/Rabbit-in-the-Hat-$version-win-$arch.zip"
  if (Test-Path $zip) { Remove-Item $zip }
  Compress-Archive -Path $src -DestinationPath $zip
  "{0}  {1:N0} MB" -f $zip, ((Get-Item $zip).Length / 1MB)
}
