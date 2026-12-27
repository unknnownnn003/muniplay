# Studio 曲包 / Studio song packs

在 Studio 的「官方谱面」快捷弹层或「谱面」抽屉点「导入曲包 (.zip)」，也可以把 ZIP 拖进 Studio。导入后，在曲库搜索曲名、曲师或包名，点难度即可加载。展开「管理曲包」可以查看和删除曲包。同名 ZIP（忽略大小写）会替换旧包。保留 ZIP 名、歌曲目录和谱面路径，替换后仍能查到原来的最佳成绩。若浏览器无法保存，Studio 会提示曲包仅在本次会话可用。

Use **Import song pack (.zip)** in the Official popover or Charts drawer, or drop a ZIP onto Studio. Search for the title, artist or pack, then select a difficulty. Open **Manage song packs** to view or delete packs. A ZIP with the same name, ignoring case, replaces the previous import. Keep the ZIP name, song folder and chart path to retain best scores when replacing a pack. Studio will tell you if the pack is available for the current session only.

## 制作 / Create a pack

1. 每首歌建一个文件夹，放入 `.c2s`、`.sus` 或 `.ugc` 谱面。一首歌可以有多张谱面。文件名中的 `_03` 表示 MASTER（`00` BASIC、`01` ADVANCED、`02` EXPERT、`04` ULTIMA、`05` WORLD’S END）。可以加入 `Music.xml` 补充曲名、曲师和各难度等级。Studio 也会读取谱面头部，找不到曲名时使用文件夹名。<br>
   Give each song its own folder with one or more charts. A filename ending in `_03.c2s` indicates MASTER. You can add `Music.xml` for the title, artist and levels. Studio also reads chart headers and falls back to the folder name for the title.
2. 把音频（`.mp3`、`.ogg`、`.wav`、`.flac`、`.m4a`）和封面（`.png`、`.jpg`、`.webp`）放在谱面旁。多份音频时选最大的。缺音频会播放节拍引导音，缺封面会显示占位。<br>
   Place the audio and cover next to the charts. Studio picks the largest audio file, plays guide audio when needed, and uses a placeholder for a missing cover.
3. 用系统自带或常用压缩工具选 **ZIP**，关闭加密。可以把整个外层目录一起压缩，Studio 会找到各层的歌曲文件夹。每张谱面最多 2 MiB，每张封面 4 MiB，每首歌的音频 64 MiB。<br>
   Use your usual archive tool to create an unencrypted ZIP. An outer folder is fine and the archive can hold many songs. The limit per chart is 2 MiB, per cover 4 MiB, and per audio file 64 MiB.

```text
Night Observatory.zip
├─ songs.json                 (可选 / optional)
└─ Selections/
   ├─ Paper Satellites/
   │  ├─ 0001_02.c2s
   │  ├─ 0001_03.c2s
   │  ├─ orbit.ogg
   │  └─ cover.webp
   └─ Telescope Courtyard/
      ├─ courtyard.sus
      └─ Music.xml
```

## 可选曲目清单 / Optional song list

在 ZIP 根目录放 UTF-8 的 `songs.json`。它列出要导入的歌曲，每项必须有 `charts`，其中的谱面放在同一文件夹。其余字段可省略，Studio 会从歌曲文件夹推断。用 `null` 表示该曲不带音频或封面。路径相对 ZIP 根目录，使用 `/`，大小写与 ZIP 中的路径一致。

Place a UTF-8 `songs.json` at the ZIP root to list the songs to import. Every song needs a `charts` array, with its charts in the same folder. All other fields are optional and override inferred values. Use `null` to omit audio or a cover. Paths are relative to the ZIP root, use `/`, and are case-sensitive.

```json
[
  {
    "title": "Paper Satellites",
    "artist": "Orbit Kite",
    "charts": [
      "Selections/Paper Satellites/0001_02.c2s",
      "Selections/Paper Satellites/0001_03.c2s"
    ],
    "audio": "Selections/Paper Satellites/orbit.ogg",
    "jacket": "Selections/Paper Satellites/cover.webp"
  },
  { "charts": ["Selections/Telescope Courtyard/courtyard.sus"] }
]
```
