<div align="center">

<img src="icon.png" width="96" alt="IDM EF2" />

# IDM EF2 (`gopeed-extension-ef2`)

Import and export IDM `.ef2` batch files and `ef2://` links in [Gopeed](https://github.com/GopeedLab/gopeed).

</div>

## Features

- **`ef2://` protocol links**: resolves `ef2://<base64>` URIs (both `MotooriKashin/ef2` CLI flags and Base64-encoded `.ef2` blocks, plus optional `?name=<folder>`).
- **Online `.ef2` URLs**: parses `http(s)://.../*.ef2` links directly into Gopeed tasks (toggleable in extension settings).
- **Local `.ef2` import**:
  - **Windows double-click `.ef2` & `ef2://` handler** (`tools/windows/install.cmd`) — double-click any local `.ef2` file (or click it in your browser download bar) to open it straight in Gopeed via `gopeed:///create`, with zero REST API setup, zero admin rights, and zero background daemon.
  - `ef2://pick` — opens a desktop WebView file picker with multi-file drag-and-drop (appends multiple `.ef2` files before importing), UTF-8 / UTF-16 / GB18030 decoding, and clipboard paste.
  - `ef2://paste` — parses `.ef2` blocks or `ef2://` links pasted into extension settings (works on all platforms, including single-line inputs).
- **Preserve headers & credentials**: keeps `Cookie`, `Referer`, `User-Agent`, HTTP Basic Auth (`username` / `password`), FTP credentials, `postdata` (`POST`), and custom headers per file.
- **Export tasks**: resolve `ef2://export` or `ef2://export-uri` (with Gopeed's REST API enabled) to download your HTTP/FTP task list as a `.ef2` file or `ef2://` links.

## Usage

Create a new task in Gopeed using any of the following inputs:

| Input | Action |
| :--- | :--- |
| Double-click `.ef2` *(Windows, optional)* | Open local `.ef2` files directly in Gopeed after running `tools/windows/install.cmd` |
| `https://example.com/list.ef2` | Fetch and parse an online `.ef2` batch file |
| `ef2://<base64>` | Decode and import an `ef2://` link |
| `ef2://pick` | Open a desktop file picker (drop or select multiple `.ef2` files, then click Import) |
| `ef2://paste` | Import `.ef2` / `ef2://` content saved in extension settings |
| `ef2://export` | Export Gopeed HTTP/FTP tasks to `gopeed-tasks.ef2` (supports `?status=all\|active\|done\|error&name=...`) |
| `ef2://export-uri` | Export Gopeed HTTP/FTP tasks to `ef2://` links |

> For `ef2://export` and `ef2://export-uri`, enable **Settings → Advanced → API** in Gopeed (and set the API URL/token in this extension's settings if customized).

## Windows Double-Click `.ef2` Setup (Optional)

Because Gopeed extensions run in a sandbox without direct disk access, you can optionally register `.ef2` files and `ef2://` links on Windows so double-clicking any `.ef2` file opens it directly in Gopeed:

1. Run [`tools/windows/install.cmd`](tools/windows/install.cmd) (registers under `HKCU` only — no Administrator rights or background service required).
2. Double-click any `.ef2` file (or click it directly in your browser's download bar) → Gopeed opens the Create Task dialog pre-filled and ready to download.
3. To remove at any time, run [`tools/windows/uninstall.cmd`](tools/windows/uninstall.cmd).

## Install

- **Extension Store**: search `IDM EF2` in Gopeed → **Extensions** → **Store**.
- **From Git**: in Gopeed → **Extensions** → click **Install from URL** (`🔗+`), enter `https://github.com/Saknutella/gopeed-extension-ef2`.
- **Local / Developer Mode (Desktop)**: in Gopeed → **Extensions**, rapidly click the top-right **Install from URL** link icon (`🔗+`) **5 times within 2 seconds** (keep clicking the icon even after the popover opens). A **folder icon** (**Load local extension**) will appear next to it — click it and select this directory.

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
