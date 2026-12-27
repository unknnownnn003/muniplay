# Personal IPA on Windows

This experimental sideload build wraps the web content in a trusted MuniPlay personal APK using WKWebView. The APK determines the Studio code, graphics, songs, charts and audio. Rebuild the APK first if the user needs newer Studio changes. A separate Git worktree may have no release files. Pass the path to the existing APK directly.

## Build and check

Run in PowerShell from the repository root on x64 Windows. The tested tools are Python 3.13 and Rust 1.95 with the stable x86_64-pc-windows-msvc toolchain. The script locates rust-lld through rustc. Python installs Zig and Pillow in the temporary environment below.

~~~powershell
$venv = Join-Path $env:TEMP 'muniplay-ipa-venv'
python -m venv $venv
$py = Join-Path $venv 'Scripts/python.exe'
& $py -m pip install ziglang==0.14.1 Pillow==12.1.1
$apk = 'release/MuniPlay-personal.apk'
$ipa = 'release/MuniPlay-personal-ios.ipa'
& $py ios/package.py $apk $ipa
if ($LASTEXITCODE) { throw 'IPA build failed' }
& $py ios/verify.py $apk $ipa
if ($LASTEXITCODE) { throw 'IPA verification failed' }
~~~

Use a fresh output name to preserve previous builds. The v4 baseline is version 1.0.3 build 4. Update the two bundle version fields in package.py for a new release. Keep generated files and signing material outside Git.

The verifier checks the ZIP, executable permission, both pages' resource lists and decoded bytes against the APK. The original personal APK and 0.1.3 test1/test2 each contained 216 resources, 3 songs and 14 charts. Counts depend on the input.

## Device acceptance

The output targets arm64 iOS 16+ and requires re-signing. Install with Sideloadly using the same account and bundle identifier for updates. Confirm on a device that a cold launch shows the arcade HUD, character and stage, the offline picker lists the APK songs, and changing difficulty loads the chart with audible BGM. Check touch input and a second launch. Archive validation alone cannot establish device compatibility.

## Maintenance

- main.m opens index.html with read access to its bundle directory. After WebKit process termination it opens lite.html once. Recovery keeps songs and charts but skips the graphics pack. Declarations.h models the arm64 ABI when UIKit headers are unavailable. Preserve the NSObject isa slot before delegate ivars.
- split_page.py adapts the APK's compiled Studio bundle. It serializes image decoding and uses HTML images to reduce WebKit GPU pressure. loader.js reads local resource scripts on demand. The song catalog loads independently of the graphics pack.
- If the bundle pattern checks fail, inspect the input APK's assets/www/index.html and referenced JavaScript. Update the transforms to match the Studio source and rerun both commands. Verify each page in WebKit by awaiting window.__MUNIPLAY__.readyPromise, checking getOfficialCatalog() and calling loadOfficial(musicId, difficultyId) on that handle. The full page should also return a populated getAssetPack().
