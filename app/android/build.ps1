param(
  [Parameter(Mandatory = $true)][string]$Version,
  [int]$VersionCode = 0,
  [string]$AndroidSdk = '',
  [string]$JdkBin = '',
  [string]$KeyStore = '',
  [string]$PassFile = '',
  [string]$OutDir = '',
  [string]$BuildTools = '',
  [string]$Platform = '',
  [switch]$UnsignedOnly,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$project = Split-Path -Parent $root

# --- toolchain discovery (works on a dev box and on a CI runner) ---
if (-not $AndroidSdk) {
  if ($env:ANDROID_SDK_ROOT) { $AndroidSdk = $env:ANDROID_SDK_ROOT }
  elseif ($env:ANDROID_HOME) { $AndroidSdk = $env:ANDROID_HOME }
  else { $AndroidSdk = 'E:\AI\Codex\tools\android-use\0.1.0\android-sdk' }
}
if (-not $JdkBin) {
  if ($env:JAVA_HOME) { $JdkBin = Join-Path $env:JAVA_HOME 'bin' }
  else { $JdkBin = 'E:\AI\Codex\tools\android-use\0.1.0\jdk21\bin' }
}
if (-not (Test-Path $AndroidSdk)) { throw "Android SDK not found: $AndroidSdk" }
if (-not (Test-Path (Join-Path $JdkBin 'javac.exe'))) { throw "javac not found in: $JdkBin" }
$env:JAVA_HOME = Split-Path -Parent $JdkBin
$env:PATH = "$JdkBin;$env:PATH"

# build-tools selection: need both d8.bat and aapt.exe (aapt1 is used for packaging,
# so build-tools without it are skipped). -BuildTools pins a version, e.g. 36.0.0
$btRoot = Join-Path $AndroidSdk 'build-tools'
if (-not (Test-Path $btRoot)) { throw "build-tools missing under $AndroidSdk" }
$bt = Get-ChildItem $btRoot -Directory |
  Where-Object { (Test-Path (Join-Path $_.FullName 'd8.bat')) -and (Test-Path (Join-Path $_.FullName 'aapt.exe')) }
if ($BuildTools) {
  $bt = $bt | Where-Object { ($_.Name -eq $BuildTools) -or ($_.Name -like "$BuildTools.*") }
}
$tools = $bt | Sort-Object { [version]$_.Name } -Descending |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $tools) {
  $hint = if ($BuildTools) { " (requested: $BuildTools)" } else { '' }
  throw "no build-tools with d8.bat and aapt.exe$hint"
}

# android.jar: sdkmanager layout is platforms/<ver>/android.jar,
# the portable SDK may nest it as platforms/<ver>/<ver>/android.jar
# -Platform pins it, e.g. android-36; otherwise the largest jar on disk wins
$platRoot = Join-Path $AndroidSdk 'platforms'
$platDirs = if ($Platform) {
  $p = Join-Path $platRoot $Platform
  if (-not (Test-Path $p)) { throw "platform not found: $p" }
  @(Get-Item $p)
} else { @($platRoot) }
$jar = $null
foreach ($d in $platDirs) {
  $j = Get-ChildItem $d -Recurse -Filter 'android.jar' -ErrorAction SilentlyContinue |
    Sort-Object Length -Descending | Select-Object -First 1 -ExpandProperty FullName
  if ($j) { $jar = $j; break }
}
if (-not $jar) { throw 'android.jar not found (install platforms;android-36)' }
# one line so CI logs show exactly which toolchain built the apk
Write-Host ("TOOLCHAIN build-tools=" + (Split-Path -Leaf $tools) + " platform=" + (Split-Path -Leaf (Split-Path -Parent $jar)) + " sdk=" + $AndroidSdk)

# --- version code: major*10000 + minor*100 + patch (monotonic, order-safe) ---
# CI always passes both: .github/workflows/release.yml bumps the patch part of
# latest.json and rebuilds on every push that touches app/ (manual run for minor).
if ($VersionCode -le 0) {
  $p = $Version.TrimStart('v').Split('.')
  while ($p.Count -lt 3) { $p += '0' }
  $VersionCode = [int]$p[0] * 10000 + [int]$p[1] * 100 + [int]$p[2]
}

if (-not $UnsignedOnly) {
# --- signing material: param, then env (CI), then local default ---
if (-not $KeyStore) {
  if ($env:LITEFLIX_KEYSTORE) { $KeyStore = $env:LITEFLIX_KEYSTORE }
  else { $KeyStore = Join-Path $root 'signing\liteflix.keystore' }
}
if (-not $PassFile) {
  if ($env:LITEFLIX_PASSFILE) { $PassFile = $env:LITEFLIX_PASSFILE }
  else { $PassFile = Join-Path $root 'signing\password.txt' }
}
if (-not (Test-Path -LiteralPath $KeyStore)) { throw "keystore missing: $KeyStore" }
if (-not (Test-Path -LiteralPath $PassFile)) { throw "keystore password file missing: $PassFile" }

}
$work = "$root\build"
$out = if ($OutDir) { $OutDir } else { "$project\dist" }
foreach ($generated in @("$work\classes", "$work\dex")) {
  if (Test-Path -LiteralPath $generated) {
    $resolved = (Resolve-Path -LiteralPath $generated).Path
    if ($resolved -ne $generated -or (Get-Item -LiteralPath $generated).LinkType) { throw "Unsafe build directory" }
    Remove-Item -LiteralPath $generated -Recurse -Force
  }
}
New-Item -ItemType Directory -Force -Path "$work\classes", "$work\dex", "$root\res\drawable", $out | Out-Null
# assets is generated: wipe it so dead files from older builds never ship
$assets = Join-Path $root 'assets'
if (Test-Path $assets) { Remove-Item $assets -Recurse -Force }
New-Item -ItemType Directory -Force -Path $assets | Out-Null

# Source guard (added after the 2026-12-13 truncated-source incident):
# snapshot + integrity check before every build. ASCII only on purpose:
# PowerShell reads this file as ANSI, so non-ASCII text breaks parsing.
$repo = Split-Path -Parent $project
$guard = Join-Path $repo 'tools\safe_edit.py'
if (Test-Path $guard) {
  & python $guard snap --quiet
  if ($LASTEXITCODE -ne 0) { throw 'source snapshot failed' }
  & python $guard check
  if ($LASTEXITCODE -ne 0) { throw 'source check failed: critical source file empty or broken, build stopped' }
}
# aapt1 in build-tools 36 ignores --version-code/--version-name, so the
# manifest is patched into the work dir instead of editing the source file.
$manifest = Join-Path $work 'AndroidManifest.xml'
$man = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'AndroidManifest.xml')
$man = [regex]::Replace($man, 'android:versionCode="[^"]*"', ('android:versionCode="' + $VersionCode + '"'))
$man = [regex]::Replace($man, 'android:versionName="[^"]*"', ('android:versionName="' + $Version + '"'))
[IO.File]::WriteAllText($manifest, $man, (New-Object System.Text.UTF8Encoding($false)))
$webFiles = @('index.html','icon.svg','manifest.webmanifest','sw.js','catalog-data.js','library.js','store.js','remote.js','app.js','vod-quality.js','playback-resume.js','playback-recovery.js','settings.js','source-lines.js','health.js','mac-source.js','live.js','hls.min.js')
foreach ($f in $webFiles) { $src = Join-Path $project $f; if (Test-Path $src) { Copy-Item $src $assets -Force } else { throw "Missing release asset: $f" } }
& "$tools\aapt.exe" package -f -M $manifest -S "$root\res" -A $assets -I $jar -F "$work\resources.apk"
if ($LASTEXITCODE -ne 0) { throw 'aapt failed' }
$sources = Get-ChildItem "$root\src" -Recurse -Filter *.java | ForEach-Object FullName
& "$JdkBin\javac.exe" -encoding UTF-8 -source 8 -target 8 -nowarn -cp $jar -d "$work\classes" $sources
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }
$classes = Get-ChildItem "$work\classes" -Recurse -Filter *.class | ForEach-Object FullName
& "$tools\d8.bat" --lib $jar --output "$work\dex" $classes
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }
Copy-Item "$work\resources.apk" "$work\unsigned.apk" -Force
Push-Location "$work\dex"
try { & "$tools\aapt.exe" add "$work\unsigned.apk" classes.dex } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw 'aapt add failed' }
& "$tools\zipalign.exe" -f 4 "$work\unsigned.apk" "$work\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }
if ($UnsignedOnly) {
  $preview = Join-Path $out "LiteFlix-$Version-UNSIGNED.apk"
  if (Test-Path -LiteralPath $preview) { throw "Preview already exists" }
  Copy-Item -LiteralPath "$work\aligned.apk" -Destination $preview
  Write-Host "UNSIGNED_PREVIEW $preview"
  return
}
$apk = Join-Path $out "LiteFlix-Android-v$Version-TEST.apk"
if (Test-Path -LiteralPath $apk) {
  if ($Force) { Remove-Item -LiteralPath $apk -Force }
  else { throw "artefact already exists: $apk (use -Force to overwrite)" }
}
& "$tools\apksigner.bat" sign --ks $KeyStore --ks-key-alias liteflix --ks-pass "file:$PassFile" --out $apk "$work\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'sign failed' }
& "$tools\apksigner.bat" verify $apk
if ($LASTEXITCODE -ne 0) { throw 'verify failed' }

if ($env:GITHUB_ACTIONS -eq 'true' -or ([xml]$man).manifest.package -eq 'app.liteflix.mobile') {
  $cert = & "$tools\apksigner.bat" verify --print-certs $apk
  if ($LASTEXITCODE -ne 0 -or -not ($cert -match '^Signer #1 certificate SHA-256 digest: 1ca02f6a155fcfc4a07c6b980ad928edf8bd44cdb4dc39d67d46297610906a73$')) {
    throw 'Unexpected release signing certificate'
  }
}

# machine-readable summary (the release workflow reads these lines)
$size = (Get-Item -LiteralPath $apk).Length
$hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLower()
Write-Host "BUILD_OK version=$Version code=$VersionCode size=$size sha256=$hash apk=$apk"
Get-Item -LiteralPath $apk | Select-Object FullName, Length
