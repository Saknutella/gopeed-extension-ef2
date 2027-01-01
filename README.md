<div align="center">

<img src="icon.png" width="96" alt="IDM EF2" />

# IDM EF2 (`gopeed-extension-ef2`)

Import and export IDM `.ef2` batch files and `ef2://` links in [Gopeed](https://github.com/GopeedLab/gopeed).

</div>

## Features

- **`ef2://` protocol links**: resolves `ef2://<base64>` URIs (both `MotooriKashin/ef2` CLI flags and Base64-encoded `.ef2` blocks).
- **Online `.ef2` URLs**: parses `http(s)://.../*.ef2` links directly into Gopeed tasks (toggleable in extension settings).
- **Local `.ef2` import**:
  - `ef2://pick` — opens a desktop WebView file picker with drag-and-drop, file browsing (UTF-8 / UTF-16 / GB18030), and paste support.
  - `ef2://paste` — parses `.ef2` blocks or `ef2://` links pasted into extension settings (works on all platforms, including single-line inputs).
- **Preserve headers & credentials**: keeps `Cookie`, `Referer`, `User-Agent`, HTTP Basic Auth (`username` / `password`), FTP credentials, `postdata` (`POST`), and custom headers per file.
- **Export tasks**: resolve `ef2://export` or `ef2://export-uri` (with Gopeed's REST API enabled) to download your HTTP/FTP task list as a `.ef2` file or `ef2://` links.

## Usage

Create a new task in Gopeed using any of the following inputs:

| Input | Action |
| :--- | :--- |
| `https://example.com/list.ef2` | Fetch and parse an online `.ef2` batch file |
| `ef2://<base64>` | Decode and import an `ef2://` link |
| `ef2://pick` | Open a desktop file picker to select or drop local `.ef2` files |
| `ef2://paste` | Import `.ef2` / `ef2://` content saved in extension settings |
| `ef2://export` | Export Gopeed HTTP/FTP tasks to `gopeed-tasks.ef2` (supports `?status=all\|active\|done\|error&name=...`) |
| `ef2://export-uri` | Export Gopeed HTTP/FTP tasks to `ef2://` links |

> For `ef2://export` and `ef2://export-uri`, enable **Settings → Advanced → API** in Gopeed (and set the API URL/token in this extension's settings if customized).

## Install

- **From Git**: in Gopeed → **Extensions** → **Install**, enter `https://github.com/Saknutella/gopeed-extension-ef2`.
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
