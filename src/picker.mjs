// Desktop WebView local .ef2 file picker for `ef2://pick` / `ef2://open`.
// Styled to match Gopeed v2's AppPalette & shadcn_flutter visual language
// (sage-tinted light canvas, zinc dark mode, #79C476/#A7F5A2 focus accents,
// charcoal/white primary action button, 6px radii, and zh/en auto-i18n).

import { failMessage } from './parser.mjs';

const PICKER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>IDM EF2</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #F6F8F7;
    --side-bg: #F0F4F1;
    --card-bg: #FFFFFF;
    --card-hover: #F5F7F5;
    --surface-soft: #EDF0EE;
    --footer-bg: #F3F4F5;
    --border: rgba(192, 201, 186, 0.65);
    --border-strong: rgba(25, 28, 29, 0.16);
    --text-primary: #191C1D;
    --text-secondary: #5F6368;
    --text-muted: #707A6D;
    --primary-bg: #191C1D;
    --primary-fg: #FFFFFF;
    --primary-hover: #303435;
    --brand: #79C476;
    --brand-text: #2E7D32;
    --brand-soft: rgba(121, 196, 118, 0.10);
    --brand-active: rgba(121, 196, 118, 0.22);
    --error: #BA1A1A;
    --radius-card: 6px;
    --radius-control: 6px;
    --radius-input: 4px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #09090B;
      --side-bg: #111111;
      --card-bg: #0F0F11;
      --card-hover: #171719;
      --surface-soft: #1F1F24;
      --footer-bg: #0C0C0E;
      --border: #27272A;
      --border-strong: #3F3F46;
      --text-primary: #FFFFFF;
      --text-secondary: #A1A1AA;
      --text-muted: #71717A;
      --primary-bg: #FAFAFA;
      --primary-fg: #18181B;
      --primary-hover: #E4E4E7;
      --brand: #A7F5A2;
      --brand-text: #A7F5A2;
      --brand-soft: rgba(167, 245, 162, 0.10);
      --brand-active: rgba(167, 245, 162, 0.22);
      --error: #FFB4AB;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    height: 100%;
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text-primary);
    font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 20px 10px;
    gap: 12px;
    flex-shrink: 0;
  }
  .title-group {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .logo-badge {
    width: 28px;
    height: 28px;
    border-radius: 6px;
    background: var(--brand-soft);
    border: 1px solid var(--border);
    color: var(--brand-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .title {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--text-primary);
  }
  .count-pill {
    font-size: 12px;
    font-weight: 500;
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--surface-soft);
    color: var(--text-secondary);
    border: 1px solid var(--border);
    white-space: nowrap;
  }
  .count-pill.has-items {
    background: var(--brand-soft);
    border-color: var(--brand);
    color: var(--brand-text);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 4px 20px 16px;
  }
  .drop {
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-card);
    background: var(--card-bg);
    padding: 16px 16px;
    display: flex;
    align-items: center;
    gap: 14px;
    cursor: pointer;
    transition: border-color 0.14s ease, background-color 0.14s ease;
    flex-shrink: 0;
  }
  .drop:hover {
    background: var(--card-hover);
    border-color: var(--brand);
  }
  .drop.active {
    border-style: solid;
    border-color: var(--brand);
    background: var(--brand-soft);
  }
  .drop-icon {
    width: 38px;
    height: 38px;
    border-radius: 6px;
    background: var(--surface-soft);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .drop:hover .drop-icon,
  .drop.active .drop-icon {
    background: var(--brand-active);
    color: var(--brand-text);
  }
  .drop-copy {
    min-width: 0;
    flex: 1;
  }
  .drop-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text-primary);
  }
  .drop-sub {
    margin-top: 2px;
    font-size: 12px;
    color: var(--text-muted);
  }
  .chips {
    display: none;
    flex-wrap: wrap;
    gap: 6px;
    max-height: 70px;
    overflow-y: auto;
    flex-shrink: 0;
  }
  .chips.visible {
    display: flex;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 3px 6px 3px 9px;
    border-radius: var(--radius-control);
    background: var(--card-bg);
    border: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-primary);
  }
  .chip-name {
    max-width: 210px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }
  .chip-count {
    font-size: 11px;
    color: var(--text-muted);
    background: var(--surface-soft);
    padding: 0 5px;
    border-radius: 4px;
  }
  .chip-remove {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--text-muted);
    width: 18px;
    height: 18px;
    border-radius: 4px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
  }
  .chip-remove:hover {
    background: var(--surface-soft);
    color: var(--text-primary);
  }
  .editor-wrap {
    position: relative;
    flex: 1;
    min-height: 110px;
    display: flex;
  }
  textarea {
    width: 100%;
    height: 100%;
    resize: none;
    padding: 10px 12px 38px 12px;
    border-radius: var(--radius-input);
    border: 1px solid var(--border);
    background: var(--card-bg);
    color: var(--text-primary);
    font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    outline: none;
    transition: border-color 0.14s ease, box-shadow 0.14s ease;
  }
  textarea::placeholder {
    color: var(--text-muted);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  textarea:focus {
    border-color: var(--brand);
    box-shadow: 0 0 0 2px var(--brand-soft);
  }
  .editor-actions {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: flex;
    gap: 6px;
  }
  .mini-btn {
    height: 26px;
    padding: 0 9px;
    border-radius: var(--radius-input);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
  }
  .mini-btn:hover:not(:disabled) {
    background: var(--surface-soft);
    color: var(--text-primary);
    border-color: var(--border-strong);
  }
  .mini-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 20px;
    background: var(--footer-bg);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
  }
  .status {
    font-size: 12px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status.error {
    color: var(--error);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .btn {
    height: 34px;
    padding: 0 16px;
    border-radius: var(--radius-control);
    border: 1px solid var(--border);
    background: var(--card-bg);
    color: var(--text-primary);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.12s ease, border-color 0.12s ease, opacity 0.12s ease;
  }
  .btn:hover:not(:disabled) {
    background: var(--card-hover);
    border-color: var(--border-strong);
  }
  .btn.primary {
    background: var(--primary-bg);
    border-color: var(--primary-bg);
    color: var(--primary-fg);
    font-weight: 600;
  }
  .btn.primary:hover:not(:disabled) {
    background: var(--primary-hover);
    border-color: var(--primary-hover);
  }
  .btn:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
</style>
</head>
<body>
<div class="app">
  <header class="header">
    <div class="title-group">
      <span class="logo-badge" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="8 6 2 12 8 18"></polyline>
          <polyline points="16 6 22 12 16 18"></polyline>
          <line x1="12" y1="6" x2="12" y2="18"></line>
          <polyline points="9.5 15.5 12 18 14.5 15.5"></polyline>
        </svg>
      </span>
      <h1 id="titleText" class="title">Import IDM .ef2</h1>
    </div>
    <span id="countPill" class="count-pill">0 links</span>
  </header>

  <main class="body">
    <div id="drop" class="drop" role="button" tabindex="0">
      <span class="drop-icon" aria-hidden="true">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          <line x1="12" y1="11" x2="12" y2="17"></line>
          <polyline points="9.5 13.5 12 11 14.5 13.5"></polyline>
        </svg>
      </span>
      <div class="drop-copy">
        <div id="dropTitle" class="drop-title">Click to select .ef2 file(s) or drag &amp; drop anywhere</div>
        <div id="dropSub" class="drop-sub">Supports multiple .ef2 files (each drop appends) · UTF-8 / UTF-16 / GB18030</div>
      </div>
      <input id="fileInput" type="file" accept=".ef2,.txt,*/*" multiple hidden />
    </div>

    <div id="chips" class="chips"></div>

    <div class="editor-wrap">
      <textarea id="input" placeholder="Or paste .ef2 blocks (&lt; ... &gt;) or ef2:// links directly..."></textarea>
      <div class="editor-actions">
        <button id="pasteBtn" type="button" class="mini-btn">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>
            <rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect>
          </svg>
          <span id="pasteLabel">Paste</span>
        </button>
        <button id="clearBtn" type="button" class="mini-btn" disabled>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
          </svg>
          <span id="clearLabel">Clear</span>
        </button>
      </div>
    </div>
  </main>

  <footer class="footer">
    <span id="status" class="status">Waiting for .ef2 file or pasted content...</span>
    <div class="actions">
      <button id="cancelBtn" type="button" class="btn">Cancel</button>
      <button id="importBtn" type="button" class="btn primary" disabled>Import</button>
    </div>
  </footer>
</div>

<script>
(function () {
  window.__ef2PickerState = { status: 'pending', text: '', title: '' };

  var isZh = /^zh\b/i.test((navigator.language || '').trim());
  var L = isZh
    ? {
        title: '导入 IDM .ef2 文件',
        dropTitle: '点击选择 .ef2 文件，或直接拖放到窗口任意位置',
        dropSub: '支持一次或分批添加多个 .ef2 文件（自动追加）· UTF-8 / UTF-16 / GB18030',
        placeholder: '也可以直接粘贴 .ef2 块文本（< ... >）或 ef2:// 链接…',
        paste: '粘贴',
        clear: '清空',
        cancel: '取消',
        importBtn: '导入',
        importWithCount: function (n) { return '导入 (' + n + ')'; },
        linksPill: function (n) { return n + ' 条链接'; },
        waiting: '等待添加 .ef2 文件或粘贴内容',
        ready: function (files, links) {
          var prefix = files > 0 ? ('已添加 ' + files + ' 个文件 · ') : '';
          return prefix + (links > 0 ? ('识别约 ' + links + ' 条链接 · Ctrl+Enter 快速导入') : '已就绪 · 点击导入解析');
        },
        clipEmpty: '剪贴板为空',
        clipDenied: '无法读取剪贴板，请在输入框中按 Ctrl+V 粘贴',
        readFailed: '读取文件失败：',
      }
    : {
        title: 'Import IDM .ef2',
        dropTitle: 'Click to select .ef2 file(s) or drag & drop anywhere',
        dropSub: 'Drop or pick multiple .ef2 files (each drop appends) · UTF-8 / UTF-16 / GB18030',
        placeholder: 'Or paste .ef2 blocks (< ... >) or ef2:// links directly...',
        paste: 'Paste',
        clear: 'Clear',
        cancel: 'Cancel',
        importBtn: 'Import',
        importWithCount: function (n) { return 'Import (' + n + ')'; },
        linksPill: function (n) { return n + (n === 1 ? ' link' : ' links'); },
        waiting: 'Waiting for .ef2 file or pasted content',
        ready: function (files, links) {
          var prefix = files > 0 ? (files + (files === 1 ? ' file · ' : ' files · ')) : '';
          return prefix + (links > 0 ? ('Detected ~' + links + ' item(s) · Ctrl+Enter to import') : 'Ready to parse');
        },
        clipEmpty: 'Clipboard is empty',
        clipDenied: 'Clipboard unavailable — press Ctrl+V inside the box',
        readFailed: 'Read failed: ',
      };

  document.getElementById('titleText').textContent = L.title;
  document.getElementById('dropTitle').textContent = L.dropTitle;
  document.getElementById('dropSub').textContent = L.dropSub;
  document.getElementById('pasteLabel').textContent = L.paste;
  document.getElementById('clearLabel').textContent = L.clear;
  document.getElementById('cancelBtn').textContent = L.cancel;

  var drop = document.getElementById('drop');
  var fileInput = document.getElementById('fileInput');
  var chipsEl = document.getElementById('chips');
  var countPill = document.getElementById('countPill');
  var pasteBtn = document.getElementById('pasteBtn');
  var clearBtn = document.getElementById('clearBtn');
  var textarea = document.getElementById('input');
  var statusEl = document.getElementById('status');
  var importBtn = document.getElementById('importBtn');
  var cancelBtn = document.getElementById('cancelBtn');

  textarea.placeholder = L.placeholder;

  // Each item: { id, name, text, count }
  var loadedFiles = [];
  var fileSeq = 0;

  function countApproxLinks(val) {
    if (!val) return 0;
    var blocks = (val.match(/^</gm) || []).length;
    var uris = (val.match(/^ef2:\\/\\//gim) || []).length;
    return blocks + uris;
  }

  function currentTitle() {
    if (loadedFiles.length === 1) {
      return loadedFiles[0].name.replace(/\\.[^.]+$/, '');
    }
    if (loadedFiles.length > 1) {
      return loadedFiles[0].name.replace(/\\.[^.]+$/, '') + '_batch';
    }
    return 'ef2_batch';
  }

  function submitNow() {
    var val = textarea.value.trim();
    if (!val) return;
    window.__ef2PickerState = { status: 'done', text: textarea.value, title: currentTitle() };
  }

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

  function setStatus(text, isError) {
    statusEl.textContent = text;
    if (isError) {
      statusEl.classList.add('error');
    } else {
      statusEl.classList.remove('error');
    }
  }

  function renderChips() {
    chipsEl.innerHTML = '';
    if (loadedFiles.length === 0) {
      chipsEl.classList.remove('visible');
      return;
    }
    chipsEl.classList.add('visible');
    for (var i = 0; i < loadedFiles.length; i++) {
      (function (item) {
        var chip = document.createElement('span');
        chip.className = 'chip';

        var nameSpan = document.createElement('span');
        nameSpan.className = 'chip-name';
        nameSpan.title = item.name;
        nameSpan.textContent = item.name;
        chip.appendChild(nameSpan);

        if (item.count > 0) {
          var badge = document.createElement('span');
          badge.className = 'chip-count';
          badge.textContent = String(item.count);
          chip.appendChild(badge);
        }

        var rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'chip-remove';
        rm.textContent = '\\u00d7';
        rm.addEventListener('click', function () {
          loadedFiles = loadedFiles.filter(function (f) { return f.id !== item.id; });
          textarea.value = loadedFiles.map(function (f) { return f.text; }).join('\\r\\n');
          renderChips();
          updateStatus();
        });
        chip.appendChild(rm);

        chipsEl.appendChild(chip);
      })(loadedFiles[i]);
    }
  }

  function updateStatus() {
    var val = textarea.value.trim();
    var approx = countApproxLinks(val);
    importBtn.disabled = !val;
    clearBtn.disabled = !val && loadedFiles.length === 0;
    importBtn.textContent = approx > 0 ? L.importWithCount(approx) : L.importBtn;
    countPill.textContent = L.linksPill(approx);
    if (approx > 0) {
      countPill.classList.add('has-items');
    } else {
      countPill.classList.remove('has-items');
    }
    if (!val) {
      setStatus(L.waiting, false);
      return;
    }
    setStatus(L.ready(loadedFiles.length, approx), false);
  }

  function appendText(chunk) {
    var clean = String(chunk || '').trim();
    if (!clean) return;
    var existing = textarea.value.trim();
    textarea.value = existing ? (existing + '\\r\\n' + clean) : clean;
  }

  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    Promise.all(files.map(function (f) { return f.arrayBuffer().then(decodeBuffer); }))
      .then(function (texts) {
        for (var i = 0; i < files.length; i++) {
          var clean = String(texts[i] || '').trim();
          loadedFiles.push({
            id: ++fileSeq,
            name: files[i].name,
            text: clean,
            count: countApproxLinks(clean),
          });
          appendText(clean);
        }
        fileInput.value = '';
        renderChips();
        updateStatus();
      })
      .catch(function (err) {
        setStatus(L.readFailed + err, true);
      });
  }

  drop.addEventListener('click', function () { fileInput.click(); });
  drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', function () { handleFiles(fileInput.files); });
  window.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('active'); });
  window.addEventListener('dragleave', function (e) {
    if (e.relatedTarget === null) drop.classList.remove('active');
  });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    drop.classList.remove('active');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      handleFiles(e.dataTransfer.files);
    }
  });
  pasteBtn.addEventListener('click', function () {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      textarea.focus();
      setStatus(L.clipDenied, false);
      return;
    }
    navigator.clipboard.readText().then(function (clip) {
      if (!clip || !clip.trim()) {
        setStatus(L.clipEmpty, false);
        return;
      }
      appendText(clip);
      updateStatus();
    }).catch(function () {
      textarea.focus();
      setStatus(L.clipDenied, false);
    });
  });
  clearBtn.addEventListener('click', function () {
    loadedFiles = [];
    textarea.value = '';
    fileInput.value = '';
    renderChips();
    updateStatus();
  });
  textarea.addEventListener('input', updateStatus);
  textarea.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitNow();
    }
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      window.__ef2PickerState = { status: 'cancelled', text: '', title: '' };
    }
  });
  importBtn.addEventListener('click', submitNow);
  cancelBtn.addEventListener('click', function () {
    window.__ef2PickerState = { status: 'cancelled', text: '', title: '' };
  });
  updateStatus();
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
    title: 'IDM EF2',
    width: 620,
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
