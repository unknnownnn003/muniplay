from pathlib import Path
import base64
import json
import re
import zipfile


def split_page(apk, folder):
    assets = {}
    with zipfile.ZipFile(apk) as z:
        root = "assets/www/"
        page = z.read(root + "index.html").decode()
        js = z.read(root + re.search(r'src="\.?/(assets/[^"]+.js)"', page)[1]).decode()
        css = z.read(
            root + re.search(r'href="\.?/(assets/[^"]+.css)"', page)[1]
        ).decode()
        for path in z.namelist():
            if not path.startswith(root + "game-assets/") or path.endswith("/"):
                continue
            file = f"resource{len(assets)}.js"
            assets[path[len(root + "game-assets/") :]] = file
            payload = base64.b64encode(z.read(path)).decode()
            (folder / file).write_text(
                'document.currentScript.payload="' + payload + '";', encoding="ascii"
            )
    if "charts/index.json" not in assets:
        raise ValueError(
            "Expected a personal APK containing game-assets/charts/index.json"
        )
    loader = (Path(__file__).parent / "loader.js").read_text(encoding="utf8")
    loader = loader.replace("/*FILES*/", json.dumps(assets))

    # Read the library independently of the graphics pack, including after a WebKit restart.
    def patch(old, new):
        nonlocal js
        if js.count(old) != 1:
            raise ValueError(old)
        js = js.replace(old, new)

    # Vite renames locals between releases. Require exactly one matching call site.
    def unique(pattern):
        matches = list(re.finditer(pattern, js))
        if len(matches) != 1:
            raise ValueError(
                f"Unsupported APK bundle, expected one match for {pattern}"
            )
        return matches[0]

    catalog = unique(r"const ([\w$]+)=([\w$]+)\?(await [\w$]+\([\w$]+,\2\)):\[\];if\(")
    patch(catalog[0], f"const {catalog[1]}={catalog[3]};if(")
    patch(
        'location.protocol==="file:"&&!("muniplayAssets"in window)',
        "window.libraryOnly",
    )
    decoder = unique(
        r'async function ([\w$]+)(\([\w$]+,[\w$]+\)\{)(?=if\(typeof createImageBitmap=="function"&&typeof fetch=="function"\))'
    )
    patch(
        decoder[0],
        """let imageQueue=Promise.resolve();
function """
        + decoder[1]
        + """(...args){
 const result=imageQueue.then(()=>decodeIOSImage(...args));
 imageQueue=result.catch(()=>{});
 return result;
}
async function decodeIOSImage"""
        + decoder[2],
    )
    patch(
        'return await createImageBitmap(i,{premultiplyAlpha:"none"})',
        """const url=URL.createObjectURL(i);
      try {const img=new Image();img.src=url;await img.decode();return img}
      finally {URL.revokeObjectURL(url)}""",
    )
    page = (
        page[: re.search(r'<link rel="preconnect"|<script type="module"', page).start()]
        + "<style>"
        + css
        + "</style>"
        + page[page.index("</head>") :]
    )
    page = page.replace(
        "</body>",
        "<script>"
        + loader
        + '</script><script type="module">'
        + js.replace("</script", "<\\/script")
        + "</script></body>",
    )
    (folder / "index.html").write_text(page, encoding="utf8")
    lite = page.replace(
        "window.libraryOnly=location.hash==='#library';", "window.libraryOnly=true;"
    )
    (folder / "lite.html").write_text(lite, encoding="utf8")
    return [
        folder / "index.html",
        folder / "lite.html",
        *[folder / file for file in assets.values()],
    ]
