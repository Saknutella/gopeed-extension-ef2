// Desktop WebView local .ef2 file picker for `ef2://pick` / `ef2://open`.
// Allows users to browse or drag-and-drop local .ef2 files (with UTF-8 / UTF-16 / GB18030
// decoding via the browser's native TextDecoder) or paste raw .ef2 / ef2:// text.

import { failMessage } from './parser.mjs';

const PICKER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Import IDM .ef2</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f7f9;
    --card: #ffffff;
    --border: #d0d7de;
    --text: #1f2328;
    --muted: #656d76;
    --accent: #0969da;
    --accent-hover: #0550ae;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0d1117;
      --card: #161b22;
      --border: #30363d;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #2f81f7;
      --accent-hover: #58a6ff;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 18px;
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: 100vh;
  }
  h1 { margin: 0; font-size: 16px; font-weight: 600; }
  .drop {
    border: 2px dashed var(--border);
    border-radius: 10px;
    background: var(--card);
    padding: 18px;
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }
  .drop.active { border-color: var(--accent); }
  .drop p { margin: 4px 0 0; color: var(--muted); font-size: 12px; }
  textarea {
    flex: 1;
    width: 100%;
    resize: none;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--text);
    font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .status { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .actions { display: flex; gap: 8px; }
  button {
    padding: 7px 14px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--text);
    font-size: 13px;
    cursor: pointer;
  }
  button.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
    font-weight: 500;
  }
  button.primary:hover { background: var(--accent-hover); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
</head>
<body>
  <h1>Import IDM .ef2 File or Links</h1>
  <div id="drop" class="drop">
    <strong>Click to choose .ef2 file(s) or drag &amp; drop here</strong>
    <p>Supports UTF-8, UTF-8 BOM, UTF-16, and GB18030 encoded .ef2 files</p>
    <input id="fileInput" type="file" accept=".ef2,.txt,*/*" multiple hidden />
  </div>
  <textarea id="input" placeholder="Or paste .ef2 blocks (&lt; ... &gt;) or ef2:// links directly..."></textarea>
  <div class="footer">
    <span id="status" class="status">Waiting for .ef2 file or pasted content...</span>
    <div class="actions">
      <button id="cancelBtn" type="button">Cancel</button>
      <button id="importBtn" type="button" class="primary" disabled>Import</button>
    </div>
  </div>
<script>
(function () {
  window.__ef2PickerState = { status: 'pending', text: '', title: '' };
  var drop = document.getElementById('drop');
  var fileInput = document.getElementById('fileInput');
  var textarea = document.getElementById('input');
  var statusEl = document.getElementById('status');
  var importBtn = document.getElementById('importBtn');
  var cancelBtn = document.getElementById('cancelBtn');
  var pickedTitle = '';

  function decodeBuffer(buf) {
    var bytes = new Uint8Array(buf);
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    }
    var encodings = ['utf-8', 'gb18030', 'windows-1252'];
    for (var i = 0; i < encodings.length; i++) {
      try {
        return new TextDecoder(encodings[i], { fatal: true }).decode(bytes);
      } catch (e) {}
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function updateStatus() {
    var val = textarea.value.trim();
    importBtn.disabled = !val;
    if (!val) {
      statusEl.textContent = 'Waiting for .ef2 file or pasted content...';
      return;
    }
    var blocks = (val.match(/^</gm) || []).length;
    var uris = (val.match(/^ef2:\\/\\//gim) || []).length;
    var approx = blocks + uris;
    statusEl.textContent = (pickedTitle ? pickedTitle + ' — ' : '') +
      (approx > 0 ? ('Detected ~' + approx + ' item(s)') : 'Ready to parse');
  }

  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    pickedTitle = files.length === 1
      ? files[0].name.replace(/\\.[^.]+$/, '')
      : files[0].name.replace(/\\.[^.]+$/, '') + '_batch';
    Promise.all(files.map(function (f) { return f.arrayBuffer().then(decodeBuffer); }))
      .then(function (texts) {
        textarea.value = texts.join('\\r\\n');
        updateStatus();
      })
      .catch(function (err) {
        statusEl.textContent = 'Read failed: ' + err;
      });
  }

  drop.addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { handleFiles(fileInput.files); });
  drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('active'); });
  drop.addEventListener('dragleave', function () { drop.classList.remove('active'); });
  drop.addEventListener('drop', function (e) {
    e.preventDefault();
    drop.classList.remove('active');
    handleFiles(e.dataTransfer && e.dataTransfer.files);
  });
  textarea.addEventListener('input', updateStatus);
  importBtn.addEventListener('click', function () {
    window.__ef2PickerState = { status: 'done', text: textarea.value, title: pickedTitle };
  });
  cancelBtn.addEventListener('click', function () {
    window.__ef2PickerState = { status: 'cancelled', text: '', title: '' };
  });
})();
</script>
</body>
</html>`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pickLocalEf2ViaWebView() {
  const webview = typeof gopeed !== 'undefined' && gopeed.runtime ? gopeed.runtime.webview : null;
  if (!webview || typeof webview.isAvailable !== 'function' || !webview.isAvailable()) {
    failMessage(
      'Interactive file picker requires desktop WebView. Paste .ef2 content in extension settings and resolve ef2://paste, or pass an ef2:// link or online .ef2 URL.',
    );
  }

  const page = await webview.open({
    headless: false,
    title: 'Import IDM .ef2 File',
    width: 640,
    height: 500,
  });

  try {
    const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(PICKER_HTML);
    await page.goto(dataUrl, { waitUntil: 'domcontentloaded', timeoutMs: 10000 });

    const deadline = Date.now() + 50000;
    while (Date.now() < deadline) {
      let state;
      try {
        state = await page.execute(() => window.__ef2PickerState || null);
      } catch (_err) {
        failMessage('EF2 file picker window was closed before import.');
      }
      if (state && state.status === 'done') {
        return {
          text: String(state.text || ''),
          title: String(state.title || 'ef2_batch'),
        };
      }
      if (state && state.status === 'cancelled') {
        failMessage('EF2 import cancelled.');
      }
      await sleep(150);
    }

    failMessage('EF2 file picker timed out. Please retry ef2://pick or use ef2://paste.');
  } finally {
    try {
      await page.close();
    } catch (_err) {
      // Ignore close error if user already closed the window.
    }
  }
}
