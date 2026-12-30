# Chart packs

`encodeChartPack(chart, { version? })` returns the versioned display binary.
`decodeChartPack(bytes)` returns a `ChartData` suitable for `MuniPlayer.load`,
`<muni-player>.load`, autoplay, the overview model, and SLIDE planning.

## Display binary v1

The header is ASCII `MCPK` and one version byte. The payload follows the field
order in `packages/core/src/pack/index.ts`. A little-endian CRC-32 covers the
header and payload. Readers reject unknown versions, invalid lengths, damaged
checksums, and trailing bytes. The total size limit is 64 MiB.

Records write required fields first. A bitmap selects optional values and a
second bitmap, when present, preserves explicitly undefined fields. Arrays and
maps carry unsigned base-128 varint counts, except the fixed-length `bpmDef`
(four numbers) and `metDef` (two). Enums and booleans use one byte.
Strings carry a count and varint UTF-16 code units. Numbers use compact integer
forms where possible, otherwise little-endian binary32 when exact and binary64
for the remaining values. Decoding preserves timing precision and negative zero.
Soflan prefix tables retain their typed arrays.

The decoded header sets `version` and `creator` to the empty string,
`sequenceId` to zero, and `progJudgeAer` to the parser default of 0.999. The
AER results are already present in note checkpoints. `title`, `artist`,
`waveFile`, and `jacketFile` are absent. Supply song assets and presentation
metadata separately. `NoteData.tag` becomes the empty string. `c2sFooter`,
`bpmTableX87`, `firstMsecX87`, and `finalMsecX87` are absent. The parsed judge
ticks, counts, timing, offsets, and note geometry are preserved.

The field table is typed against `ChartData`, so a new field does not compile until
it is either encoded or listed as omitted.

Increment the display format version when the record layout or defaults change.

## Sealed binary v2

`deriveChartKey(masterKey, id, revision)` returns the 32-byte key issued to a
client for one chart revision. It uses HKDF-SHA256 with UTF-8 salt
`muniplay-chart-key-v1` and UTF-8 `JSON.stringify([id, revision])` as info.

`sealChart(compressed, key)` accepts the display binary encoded as one raw
deflate stream (RFC 1951). The Node build uses zlib at level 9. Its envelope
header is ASCII `MCKE`, the version byte `2`, and a 32-byte salt. The salt is
HMAC-SHA256 keyed by the revision key over the entire compressed byte sequence,
which is exactly the plaintext passed to AES-GCM. Different compressions of the
same display binary therefore derive separate AES keys under the standard HMAC
and HKDF collision assumptions. The AES-256 key is derived from the revision key
with HKDF-SHA256, the content salt, and UTF-8 info `muniplay-chart-aes-key-v2`.

The envelope authenticates the complete header as AAD and appends AES-GCM
ciphertext and a 16-byte tag. The 12-byte IV is all zero. The same compressed
bytes and revision key produce identical envelopes. A change to the compressor
can change the compressed bytes. Changes to the sealed header or AAD require a
new envelope version and AES key derivation label.

`openChart(bytes, key)` authenticates the envelope before inflating and decoding
the payload. The synchronous inflater reads stored, fixed and dynamic blocks and
limits output to 64 MiB. It rejects malformed streams, truncation, out-of-bounds
references and trailing bytes. Browser clients need Web Crypto in a secure context.
Cloudflare Workers and Node use the same Web Crypto API.

Publish the sealed packs and manifest. Keep the archive, source index, and
master key server-side. The endpoint makes casual capture of chart contents
harder. Anyone who can obtain the revision key and debug the page can save the
decoded display data. The envelope exposes file sizes and equality of repeated
sealed content. An issued key remains usable with cached packs for that revision.

## Build, verify, and serve

The Node CLIs require `node:sqlite` and a built workspace.

```sh
npx tsc -b
node scripts/build-chart-kit.mjs --db "$ARCHIVE" --entries "$ENTRIES" --out "$KIT" --jobs 3
node scripts/verify-chart-kit.mjs --db "$ARCHIVE" --entries "$ENTRIES" --out "$KIT" --jobs 3
```

Set `MUNIPLAY_CHART_MASTER_KEY` in the process environment to 32 bytes
encoded as 64 hex characters or base64. The SQLite archive is opened read-only.
The JSON Lines input requires string `id`, string `revision`, and lower-case
SHA-256 `sha` for the uncompressed source. IDs and revisions are nonempty,
at most 256 UTF-16 code units, and exclude control characters and unpaired
surrogates. Optional `difficulty` (0–5) supplies the slot to `parseC2s`. When
omitted, parsing uses the chart header. Include the slot to reproduce loads
where MuniPlayer infers the difficulty from a filename.

The public manifest records `id`, `revision`, `path`, `size`, `sha256` of the
sealed file, `formatVersion` of the display binary and `sealVersion` of the
envelope. Each path is the
hex SHA-256 of UTF-8 `JSON.stringify([id, revision])` followed by `.mck`.
A rebuild regenerates bytes, reuses identical files, and writes the manifest
atomically. Build v2 into a fresh output directory when replacing v1. Publish
changed content with a new revision. Use a new revision or
a new publication directory when rotating the master key. The CLI keeps
one to three entries in flight and leaves previously published files in place.

A build locks its output folder. The verifier compares display fields, all autoplay judge events on a 60 Hz
grid, and the overview note marks. It reports both display binary and sealed
sizes, checks manifest versions, sizes and hashes, and
scans the output tree and sealed bytes for chart text markers and the master
key. Pass `--overview-module` to replace the built-in adapter with a file
exporting `getOverviewMarks(chart)`. A chart longer than one hour counts as an
autoplay difference.

Mount `handleKeyRequest(request, { masterKey, authorize })` from
`scripts/chart-kit/key-endpoint.mjs` on a server route. A GET with `id` and
`revision` returns JSON containing an unpadded base64url `key` and
`Cache-Control: no-store`. Implement `authorize({ request, id, revision })`
to check the published index, apply authorization, and rate-limit callers.
Return `true` to issue the key, `false` to deny access, or a `Response` such as
HTTP 429 with `Retry-After`. Decode the response key into a `Uint8Array` and
pass it to `openChart` with the downloaded bytes.
The [chart kit guide](./CHART_KIT.md#keys) describes the reference limiter.
