# Installing Rabbit in the Hat on another Windows PC

Written so Claude (or a person) on the table laptop can follow it. Nothing needs installing besides the app itself:
no Node, no npm, no GitHub account. The repo is public.

**By hand:** open https://github.com/notyourliberal26/rabbit-in-the-hat/releases/latest, download the
`win-x64` zip (`win-arm64` for Snapdragon laptops), Extract All, and run `Rabbit in the Hat.exe`.

## Steps (for Claude)

1. Nothing to sign in to. If `gh` is installed it can be used for step 2; otherwise use the
   `Invoke-WebRequest` line below.

2. Download the build for this PC's processor. On a Snapdragon / ARM laptop `$env:PROCESSOR_ARCHITECTURE` is
   `ARM64`; otherwise it is `AMD64` (use x64).
   ```powershell
   $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
   $dl = Join-Path $env:TEMP 'rabbit-dl'; New-Item -ItemType Directory -Force $dl | Out-Null
   gh release download --repo notyourliberal26/rabbit-in-the-hat --pattern "*win-$arch.zip" --dir $dl --clobber
   # without gh:
   # $rel = Invoke-RestMethod https://api.github.com/repos/notyourliberal26/rabbit-in-the-hat/releases/latest
   # $asset = $rel.assets | Where-Object name -like "*win-$arch.zip"
   # Invoke-WebRequest $asset.browser_download_url -OutFile (Join-Path $dl $asset.name)
   ```

3. Unzip into the user's programs folder. Replacing an older copy is safe: player data is not stored there.
   ```powershell
   $dest = Join-Path $env:LOCALAPPDATA 'Programs'
   $app  = Join-Path $dest "Rabbit in the Hat-win32-$arch"
   if (Test-Path $app) { Remove-Item $app -Recurse -Force }
   Expand-Archive (Get-ChildItem $dl -Filter *.zip | Select-Object -First 1).FullName -DestinationPath $dest
   ```

4. Put shortcuts on the desktop and in the Start menu:
   ```powershell
   $exe = Join-Path $app 'Rabbit in the Hat.exe'
   $sh = New-Object -ComObject WScript.Shell
   foreach ($dir in [Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')) {
     $lnk = $sh.CreateShortcut((Join-Path $dir 'Rabbit in the Hat.lnk'))
     $lnk.TargetPath = $exe; $lnk.WorkingDirectory = $app; $lnk.IconLocation = $exe; $lnk.Save()
   }
   ```

5. Start it: `Start-Process $exe`. Windows SmartScreen may warn that the app is unrecognized (it is not code
   signed): choose **More info → Run anyway**. That is the person's click to make, not Claude's.

## Voice commands

They work out of the box if the laptop has a microphone. If the 🎤 button is crossed out, check Windows Settings > Privacy &
security > Microphone: "Microphone access" and "Let desktop apps access your microphone" both need to be on.

Using the wrong microphone? Tap 🎤 Microphone on the home screen (or Menu > Microphone), pick one and talk: the bar jumps
for the one that hears you. The choice is remembered.

## Updating

Run steps 2–3 again. The newest release is downloaded by default.

## Where data lives

The roster, decks, game history and settings are in `%APPDATA%\Rabbit in the Hat\`. Copy that folder from
another PC to bring the roster along (with the app closed on both).

## Making a new release (on the dev PC)

```powershell
npm run release
gh release create v0.1.1 release/*.zip --title "v0.1.1" --notes "What changed"
```
Bump `version` in package.json first so the zip names match.
