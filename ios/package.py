from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import subprocess
import zipfile
import plistlib
from split_page import split_page
from PIL import Image, ImageDraw

apk, output = map(Path, sys.argv[1:])
if not apk.is_file() or apk.suffix != ".apk" or output.suffix != ".ipa":
    sys.exit("Expected an existing personal APK and an output .ipa path")
output.parent.mkdir(parents=True, exist_ok=True)
root = Path(__file__).resolve().parent
lld = (
    Path(subprocess.check_output(["rustc", "--print", "sysroot"], text=True).strip())
    / "lib/rustlib/x86_64-pc-windows-msvc/bin/rust-lld.exe"
)
# Minimal link interfaces for the system libraries loaded on device.
libs = {
    "System": "dyld_stub_binder",
    "objc": "__objc_empty_cache _objc_alloc _objc_autoreleasePoolPop _objc_autoreleasePoolPush _objc_msgSend _objc_release _objc_retain _objc_retainAutoreleasedReturnValue _objc_storeStrong _objc_unsafeClaimAutoreleasedReturnValue",
    "Foundation": "_NSStringFromClass _OBJC_CLASS_$_NSBundle _OBJC_CLASS_$_NSObject _OBJC_METACLASS_$_NSObject",
    "CoreFoundation": "___CFConstantStringClassReference",
    "UIKit": "_UIApplicationMain _OBJC_CLASS_$_UIScreen _OBJC_CLASS_$_UIViewController _OBJC_CLASS_$_UIWindow",
    "WebKit": "_OBJC_CLASS_$_WKWebView _OBJC_CLASS_$_WKWebViewConfiguration",
}
with TemporaryDirectory() as temp:
    d = Path(temp)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "ziglang",
            "cc",
            "-target",
            "aarch64-ios.16.0",
            "-fobjc-arc",
            "-O2",
            "-c",
            root / "main.m",
            "-o",
            "main.o",
        ],
        cwd=d,
        check=True,
    )
    for lib, symbols in libs.items():
        path = (
            f"/usr/lib/lib{lib}.dylib"
            if lib in ("System", "objc")
            else f"/System/Library/Frameworks/{lib}.framework/{lib}"
        )
        (d / f"{lib}.tbd").write_text(f"""--- !tapi-tbd
tbd-version: 4
targets: [ arm64-ios ]
install-name: '{path}'
exports:
  - targets: [ arm64-ios ]
    symbols: [ {", ".join(symbols.split())} ]
...
""")
    subprocess.run(
        [
            lld,
            "-flavor",
            "darwin",
            "-arch",
            "arm64",
            "-platform_version",
            "ios",
            "16.0",
            "17.0",
            "-adhoc_codesign",
            "-o",
            "MuniPlay",
            "main.o",
            *[f"{lib}.tbd" for lib in libs],
        ],
        cwd=d,
        check=True,
    )
    info = dict(
        CFBundleIdentifier="app.muniplay.personal",
        CFBundleName="MuniPlay",
        CFBundleExecutable="MuniPlay",
        CFBundlePackageType="APPL",
        CFBundleInfoDictionaryVersion="6.0",
        CFBundleShortVersionString="1.0.3",
        CFBundleVersion="4",
        MinimumOSVersion="16.0",
        CFBundleSupportedPlatforms=["iPhoneOS"],
        UIDeviceFamily=[1, 2],
        LSRequiresIPhoneOS=True,
        UIRequiredDeviceCapabilities=["arm64"],
        UILaunchScreen={},
        UIRequiresFullScreen=True,
        UIStatusBarHidden=True,
        UIViewControllerBasedStatusBarAppearance=False,
        UISupportedInterfaceOrientations=[
            "UIInterfaceOrientation" + v
            for v in (
                "Portrait",
                "LandscapeLeft",
                "LandscapeRight",
                "PortraitUpsideDown",
            )
        ],
        CFBundleIconFiles=["Icon60", "Icon76", "Icon83.5"],
    )
    (d / "Info.plist").write_bytes(plistlib.dumps(info))
    # Studio favicon at iPhone and iPad icon sizes.
    icon = Image.new("RGB", (1024, 1024), "#0b0f17")
    draw = ImageDraw.Draw(icon)
    draw.polygon(
        [
            (round(x * 32), round(y * 32))
            for x, y in [
                (6, 23),
                (11, 9),
                (14.2, 9),
                (17, 17.2),
                (19.8, 9),
                (23, 9),
                (26, 23),
                (22.9, 23),
                (21.2, 14.6),
                (18.4, 23),
                (15.6, 23),
                (12.8, 14.6),
                (11.1, 23),
            ]
        ],
        fill="#3ac4ff",
    )
    draw.rounded_rectangle((192, 816, 832, 880), 32, fill="#f5c84c")
    for name, size in [
        ("60@2x", 120),
        ("60@3x", 180),
        ("76@2x", 152),
        ("83.5@2x", 167),
    ]:
        icon.resize((size, size), Image.Resampling.LANCZOS).save(d / f"Icon{name}.png")
    resources = split_page(apk, d)
    prefix = "Payload/MuniPlay.app/"
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as z:
        for file in [d / "MuniPlay", d / "Info.plist", *d.glob("*.png"), *resources]:
            entry = zipfile.ZipInfo(prefix + file.name)
            entry.create_system = 3
            entry.external_attr = (
                0o100755 if file.name == "MuniPlay" else 0o100644
            ) << 16
            z.writestr(entry, file.read_bytes(), zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(output) as z:
        assert z.testzip() is None and all(
            z.read(prefix + f.name) == f.read_bytes() for f in resources
        )
