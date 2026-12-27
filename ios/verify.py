"""Compare all embedded resources with the input APK, including chart and audio files."""

import base64
import json
import plistlib
import re
import sys
from zipfile import ZipFile

apk, ipa = sys.argv[1:]
root = "Payload/MuniPlay.app/"
assets = "assets/www/game-assets/"
with ZipFile(apk) as src, ZipFile(ipa) as dst:
    if dst.testzip() is not None:
        raise ValueError("IPA CRC failure")
    info = plistlib.loads(dst.read(root + "Info.plist"))
    exe = dst.getinfo(root + info["CFBundleExecutable"])
    if not (exe.external_attr >> 16) & 0o111:
        raise ValueError("Missing executable permission")
    expected = {
        name[len(assets) :]
        for name in src.namelist()
        if name.startswith(assets) and not name.endswith("/")
    }
    for page in ("index.html", "lite.html"):
        html = dst.read(root + page)
        files = json.loads(re.search(rb"const files=(.*?);", html)[1])
        if set(files) != expected:
            raise ValueError(f"{page} resource list differs from APK")
    for path, file in files.items():
        payload = dst.read(root + file).split(b'"')[1]
        if base64.b64decode(payload, validate=True) != src.read(assets + path):
            raise ValueError(path)
    songs = json.loads(src.read(assets + "charts/index.json"))["songs"]
    print(
        len(expected),
        "resources,",
        len(songs),
        "songs,",
        sum(len(s["difficulties"]) for s in songs),
        "charts",
    )
