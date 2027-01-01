<div align="center">

<img src="icon.png" width="96" alt="IDM EF2" />

# IDM EF2 (`gopeed-extension-ef2`)

Import and export IDM `.ef2` batch files and `ef2://` links in [Gopeed](https://github.com/GopeedLab/gopeed).

</div>

## Quick Start (How to Import Local `.ef2` Files)

Gopeed extensions do not add sidebar buttons or custom menu items — everything is triggered from Gopeed's **Create Task (`+`)** dialog:

1. Click **Create Task** (`+`) in Gopeed.
2. Enter **`ef2://pick`** in the download link box and click **Confirm** (leave *Direct Download* unchecked).
3. An **Import IDM .ef2 File** window will open. Drop or select one or more `.ef2` files (each drop appends to the list), then click **Import**.
4. Review the parsed file list in Gopeed and start downloading — every link keeps its own `Cookie`, `Referer`, `User-Agent`, Basic Auth, `POST` data, and custom headers.

> Tip: After running `ef2://pick` once, it stays in the **History** (`🕒`) button inside the Create Task box for one-click reuse.

## All Supported Inputs

Enter any of the following in Gopeed's **Create Task** dialog:

| Input | Action |
| :--- | :--- |
| `ef2://pick` | Open the desktop `.ef2` file picker window (drop or select multiple `.ef2` files, then click **Import**) |
| `ef2://paste` | Import `.ef2` blocks or `ef2://` links saved in extension settings (`Pasted .ef2 / ef2:// content`) |
| `ef2://<base64>` | Decode and import an `ef2://` link (supports `MotooriKashin/ef2` CLI flags, Base64 `.ef2` blocks, and optional `?name=<folder>`) |
| `https://example.com/list.ef2` | Fetch and parse an online `.ef2` batch file (toggleable in extension settings) |
| `ef2://export` | Export Gopeed HTTP/FTP tasks to `gopeed-tasks.ef2` (supports `?status=all\|active\|done\|error&name=...`) |
| `ef2://export-uri` | Export Gopeed HTTP/FTP tasks to `ef2://` links |
| Double-click `.ef2` *(Windows, optional)* | Open local `.ef2` files directly in Gopeed after running [`tools/windows/install.cmd`](tools/windows/install.cmd) |

> For `ef2://export` and `ef2://export-uri`, enable **Settings → Advanced → API** in Gopeed (and set the API URL/token in this extension's settings if customized).

## Features

- **Full header & credential preservation**: keeps `Cookie`, `Referer`, `User-Agent`, HTTP Basic Auth (`username` / `password`), FTP credentials, `postdata` (`POST`), and custom headers per file.
- **Broad encoding support**: handles UTF-8, UTF-8 BOM, UTF-16 LE/BE, and GB18030 (in `ef2://pick` and the Windows handler).
- **Multi-file `.ef2` batching**: group imported links into a folder or create independent tasks; deduplicates colliding filenames automatically.
- **Windows double-click `.ef2` & `ef2://` handler** (optional): run [`tools/windows/install.cmd`](tools/windows/install.cmd) (registers under `HKCU` only — no Administrator rights, no REST API, and no background daemon required). Run [`tools/windows/uninstall.cmd`](tools/windows/uninstall.cmd) to remove.

## Install

- **Extension Store**: search `IDM EF2` in Gopeed → **Extensions** → **Store**.
- **From Git**: in Gopeed → **Extensions** → click **Install from URL** (`🔗+`), enter `https://github.com/Saknutella/gopeed-extension-ef2`.
- **Local / Developer Mode (Desktop)**: in Gopeed → **Extensions**, rapidly click the top-right **Install from URL** link icon (`🔗+`) **5 times within 2 seconds** (keep clicking even after the popover opens). A **folder icon** (**Load local extension**) will appear next to it — click it and select this directory.

## Development & Tests

```bash
npm run build
npm test
GOPEED_BIN=/path/to/gopeed npm run test:all
```

## Format Example

```text
<
https://example.com/file.zip
cookie: token=xxx
referer: https://example.com/
User-Agent: Mozilla/5.0
>
```

## Disclaimer

Independent community extension, not affiliated with Tonec Inc. (Internet Download Manager / IDM) or the Gopeed team. Only handles `.ef2` / `ef2://` format parsing and export.

## License

[GPL v3.0](LICENSE)
