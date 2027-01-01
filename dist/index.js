// Built by scripts/build.mjs — do not edit dist/index.js directly.
(function () {
  'use strict';

  // --- src/parser.mjs ---
// Pure-JS parser and serializer for IDM .ef2 batch files and ef2:// URIs.
// Compatible with Gopeed's Goja runtime (no Node built-ins, no atob/btoa assumptions).

const SUPPORTED_URL_SCHEMES = new Set(['http', 'https', 'ftp', 'ftps', 'ftpes']);
const HTTP_SCHEMES = new Set(['http', 'https']);
const FTP_SCHEMES = new Set(['ftp', 'ftps', 'ftpes']);
const CRLF = '\r\n';

const SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]+):/;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const INVALID_FILENAME_RE = /[<>:"/\\|?*\x00-\x1f]/g;
const WINDOWS_RESERVED_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

const EF2_URI_BOOL_FLAGS = new Set(['-f', '-q', '-n', '--quiet', '--force']);

const EF2_URI_VALUE_FLAGS = {
  '-u': 'url',
  '--url': 'url',
  '-r': 'referer',
  '--referer': 'referer',
  '--referrer': 'referer',
  '-a': 'userAgent',
  '--user-agent': 'userAgent',
  '--ua': 'userAgent',
  '-c': 'cookie',
  '--cookie': 'cookie',
  '-o': 'outputFolder',
  '--output': 'outputFolder',
  '--dir': 'outputFolder',
  '-s': 'filename',
  '--filename': 'filename',
  '--save': 'filename',
  '-d': 'postdata',
  '--postdata': 'postdata',
  '--data': 'postdata',
  '-U': 'username',
  '--username': 'username',
  '-P': 'password',
  '--password': 'password',
  '-H': 'header',
  '--header': 'header',
  '--description': 'description',
};

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

function failMessage(message) {
  if (typeof MessageError !== 'undefined') {
    throw new MessageError(message);
  }
  throw new Error(message);
}

function encodeUtf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function decodeStrictUtf8(bytes, startOffset) {
  let out = '';
  let i = startOffset || 0;
  const len = bytes.length;
  while (i < len) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i++;
    } else if ((b0 & 0xe0) === 0xc0) {
      if (i + 1 >= len) return null;
      const b1 = bytes[i + 1];
      if ((b1 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      if (cp < 0x80) return null;
      out += String.fromCharCode(cp);
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0) {
      if (i + 2 >= len) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      out += String.fromCharCode(cp);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0) {
      if (i + 3 >= len) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) return null;
      const adjusted = cp - 0x10000;
      out += String.fromCharCode(0xd800 | (adjusted >> 10), 0xdc00 | (adjusted & 0x3ff));
      i += 4;
    } else {
      return null;
    }
  }
  return out;
}

function decodeUtf16(bytes, littleEndian) {
  let out = '';
  for (let i = 2; i + 1 < bytes.length; i += 2) {
    const code = littleEndian
      ? bytes[i] | (bytes[i + 1] << 8)
      : (bytes[i] << 8) | bytes[i + 1];
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeEf2Bytes(raw) {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return decodeUtf16(bytes, true);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return decodeUtf16(bytes, false);
    }
  }

  let start = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    start = 3;
  }

  const utf8 = decodeStrictUtf8(bytes, start);
  if (utf8 !== null) {
    return utf8;
  }

  if (typeof TextDecoder !== 'undefined') {
    const fallbacks = ['gb18030', 'windows-1252'];
    for (let i = 0; i < fallbacks.length; i++) {
      try {
        return new TextDecoder(fallbacks[i]).decode(bytes);
      } catch (_err) {
        // Encoding unsupported in current runtime; continue fallback chain.
      }
    }
  }

  let latin1 = '';
  for (let i = 0; i < bytes.length; i++) {
    latin1 += String.fromCharCode(bytes[i]);
  }
  return latin1;
}

function bytesToBase64(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < data.length; i += 3) {
    const b0 = data[i];
    const has1 = i + 1 < data.length;
    const has2 = i + 2 < data.length;
    const b1 = has1 ? data[i + 1] : 0;
    const b2 = has2 ? data[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += has1 ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += has2 ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

function base64ToBytes(input) {
  const cleaned = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned) {
    throw new Error('Base64 payload is empty');
  }
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + '='.repeat(padLen);
  if (padded.length % 4 !== 0) {
    throw new Error('Invalid Base64 length');
  }

  const out = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = padded.charCodeAt(i);
    const c1 = padded.charCodeAt(i + 1);
    const c2 = padded.charCodeAt(i + 2);
    const c3 = padded.charCodeAt(i + 3);
    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? -2 : c2 < 128 ? B64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? -2 : c3 < 128 ? B64_LOOKUP[c3] : -1;

    if (v0 < 0 || v1 < 0 || v2 === -1 || v3 === -1) {
      throw new Error('Invalid Base64 characters');
    }
    if (v2 === -2 && v3 !== -2) {
      throw new Error('Invalid Base64 padding');
    }
    if ((v2 === -2 || v3 === -2) && i + 4 < padded.length) {
      throw new Error('Unexpected Base64 padding before end');
    }

    out.push((v0 << 2) | (v1 >> 4));
    if (v2 >= 0) {
      out.push(((v1 & 0x0f) << 4) | (v2 >> 2));
      if (v3 >= 0) {
        out.push(((v2 & 0x03) << 6) | v3);
      }
    }
  }
  return new Uint8Array(out);
}

function urlScheme(url) {
  const match = SCHEME_RE.exec(String(url || '').trim());
  return match ? match[1].toLowerCase() : '';
}

function isSupportedUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return false;
  }
  return SUPPORTED_URL_SCHEMES.has(urlScheme(trimmed));
}

function isEf2Uri(text) {
  return String(text || '').trim().toLowerCase().startsWith('ef2://');
}

function sanitizeLineValue(value) {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .join(' ')
    .trim();
}

function stripMatchingQuotes(token) {
  if (token.length >= 2) {
    const first = token[0];
    if ((first === '"' || first === "'") && token[token.length - 1] === first) {
      return token.slice(1, -1);
    }
  }
  return token;
}

function setCaseInsensitiveHeader(headers, name, value) {
  const target = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) {
      delete headers[keys[i]];
    }
  }
  headers[name] = value;
}

function hasCaseInsensitiveHeader(headers, name) {
  const target = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) {
      return true;
    }
  }
  return false;
}

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch (_err) {
    return value;
  }
}

function splitUrlAuthority(rawUrl) {
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)(.*)$/.exec(String(rawUrl || '').trim());
  if (!match) {
    return null;
  }
  const scheme = match[1].toLowerCase();
  const authority = match[2];
  const rest = match[3] || '';
  const atIndex = authority.lastIndexOf('@');
  if (atIndex === -1) {
    return { scheme, userinfo: '', hostPort: authority, rest };
  }
  return {
    scheme,
    userinfo: authority.slice(0, atIndex),
    hostPort: authority.slice(atIndex + 1),
    rest,
  };
}

function createEf2Entry(fields) {
  const src = fields || {};
  const extraHeaders = {};
  if (src.extraHeaders && typeof src.extraHeaders === 'object') {
    const keys = Object.keys(src.extraHeaders);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k && src.extraHeaders[k]) {
        extraHeaders[k] = String(src.extraHeaders[k]);
      }
    }
  }
  return {
    url: String(src.url || '').trim(),
    cookie: String(src.cookie || ''),
    referer: String(src.referer || ''),
    userAgent: String(src.userAgent || ''),
    username: String(src.username || ''),
    password: String(src.password || ''),
    postdata: String(src.postdata || ''),
    description: String(src.description || ''),
    filename: String(src.filename || ''),
    outputFolder: String(src.outputFolder || ''),
    extraHeaders,
  };
}

function effectiveUrl(entry) {
  const scheme = urlScheme(entry.url);
  if (!FTP_SCHEMES.has(scheme) || !entry.username) {
    return entry.url;
  }
  const parts = splitUrlAuthority(entry.url);
  if (!parts || parts.userinfo || !parts.hostPort) {
    return entry.url;
  }
  const user = encodeURIComponent(entry.username);
  const auth = entry.password ? `${user}:${encodeURIComponent(entry.password)}` : user;
  return `${parts.scheme}://${auth}@${parts.hostPort}${parts.rest}`;
}

function buildHeaders(entry, baseHeaders) {
  const merged = {};
  if (baseHeaders && typeof baseHeaders === 'object') {
    const baseKeys = Object.keys(baseHeaders);
    for (let i = 0; i < baseKeys.length; i++) {
      const k = baseKeys[i];
      if (k && baseHeaders[k]) {
        merged[k] = String(baseHeaders[k]);
      }
    }
  }

  const extraKeys = Object.keys(entry.extraHeaders || {});
  for (let i = 0; i < extraKeys.length; i++) {
    const name = extraKeys[i];
    const value = entry.extraHeaders[name];
    if (name && value) {
      setCaseInsensitiveHeader(merged, name, value);
    }
  }

  if (entry.referer) {
    setCaseInsensitiveHeader(merged, 'Referer', entry.referer);
  }
  if (entry.cookie) {
    setCaseInsensitiveHeader(merged, 'Cookie', entry.cookie);
  }
  if (entry.userAgent) {
    setCaseInsensitiveHeader(merged, 'User-Agent', entry.userAgent);
  }

  const scheme = urlScheme(entry.url);
  if (
    HTTP_SCHEMES.has(scheme) &&
    entry.username &&
    !hasCaseInsensitiveHeader(merged, 'authorization')
  ) {
    const parts = splitUrlAuthority(entry.url);
    if (!parts || !parts.userinfo) {
      const token = bytesToBase64(encodeUtf8Bytes(`${entry.username}:${entry.password || ''}`));
      setCaseInsensitiveHeader(merged, 'Authorization', `Basic ${token}`);
    }
  }

  if (entry.postdata && !hasCaseInsensitiveHeader(merged, 'content-type')) {
    setCaseInsensitiveHeader(merged, 'Content-Type', 'application/x-www-form-urlencoded');
  }

  return merged;
}

function displayName(entry, index) {
  const idx = typeof index === 'number' ? index : 0;
  if (entry.filename && entry.filename.trim()) {
    return entry.filename.trim();
  }
  const parts = splitUrlAuthority(entry.url);
  if (parts) {
    const rawPath = parts.rest.split(/[?#]/, 1)[0].split(';', 1)[0].replace(/\/+$/, '');
    if (rawPath) {
      const slashIdx = rawPath.lastIndexOf('/');
      const rawSeg = slashIdx >= 0 ? rawPath.slice(slashIdx + 1) : rawPath;
      const decoded = safeDecodeURIComponent(rawSeg).trim();
      if (decoded) {
        return decoded;
      }
    }
    const host = parts.hostPort.replace(/^\[|\]$/g, '').split(':')[0];
    if (host) {
      return `${host}_${idx + 1}`;
    }
  }
  return `download_${idx + 1}`;
}

function toSafeFilename(raw, fallback) {
  const fb = fallback || 'download';
  let name = String(raw || '').trim();
  // Keep only the leaf segment if a path was supplied.
  const sepIdx = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  if (sepIdx >= 0) {
    name = name.slice(sepIdx + 1).trim();
  }
  name = name.replace(INVALID_FILENAME_RE, '_').replace(/[\s.]+$/g, '').trim();
  if (!name || name === '.' || name === '..') {
    return fb;
  }
  if (WINDOWS_RESERVED_RE.test(name)) {
    name = `_${name}`;
  }
  return name;
}

function splitStemExt(filename) {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) {
    return [filename, ''];
  }
  return [filename.slice(0, idx), filename.slice(idx)];
}

function deduplicateFilenames(rawNames) {
  const used = new Set();
  const result = [];
  for (let i = 0; i < rawNames.length; i++) {
    const safe = toSafeFilename(rawNames[i], `file_${i + 1}`);
    const pair = splitStemExt(safe);
    const stem = pair[0];
    const ext = pair[1];
    let candidate = safe;
    let counter = 1;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${stem}(${counter})${ext}`;
      counter++;
    }
    used.add(candidate.toLowerCase());
    result.push(candidate);
  }
  return result;
}

function partitionColon(line) {
  const idx = line.indexOf(':');
  if (idx === -1) {
    return [line, false, ''];
  }
  return [line.slice(0, idx), true, line.slice(idx + 1)];
}

function applyField(entry, rawKey, rawValue) {
  const key = rawKey.trim().toLowerCase();
  const value = rawValue.trim();
  if (!key || !value) {
    return;
  }
  switch (key) {
    case 'cookie':
      entry.cookie = value;
      break;
    case 'referer':
    case 'referrer':
      entry.referer = value;
      break;
    case 'user-agent':
    case 'useragent':
    case 'ua':
      entry.userAgent = value;
      break;
    case 'username':
    case 'user':
      entry.username = value;
      break;
    case 'password':
    case 'pass':
      entry.password = value;
      break;
    case 'postdata':
    case 'post':
      entry.postdata = value;
      break;
    case 'description':
    case 'desc':
    case 'comment':
      entry.description = value;
      break;
    case 'filename':
    case 'file':
    case 'out':
      entry.filename = value;
      break;
    case 'directory':
    case 'dir':
    case 'folder':
    case 'output':
      entry.outputFolder = value;
      break;
    default:
      if (HEADER_NAME_RE.test(rawKey.trim())) {
        setCaseInsensitiveHeader(entry.extraHeaders, rawKey.trim(), value);
      }
      break;
  }
}

function parseBlockLines(lines) {
  let cleaned = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t) {
      cleaned.push(t);
    }
  }
  if (cleaned.length === 0) {
    return null;
  }

  let url = '';
  let restStart = 1;
  const first = cleaned[0];

  if (isSupportedUrl(first)) {
    url = first;
  } else {
    const parts = partitionColon(first);
    const key = parts[0].trim().toLowerCase();
    const val = parts[2].trim();
    if (parts[1] && (key === 'url' || key === 'link' || key === 'address') && isSupportedUrl(val)) {
      url = val;
    } else {
      for (let i = 0; i < cleaned.length; i++) {
        const line = cleaned[i];
        if (isSupportedUrl(line)) {
          url = line;
          cleaned = cleaned.slice(0, i).concat(cleaned.slice(i + 1));
          restStart = 0;
          break;
        }
        const p = partitionColon(line);
        const pk = p[0].trim().toLowerCase();
        const pv = p[2].trim();
        if (p[1] && (pk === 'url' || pk === 'link' || pk === 'address') && isSupportedUrl(pv)) {
          url = pv;
          cleaned = cleaned.slice(0, i).concat(cleaned.slice(i + 1));
          restStart = 0;
          break;
        }
      }
    }
  }

  if (!url) {
    return null;
  }

  const entry = createEf2Entry({ url });
  for (let i = restStart; i < cleaned.length; i++) {
    const p = partitionColon(cleaned[i]);
    if (!p[1]) {
      continue;
    }
    applyField(entry, p[0], p[2]);
  }
  return entry;
}

function parseEf2Text(text) {
  let normalized = String(text || '');
  if (normalized.charCodeAt(0) === 0xfeff) {
    normalized = normalized.slice(1);
  }
  normalized = normalized.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const entries = [];
  let inBlock = false;
  let blockLines = [];
  const rawLines = normalized.split('\n');

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const stripped = rawLine.trim();
    if (!inBlock) {
      if (!stripped) {
        continue;
      }
      if (stripped === '<') {
        inBlock = true;
        blockLines = [];
        continue;
      }
      if (stripped.startsWith('<')) {
        const inner = stripped.slice(1).trim();
        if (inner.endsWith('>') && isSupportedUrl(inner.slice(0, -1).trim())) {
          const single = parseBlockLines([inner.slice(0, -1).trim()]);
          if (single) {
            entries.push(single);
          }
          continue;
        }
        inBlock = true;
        blockLines = inner ? [inner] : [];
        continue;
      }
      continue;
    }

    if (stripped === '>') {
      const parsed = parseBlockLines(blockLines);
      if (parsed) {
        entries.push(parsed);
      }
      blockLines = [];
      inBlock = false;
      continue;
    }

    if (stripped === '<') {
      const parsed = parseBlockLines(blockLines);
      if (parsed) {
        entries.push(parsed);
      }
      blockLines = [];
      continue;
    }

    blockLines.push(rawLine);
  }

  if (inBlock && blockLines.length > 0) {
    const parsed = parseBlockLines(blockLines);
    if (parsed) {
      entries.push(parsed);
    }
  }

  return entries;
}

function parseEf2Bytes(raw) {
  return parseEf2Text(decodeEf2Bytes(raw));
}

function tokenizeEf2CliLine(line) {
  const tokens = [];
  let buf = '';
  let quoteChar = null;
  let hasToken = false;
  let i = 0;
  const n = line.length;

  while (i < n) {
    const ch = line[i];
    if (quoteChar !== null) {
      if (ch === '\\' && i + 1 < n && line[i + 1] === quoteChar) {
        buf += quoteChar;
        i += 2;
        continue;
      }
      if (ch === quoteChar) {
        quoteChar = null;
        i++;
        continue;
      }
      buf += ch;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      hasToken = true;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(buf);
        buf = '';
        hasToken = false;
      }
      i++;
      continue;
    }
    buf += ch;
    hasToken = true;
    i++;
  }

  if (hasToken) {
    tokens.push(buf);
  }
  return tokens;
}

function parseEf2CliArgs(text) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const entries = [];
  let current = {};

  function flushCurrent() {
    const url = String(current.url || '').trim();
    if (url && isSupportedUrl(url)) {
      entries.push(createEf2Entry(current));
    }
    current = {};
  }

  const lines = normalized.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const stripped = lines[li].trim();
    if (!stripped) {
      continue;
    }
    if (isSupportedUrl(stripped)) {
      flushCurrent();
      entries.push(createEf2Entry({ url: stripped }));
      continue;
    }

    const tokens = tokenizeEf2CliLine(stripped);
    let idx = 0;
    while (idx < tokens.length) {
      const token = tokens[idx];
      if (EF2_URI_BOOL_FLAGS.has(token)) {
        idx++;
        continue;
      }

      let fieldName = EF2_URI_VALUE_FLAGS[token];
      let value = '';
      if (!fieldName) {
        const eqIdx = token.indexOf('=');
        if (eqIdx > 0) {
          const flag = token.slice(0, eqIdx);
          fieldName = EF2_URI_VALUE_FLAGS[flag];
          if (fieldName) {
            value = stripMatchingQuotes(token.slice(eqIdx + 1));
            idx++;
          }
        }
        if (!fieldName) {
          if (isSupportedUrl(token) && !current.url) {
            current.url = token;
          }
          idx++;
          continue;
        }
      } else {
        if (idx + 1 >= tokens.length) {
          break;
        }
        value = tokens[idx + 1];
        idx += 2;
      }

      if (fieldName === 'url') {
        if (current.url) {
          flushCurrent();
        }
        current.url = value.trim();
      } else if (fieldName === 'header') {
        const p = partitionColon(value);
        if (p[1]) {
          const kLower = p[0].trim().toLowerCase();
          const v = p[2].trim();
          if (kLower === 'cookie') {
            current.cookie = v;
          } else if (kLower === 'referer' || kLower === 'referrer') {
            current.referer = v;
          } else if (kLower === 'user-agent') {
            current.userAgent = v;
          } else if (HEADER_NAME_RE.test(p[0].trim())) {
            if (!current.extraHeaders) {
              current.extraHeaders = {};
            }
            setCaseInsensitiveHeader(current.extraHeaders, p[0].trim(), v);
          }
        }
      } else {
        current[fieldName] = value.trim();
      }
    }
    flushCurrent();
  }

  flushCurrent();
  return entries;
}

function decodeBase64Payload(payload) {
  const cleaned = safeDecodeURIComponent(payload).trim().replace(/\/+$/, '').replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('ef2:// link payload is empty');
  }
  let bytes;
  try {
    bytes = base64ToBytes(cleaned);
  } catch (_err) {
    throw new Error('Invalid Base64 encoding in ef2:// link');
  }
  if (!bytes.length) {
    throw new Error('Decoded ef2:// payload is empty');
  }
  return decodeEf2Bytes(bytes);
}

function parseEf2Uri(uri) {
  const stripped = String(uri || '').trim();
  if (!isEf2Uri(stripped)) {
    throw new Error('Not a valid ef2:// URI');
  }
  const payload = stripped.slice(6);
  if (payload.toLowerCase().startsWith('websocket:')) {
    throw new Error('ef2://websocket control URI does not contain download tasks');
  }

  const decoded = decodeBase64Payload(payload).trim();
  if (!decoded) {
    throw new Error('ef2:// link payload is empty');
  }

  if (decoded.indexOf('<') !== -1 && decoded.indexOf('>') !== -1) {
    const blockEntries = parseEf2Text(decoded);
    if (blockEntries.length > 0) {
      return blockEntries;
    }
  }

  if (isSupportedUrl(decoded)) {
    return [createEf2Entry({ url: decoded })];
  }

  const cliEntries = parseEf2CliArgs(decoded);
  if (cliEntries.length === 0) {
    throw new Error('No valid download entries found in ef2:// URI');
  }
  return cliEntries;
}

function expandSingleLineEf2(text) {
  // Handle .ef2 content pasted into a single-line input where newlines were collapsed to spaces.
  const fieldPattern =
    /\s+(?=(?:url|link|address|cookie|referer|referrer|user-agent|useragent|ua|username|user|password|pass|postdata|post|description|desc|comment|filename|file|out|directory|dir|folder|output|authorization|x-[!#$%&'*+\-.^_`|~0-9A-Za-z]+)\s*:)/gi;
  const blocks = [];
  const blockRe = /<([\s\S]*?)>(?=\s*(?:<|$))/g;
  let match;
  while ((match = blockRe.exec(text)) !== null) {
    const inner = match[1].trim();
    if (!inner) {
      continue;
    }
    const splitLines = inner.replace(fieldPattern, '\n');
    blocks.push(`<\n${splitLines}\n>`);
  }
  return blocks.length > 0 ? blocks.join('\n') : text;
}

function parseEf2Input(text) {
  let stripped = String(text || '').trim();
  if (!stripped) {
    return [];
  }
  // Support pasted single-line strings containing escaped \r\n or \n.
  if (stripped.indexOf('\n') === -1 && stripped.indexOf('\\n') !== -1) {
    stripped = stripped.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
  }
  // Support single-line collapsed `< https://... cookie: ... >` from single-line inputs.
  if (stripped.indexOf('\n') === -1 && stripped.indexOf('<') !== -1 && stripped.indexOf('>') !== -1) {
    stripped = expandSingleLineEf2(stripped);
  }

  const entries = [];
  if (stripped.indexOf('<') !== -1) {
    const blockEntries = parseEf2Text(stripped);
    for (let i = 0; i < blockEntries.length; i++) {
      entries.push(blockEntries[i]);
    }
  }

  const tokens = stripped.split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const candidate = tokens[i].trim();
    if (!candidate) {
      continue;
    }
    if (isEf2Uri(candidate)) {
      try {
        const uriEntries = parseEf2Uri(candidate);
        for (let j = 0; j < uriEntries.length; j++) {
          entries.push(uriEntries[j]);
        }
      } catch (_err) {
        // Skip invalid ef2:// token in mixed input.
      }
    }
  }

  return entries;
}

function serializeEf2Entry(entry, options) {
  const opts = options || {};
  const includeExtraHeaders = opts.includeExtraHeaders !== false;
  const includeFilename = opts.includeFilename === true;
  const includeOutputFolder = opts.includeOutputFolder === true;
  const lineEnding = opts.lineEnding || CRLF;

  const url = sanitizeLineValue(entry.url);
  if (!url) {
    return '';
  }

  const lines = ['<', url];
  if (includeExtraHeaders && entry.referer) {
    lines.push(`referer: ${sanitizeLineValue(entry.referer)}`);
  }
  if (entry.cookie) {
    lines.push(`cookie: ${sanitizeLineValue(entry.cookie)}`);
  }
  if (includeExtraHeaders && entry.userAgent) {
    lines.push(`User-Agent: ${sanitizeLineValue(entry.userAgent)}`);
  }
  if (entry.username) {
    lines.push(`username: ${sanitizeLineValue(entry.username)}`);
  }
  if (entry.password) {
    lines.push(`password: ${sanitizeLineValue(entry.password)}`);
  }
  if (entry.postdata) {
    lines.push(`postdata: ${sanitizeLineValue(entry.postdata)}`);
  }
  if (entry.description) {
    lines.push(`description: ${sanitizeLineValue(entry.description)}`);
  }
  if (includeFilename && entry.filename) {
    lines.push(`filename: ${sanitizeLineValue(entry.filename)}`);
  }
  if (includeOutputFolder && entry.outputFolder) {
    lines.push(`directory: ${sanitizeLineValue(entry.outputFolder)}`);
  }
  if (includeExtraHeaders && entry.extraHeaders) {
    const keys = Object.keys(entry.extraHeaders);
    for (let i = 0; i < keys.length; i++) {
      const cleanName = sanitizeLineValue(keys[i]);
      const cleanVal = sanitizeLineValue(entry.extraHeaders[keys[i]]);
      if (cleanName && cleanVal && HEADER_NAME_RE.test(cleanName)) {
        lines.push(`${cleanName}: ${cleanVal}`);
      }
    }
  }
  lines.push('>');
  return lines.join(lineEnding) + lineEnding;
}

function serializeEf2Entries(entries, options) {
  const blocks = [];
  for (let i = 0; i < entries.length; i++) {
    const block = serializeEf2Entry(entries[i], options);
    if (block) {
      blocks.push(block);
    }
  }
  return blocks.join('');
}

function encodeEf2TextWithEncoding(entries, options) {
  const opts = options || {};
  const encoding = String(opts.encoding || 'utf-8').toLowerCase();
  const text = serializeEf2Entries(entries, opts);
  if (encoding === 'utf-8-bom' || encoding === 'utf-8-sig') {
    return '\uFEFF' + text;
  }
  return text;
}

function encodeEf2Bytes(entries, options) {
  return encodeUtf8Bytes(encodeEf2TextWithEncoding(entries, options));
}

function quoteCliValue(value) {
  const cleaned = sanitizeLineValue(value);
  if (!cleaned) {
    return '""';
  }
  if (/\s/.test(cleaned) || cleaned.indexOf('"') !== -1 || cleaned.indexOf("'") !== -1) {
    return `"${cleaned.replace(/"/g, '\\"')}"`;
  }
  return cleaned;
}

function encodeEf2Uri(entry, options) {
  const opts = options || {};
  const includeExtraHeaders = opts.includeExtraHeaders !== false;
  const includeFilename = opts.includeFilename !== false;
  const includeOutputFolder = opts.includeOutputFolder === true;

  const parts = ['-u', quoteCliValue(entry.url)];
  if (includeExtraHeaders && entry.referer) {
    parts.push('-r', quoteCliValue(entry.referer));
  }
  if (includeExtraHeaders && entry.userAgent) {
    parts.push('-a', quoteCliValue(entry.userAgent));
  }
  if (entry.cookie) {
    parts.push('-c', quoteCliValue(entry.cookie));
  }
  if (includeFilename && entry.filename) {
    parts.push('-s', quoteCliValue(entry.filename));
  }
  if (includeOutputFolder && entry.outputFolder) {
    parts.push('-o', quoteCliValue(entry.outputFolder));
  }
  if (entry.postdata) {
    parts.push('-d', quoteCliValue(entry.postdata));
  }
  if (entry.username) {
    parts.push('-U', quoteCliValue(entry.username));
  }
  if (entry.password) {
    parts.push('-P', quoteCliValue(entry.password));
  }
  if (includeExtraHeaders && entry.extraHeaders) {
    const keys = Object.keys(entry.extraHeaders);
    for (let i = 0; i < keys.length; i++) {
      const name = keys[i];
      const value = entry.extraHeaders[name];
      if (name && value) {
        parts.push('-H', quoteCliValue(`${name}: ${value}`));
      }
    }
  }

  const rawCommand = parts.join(' ');
  const encoded = bytesToBase64(encodeUtf8Bytes(rawCommand));
  return `ef2://${encoded}`;
}

  // --- src/exporter.mjs ---
// Extract Ef2Entry items from Gopeed REST API Task objects for .ef2 / ef2:// export.


const DEFAULT_NOISE_HEADERS = new Set([
  'accept-encoding',
  'accept-language',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'upgrade-insecure-requests',
  'range',
  'host',
  'connection',
]);

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (_err) {
    return value;
  }
}

function decodeBasicAuth(authValue) {
  const trimmed = String(authValue || '').trim();
  const spaceIdx = trimmed.indexOf(' ');
  if (spaceIdx === -1) {
    return null;
  }
  const scheme = trimmed.slice(0, spaceIdx).toLowerCase();
  if (scheme !== 'basic') {
    return null;
  }
  try {
    const raw = decodeEf2Bytes(base64ToBytes(trimmed.slice(spaceIdx + 1).trim()));
    const colonIdx = raw.indexOf(':');
    if (colonIdx === -1) {
      return null;
    }
    return {
      username: raw.slice(0, colonIdx),
      password: raw.slice(colonIdx + 1),
    };
  } catch (_err) {
    return null;
  }
}

function stripUrlCredentials(rawUrl) {
  const parts = splitUrlAuthority(rawUrl);
  if (!parts || !parts.userinfo) {
    return { cleanUrl: rawUrl, username: '', password: '' };
  }
  const colonIdx = parts.userinfo.indexOf(':');
  const username = safeDecode(colonIdx >= 0 ? parts.userinfo.slice(0, colonIdx) : parts.userinfo);
  const password = colonIdx >= 0 ? safeDecode(parts.userinfo.slice(colonIdx + 1)) : '';
  const cleanUrl = `${parts.scheme}://${parts.hostPort}${parts.rest}`;
  return { cleanUrl, username, password };
}

function buildEntryFromHttpFields(fields) {
  const cleanInput = String(fields.url || '').trim();
  if (!isSupportedUrl(cleanInput)) {
    return null;
  }

  let cookie = '';
  let referer = '';
  let headerUa = '';
  let authUser = String(fields.username || '');
  let authPass = String(fields.password || '');
  const extraHeaders = {};

  const headers = fields.headers || {};
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    const rawName = keys[i];
    const rawValue = headers[rawName];
    if (typeof rawName !== 'string' || typeof rawValue !== 'string') {
      continue;
    }
    const name = rawName.trim();
    const value = rawValue.trim();
    if (!name || !value) {
      continue;
    }
    const lower = name.toLowerCase();
    if (lower === 'cookie') {
      cookie = value;
    } else if (lower === 'referer' || lower === 'referrer') {
      referer = value;
    } else if (lower === 'user-agent') {
      headerUa = value;
    } else if (lower === 'authorization') {
      const decoded = decodeBasicAuth(value);
      if (decoded && !authUser) {
        authUser = decoded.username;
        authPass = decoded.password;
      } else {
        extraHeaders[name] = value;
      }
    } else if (!DEFAULT_NOISE_HEADERS.has(lower)) {
      extraHeaders[name] = value;
    }
  }

  const credResult = stripUrlCredentials(cleanInput);
  let cleanUrl = credResult.cleanUrl;
  if (credResult.username && !authUser) {
    authUser = credResult.username;
    authPass = credResult.password;
  }

  return createEf2Entry({
    url: cleanUrl,
    cookie,
    referer,
    userAgent: String(fields.userAgent || '').trim() || headerUa,
    username: authUser,
    password: authPass,
    postdata: String(fields.postdata || ''),
    description: String(fields.description || ''),
    filename: String(fields.filename || ''),
    outputFolder: String(fields.outputFolder || ''),
    extraHeaders,
  });
}

function joinFtpPath(baseUrl, filePath, fileName) {
  const parts = splitUrlAuthority(baseUrl);
  if (!parts) {
    return baseUrl;
  }
  const basePath = parts.rest.split(/[?#]/, 1)[0].replace(/\/+$/, '');
  const segments = [];
  if (basePath) {
    segments.push(basePath.replace(/^\/+/, ''));
  }
  const relDir = String(filePath || '').replace(/^\/+|\/+$/g, '');
  if (relDir) {
    segments.push(relDir);
  }
  const leaf = String(fileName || '').replace(/^\/+/, '');
  if (leaf) {
    segments.push(leaf);
  }
  const encodedPath = '/' + segments
    .join('/')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(safeDecode(seg)))
    .join('/');
  return `${parts.scheme}://${parts.hostPort}${encodedPath}`;
}

function extractEntriesFromGopeedTask(task, options) {
  if (!task || typeof task !== 'object') {
    return [];
  }
  const opts = options || {};
  const onlySelected = opts.onlySelected !== false;

  const protocol = String(task.protocol || '').toLowerCase();
  if (protocol === 'bt' || protocol === 'ed2k') {
    return [];
  }

  const meta = task.meta || {};
  const req = meta.req || {};
  const taskOpts = meta.opts || {};
  const res = meta.res || {};

  const rawUrl = String(req.rawUrl || '').trim().toLowerCase();
  if (rawUrl.startsWith('ef2://export')) {
    return [];
  }

  const url = String(req.url || '').trim();
  if (!isSupportedUrl(url)) {
    return [];
  }

  const outputFolder = String(taskOpts.path || '');
  const extra = req.extra && typeof req.extra === 'object' ? req.extra : {};
  const headers = extra.header && typeof extra.header === 'object' ? extra.header : {};
  const postdata = typeof extra.body === 'string' ? extra.body : '';

  const scheme = urlScheme(url);
  const resFiles = Array.isArray(res.files) ? res.files : [];

  // Multi-file FTP directory task: expand selected files into individual FTP URLs.
  if ((protocol === 'ftp' || FTP_SCHEMES.has(scheme)) && resFiles.length > 1) {
    const selectedSet = Array.isArray(taskOpts.selectFiles) && taskOpts.selectFiles.length > 0
      ? new Set(taskOpts.selectFiles)
      : null;
    const cred = stripUrlCredentials(url);
    const isAnonymous = cred.username === 'anonymous' && (cred.password === '' || cred.password === 'anon@');
    const username = isAnonymous ? '' : cred.username;
    const password = isAnonymous ? '' : cred.password;

    const entries = [];
    for (let i = 0; i < resFiles.length; i++) {
      if (onlySelected && selectedSet && !selectedSet.has(i)) {
        continue;
      }
      const file = resFiles[i];
      if (!file) {
        continue;
      }
      const fileUrl = file.req && isSupportedUrl(file.req.url)
        ? stripUrlCredentials(file.req.url).cleanUrl
        : joinFtpPath(cred.cleanUrl, file.path, file.name);
      entries.push(
        createEf2Entry({
          url: fileUrl,
          username,
          password,
          filename: String(file.name || ''),
          outputFolder,
        }),
      );
    }
    return entries;
  }

  const filename = String(taskOpts.name || (resFiles[0] && resFiles[0].name) || res.name || '').trim();
  const entry = buildEntryFromHttpFields({
    url,
    headers,
    postdata,
    filename,
    outputFolder,
  });
  return entry ? [entry] : [];
}

function isGopeedTaskExportable(task, options) {
  return extractEntriesFromGopeedTask(task, options).length > 0;
}

function exportGopeedTasksToEf2Text(tasks, options) {
  const opts = options || {};
  const entries = [];
  let skipped = 0;
  for (let i = 0; i < tasks.length; i++) {
    const extracted = extractEntriesFromGopeedTask(tasks[i], opts);
    if (extracted.length > 0) {
      for (let j = 0; j < extracted.length; j++) {
        entries.push(extracted[j]);
      }
    } else {
      skipped++;
    }
  }
  const text = serializeEf2Entries(entries, {
    includeExtraHeaders: opts.includeExtraHeaders !== false,
    includeFilename: opts.includeFilename === true,
    includeOutputFolder: opts.includeOutputFolder === true,
    lineEnding: opts.lineEnding || CRLF,
  });
  return { text, count: entries.length, skipped };
}

function exportGopeedTasksToEf2Payload(tasks, options) {
  const opts = options || {};
  const entries = [];
  let skipped = 0;
  for (let i = 0; i < tasks.length; i++) {
    const extracted = extractEntriesFromGopeedTask(tasks[i], opts);
    if (extracted.length > 0) {
      for (let j = 0; j < extracted.length; j++) {
        entries.push(extracted[j]);
      }
    } else {
      skipped++;
    }
  }
  const text = encodeEf2TextWithEncoding(entries, opts);
  const bytes = encodeEf2Bytes(entries, opts);
  return { text, bytes, count: entries.length, skipped };
}

function exportGopeedTasksToEf2Uris(tasks, options) {
  const opts = options || {};
  const uris = [];
  let skipped = 0;
  for (let i = 0; i < tasks.length; i++) {
    const extracted = extractEntriesFromGopeedTask(tasks[i], opts);
    if (extracted.length === 0) {
      skipped++;
      continue;
    }
    for (let j = 0; j < extracted.length; j++) {
      uris.push(
        encodeEf2Uri(extracted[j], {
          includeExtraHeaders: opts.includeExtraHeaders !== false,
          includeFilename: opts.includeFilename !== false,
          includeOutputFolder: opts.includeOutputFolder === true,
        }),
      );
    }
  }
  return { uris, skipped };
}

  // --- src/picker.mjs ---
// Desktop WebView local .ef2 file picker for `ef2://pick` / `ef2://open`.
// Allows users to browse or drag-and-drop local .ef2 files (with UTF-8 / UTF-16 / GB18030
// decoding via the browser's native TextDecoder) or paste raw .ef2 / ef2:// text.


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
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
    cursor: pointer;
    user-select: none;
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
    <strong>Click to choose .ef2 file(s) or drag &amp; drop anywhere</strong>
    <p>Supports UTF-8, UTF-8 BOM, UTF-16, and GB18030 encoded .ef2 files</p>
    <input id="fileInput" type="file" accept=".ef2,.txt,*/*" multiple hidden />
  </div>
  <div class="toolbar">
    <span id="fileSummary" class="toggle">Drop or pick one or more .ef2 files (each drop appends)</span>
    <div class="actions">
      <button id="pasteBtn" type="button">Paste</button>
      <button id="clearBtn" type="button" disabled>Clear</button>
    </div>
  </div>
  <textarea id="input" placeholder="Or paste .ef2 blocks (&lt; ... &gt;) or ef2:// links directly (Ctrl+Enter to import)..."></textarea>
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
  var fileSummaryEl = document.getElementById('fileSummary');
  var pasteBtn = document.getElementById('pasteBtn');
  var clearBtn = document.getElementById('clearBtn');
  var textarea = document.getElementById('input');
  var statusEl = document.getElementById('status');
  var importBtn = document.getElementById('importBtn');
  var cancelBtn = document.getElementById('cancelBtn');
  var loadedFiles = [];

  function currentTitle() {
    if (loadedFiles.length === 1) {
      return loadedFiles[0].replace(/\\.[^.]+$/, '');
    }
    if (loadedFiles.length > 1) {
      return loadedFiles[0].replace(/\\.[^.]+$/, '') + '_batch';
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

  function updateStatus() {
    var val = textarea.value.trim();
    importBtn.disabled = !val;
    clearBtn.disabled = !val && loadedFiles.length === 0;
    if (loadedFiles.length === 0) {
      fileSummaryEl.textContent = 'Drop or pick one or more .ef2 files (each drop appends)';
    } else if (loadedFiles.length === 1) {
      fileSummaryEl.textContent = 'Loaded 1 file: ' + loadedFiles[0];
    } else {
      fileSummaryEl.textContent = 'Loaded ' + loadedFiles.length + ' files: ' + loadedFiles.join(', ');
    }
    if (!val) {
      statusEl.textContent = 'Waiting for .ef2 file or pasted content...';
      return;
    }
    var blocks = (val.match(/^</gm) || []).length;
    var uris = (val.match(/^ef2:\\/\\//gim) || []).length;
    var approx = blocks + uris;
    statusEl.textContent = (approx > 0 ? ('Detected ~' + approx + ' item(s)') : 'Ready to parse') +
      ' — click Import when done';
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
          loadedFiles.push(files[i].name);
        }
        appendText(texts.join('\\r\\n'));
        fileInput.value = '';
        updateStatus();
      })
      .catch(function (err) {
        statusEl.textContent = 'Read failed: ' + err;
      });
  }

  drop.addEventListener('click', function () { fileInput.click(); });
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
      statusEl.textContent = 'Clipboard API unavailable — press Ctrl+V in the box below.';
      return;
    }
    navigator.clipboard.readText().then(function (clip) {
      if (!clip || !clip.trim()) {
        statusEl.textContent = 'Clipboard is empty.';
        return;
      }
      appendText(clip);
      updateStatus();
    }).catch(function () {
      textarea.focus();
      statusEl.textContent = 'Clipboard permission denied — press Ctrl+V in the box below.';
    });
  });
  clearBtn.addEventListener('click', function () {
    loadedFiles = [];
    textarea.value = '';
    fileInput.value = '';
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
})();
</script>
</body>
</html>`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pickLocalEf2ViaWebView() {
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

  // --- src/index.mjs ---
// Gopeed onResolve entry point for IDM .ef2 files and ef2:// URIs.




const VALID_GOPEED_STATUSES = new Set(['ready', 'running', 'pause', 'wait', 'error', 'done']);

function getSettings() {
  return (typeof gopeed !== 'undefined' && gopeed.settings) || {};
}

function logInfo(msg) {
  if (typeof gopeed !== 'undefined' && gopeed.logger && typeof gopeed.logger.info === 'function') {
    gopeed.logger.info(msg);
  }
}

function logWarn(msg) {
  if (typeof gopeed !== 'undefined' && gopeed.logger && typeof gopeed.logger.warn === 'function') {
    gopeed.logger.warn(msg);
  }
}

function parseQueryParams(rawUrl) {
  const params = {};
  const qIdx = rawUrl.indexOf('?');
  if (qIdx === -1) {
    return params;
  }
  const hashIdx = rawUrl.indexOf('#', qIdx);
  const query = hashIdx === -1 ? rawUrl.slice(qIdx + 1) : rawUrl.slice(qIdx + 1, hashIdx);
  const pairs = query.split('&');
  for (let i = 0; i < pairs.length; i++) {
    const part = pairs[i];
    if (!part) {
      continue;
    }
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    try {
      const k = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      const v = decodeURIComponent(rawVal.replace(/\+/g, ' '));
      params[k] = v;
    } catch (_err) {
      params[rawKey] = rawVal;
    }
  }
  return params;
}

function parseEf2Command(rawUrl) {
  if (!isEf2Uri(rawUrl)) {
    return null;
  }
  const rest = rawUrl.slice(6);
  const match = /^(export-uri|export|paste|import|pick|open)(?:\/)?(?:\?[^#]*)?(?:#.*)?$/i.exec(rest);
  if (!match) {
    return null;
  }
  return { command: match[1].toLowerCase(), params: parseQueryParams(rawUrl) };
}

function parseContentDispositionFilename(headerValue) {
  if (!headerValue) {
    return '';
  }
  // RFC 5987: filename*=UTF-8''percent-encoded
  const extMatch = /filename\*\s*=\s*(?:[^']*)'[^']*'([^;\r\n]+)/i.exec(headerValue);
  if (extMatch && extMatch[1]) {
    try {
      return decodeURIComponent(extMatch[1].trim().replace(/^["']|["']$/g, ''));
    } catch (_err) {
      return extMatch[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  const quotedMatch = /filename\s*=\s*"([^"]+)"/i.exec(headerValue);
  if (quotedMatch && quotedMatch[1]) {
    return quotedMatch[1].trim();
  }
  const bareMatch = /filename\s*=\s*([^;\r\n]+)/i.exec(headerValue);
  if (bareMatch && bareMatch[1]) {
    return bareMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

function parseTotalSizeFromHeaders(headers) {
  if (!headers || typeof headers.get !== 'function') {
    return 0;
  }
  const contentRange = headers.get('content-range');
  if (contentRange) {
    const m = /\/(\d+)\s*$/.exec(contentRange);
    if (m) {
      const total = parseInt(m[1], 10);
      if (total > 0) {
        return total;
      }
    }
  }
  const contentLength = headers.get('content-length');
  if (contentLength) {
    const size = parseInt(contentLength, 10);
    if (size > 0) {
      return size;
    }
  }
  return 0;
}

async function probeHttpEntry(entry, baseHeaders) {
  const headers = buildHeaders(entry, baseHeaders);
  const method = entry.postdata ? 'POST' : 'HEAD';

  try {
    if (!entry.postdata) {
      const headRes = await fetch(entry.url, { method: 'HEAD', headers });
      if (headRes.ok) {
        const size = parseTotalSizeFromHeaders(headRes.headers);
        const name = parseContentDispositionFilename(headRes.headers.get('content-disposition'));
        if (headRes.body && typeof headRes.body.cancel === 'function') {
          await headRes.body.cancel().catch(() => {});
        }
        if (size > 0 || name) {
          return { size, name };
        }
      }
    }
  } catch (_err) {
    // Fall back to ranged GET probe below.
  }

  try {
    const rangeHeaders = Object.assign({}, headers, { Range: 'bytes=0-0' });
    const reqInit = { method: entry.postdata ? 'POST' : 'GET', headers: rangeHeaders };
    if (entry.postdata) {
      reqInit.body = entry.postdata;
    }
    const getRes = await fetch(entry.url, reqInit);
    const size = getRes.ok || getRes.status === 206 ? parseTotalSizeFromHeaders(getRes.headers) : 0;
    const name =
      getRes.ok || getRes.status === 206
        ? parseContentDispositionFilename(getRes.headers.get('content-disposition'))
        : '';
    if (getRes.body && typeof getRes.body.cancel === 'function') {
      await getRes.body.cancel().catch(() => {});
    }
    return { size, name };
  } catch (err) {
    logWarn(`Probe failed for ${entry.url}: ${err && err.message ? err.message : String(err)}`);
    return { size: 0, name: '' };
  }
}

async function mapWithConcurrency(items, concurrency, fn) {
  const limit = Math.max(1, Math.min(16, Number(concurrency) || 5));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workers = [];
  const workerCount = Math.min(limit, items.length);
  for (let i = 0; i < workerCount; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

function buildGopeedFileRequest(entry, baseHeaders) {
  const scheme = urlScheme(entry.url);
  if (FTP_SCHEMES.has(scheme)) {
    return {
      url: effectiveUrl(entry),
      extra: null,
    };
  }

  const headers = buildHeaders(entry, baseHeaders);
  const hasHeaders = Object.keys(headers).length > 0;
  const hasBody = Boolean(entry.postdata);

  if (!hasHeaders && !hasBody) {
    return {
      url: entry.url,
      extra: null,
    };
  }

  const extra = {};
  if (hasBody) {
    extra.method = 'POST';
    extra.body = entry.postdata;
  } else {
    extra.method = 'GET';
  }
  if (hasHeaders) {
    extra.header = headers;
  }

  return {
    url: entry.url,
    extra,
  };
}

async function buildResolveResource(entries, batchName, settings) {
  if (!entries || entries.length === 0) {
    failMessage('No valid download entries found in EF2 source.');
  }

  const shouldProbe = settings.probeOnImport === true;
  let probes = new Array(entries.length).fill(null);

  if (shouldProbe) {
    probes = await mapWithConcurrency(entries, settings.probeConcurrency, async (entry) => {
      if (!HTTP_SCHEMES.has(urlScheme(entry.url))) {
        return null;
      }
      return probeHttpEntry(entry, null);
    });
  }

  const rawNames = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const probed = probes[i];
    const chosenName =
      (entry.filename && entry.filename.trim()) ||
      (probed && probed.name) ||
      displayName(entry, i);
    rawNames.push(chosenName);
  }
  const uniqueNames = deduplicateFilenames(rawNames);

  const files = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const probed = probes[i];
    const size = probed && probed.size > 0 ? probed.size : 0;
    files.push({
      name: uniqueNames[i],
      path: '',
      size,
      req: buildGopeedFileRequest(entry, null),
    });
  }

  const groupMultiFiles = settings.groupMultiFiles !== false;
  const folderName =
    files.length > 1 && groupMultiFiles ? toSafeFilename(batchName, 'ef2_batch') : '';

  return {
    name: folderName,
    files,
  };
}

function createBlobUrl(text, contentType, size) {
  const blob = new Blob([text], { type: contentType });
  if (
    typeof gopeed !== 'undefined' &&
    gopeed.runtime &&
    gopeed.runtime.blob &&
    typeof gopeed.runtime.blob.createObjectURL === 'function'
  ) {
    return gopeed.runtime.blob.createObjectURL(blob, {
      contentType,
      size,
    });
  }
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  failMessage('This Gopeed version does not support Blob URLs required for ef2://export.');
}

function buildStatusQuery(statusParam) {
  const raw = String(statusParam || 'all').trim().toLowerCase();
  if (!raw || raw === 'all') {
    return '';
  }
  let statuses = [];
  if (raw === 'active') {
    statuses = ['ready', 'running', 'pause', 'wait'];
  } else {
    const parts = raw.split(',');
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i].trim();
      if (VALID_GOPEED_STATUSES.has(s)) {
        statuses.push(s);
      }
    }
  }
  if (statuses.length === 0) {
    return '';
  }
  return '?' + statuses.map((s) => `status=${encodeURIComponent(s)}`).join('&');
}

async function handleExportCommand(command, params, settings) {
  const baseUrl = String(settings.apiUrl || 'http://127.0.0.1:9999').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    failMessage('Configure "Gopeed REST API URL" in IDM EF2 extension settings before exporting.');
  }

  const query = buildStatusQuery(params.status);
  const endpoint = `${baseUrl}/api/v1/tasks${query}`;
  const reqHeaders = { Accept: 'application/json' };
  const token = String(settings.apiToken || '').trim();
  if (token) {
    reqHeaders['X-Api-Token'] = token;
  }

  let response;
  try {
    response = await fetch(endpoint, { method: 'GET', headers: reqHeaders });
  } catch (err) {
    failMessage(
      `Cannot connect to Gopeed REST API at ${baseUrl}. Enable Settings -> Advanced -> API first (${err && err.message ? err.message : String(err)}).`,
    );
  }

  if (response.status === 401 || response.status === 403) {
    failMessage('Gopeed REST API rejected authentication. Set "Gopeed REST API Token" in extension settings.');
  }
  if (!response.ok) {
    failMessage(`Gopeed REST API returned HTTP ${response.status} from ${endpoint}.`);
  }

  let body;
  try {
    body = await response.json();
  } catch (_err) {
    failMessage('Gopeed REST API returned invalid JSON.');
  }

  if (!body || body.code !== 0 || !Array.isArray(body.data)) {
    failMessage(`Gopeed REST API error: ${(body && body.msg) || 'unexpected task response'}`);
  }

  const includeExtraHeaders =
    params.headers !== undefined
      ? params.headers !== '0' && params.headers !== 'false'
      : settings.includeExtraHeaders !== false;
  const includeFilename =
    params.filename !== undefined
      ? params.filename === '1' || params.filename === 'true'
      : settings.includeFilenameOnExport === true;

  if (command === 'export-uri') {
    const result = exportGopeedTasksToEf2Uris(body.data, {
      includeExtraHeaders,
      includeFilename: params.filename !== undefined ? includeFilename : true,
    });
    if (result.uris.length === 0) {
      failMessage('No exportable HTTP/HTTPS/FTP tasks found in Gopeed.');
    }
    const text = result.uris.join('\r\n') + '\r\n';
    const size = encodeUtf8Bytes(text).length;
    const filename = toSafeFilename(params.name || 'gopeed-tasks-ef2-links.txt', 'gopeed-tasks-ef2-links.txt');
    logInfo(`Exported ${result.uris.length} ef2:// URI(s) (${result.skipped} task(s) skipped)`);
    return {
      name: '',
      files: [
        {
          name: filename,
          path: '',
          size,
          req: {
            url: createBlobUrl(text, 'text/plain;charset=utf-8', size),
            extra: null,
          },
        },
      ],
    };
  }

  const encoding = String(params.encoding || settings.exportEncoding || 'utf-8').toLowerCase();
  const payload = exportGopeedTasksToEf2Payload(body.data, {
    encoding,
    includeExtraHeaders,
    includeFilename,
  });
  if (payload.count === 0) {
    failMessage('No exportable HTTP/HTTPS/FTP tasks found in Gopeed.');
  }

  const defaultName = 'gopeed-tasks.ef2';
  const filename = toSafeFilename(params.name || defaultName, defaultName);
  logInfo(`Exported ${payload.count} EF2 entry(ies) (${payload.skipped} task(s) skipped)`);
  return {
    name: '',
    files: [
      {
        name: filename,
        path: '',
        size: payload.bytes.length,
        req: {
          url: createBlobUrl(payload.text, 'text/plain;charset=utf-8', payload.bytes.length),
          extra: null,
        },
      },
    ],
  };
}

function batchNameFromUrl(rawUrl) {
  const parts = splitUrlAuthority(rawUrl);
  if (!parts) {
    return 'ef2_batch';
  }
  const pathOnly = parts.rest.split(/[?#]/, 1)[0];
  const leaf = pathOnly.slice(pathOnly.lastIndexOf('/') + 1);
  let decoded = leaf;
  try {
    decoded = decodeURIComponent(leaf);
  } catch (_err) {
    // Keep raw segment.
  }
  const stem = decoded.replace(/\.ef2$/i, '').trim();
  return stem || 'ef2_batch';
}

async function resolveEf2Context(ctx) {
  const settings = getSettings();
  const rawUrl = String((ctx.req && (ctx.req.rawUrl || ctx.req.url)) || '').trim();
  const reqExtra = ctx.req && ctx.req.extra && typeof ctx.req.extra === 'object' ? ctx.req.extra : null;
  const baseHeaders = reqExtra && reqExtra.header && typeof reqExtra.header === 'object' ? reqExtra.header : {};

  // 1. Special ef2:// commands (export, export-uri, paste/import, pick/open)
  const cmd = parseEf2Command(rawUrl);
  if (cmd) {
    if (cmd.command === 'export' || cmd.command === 'export-uri') {
      ctx.res = await handleExportCommand(cmd.command, cmd.params, settings);
      return;
    }

    if (cmd.command === 'paste' || cmd.command === 'import') {
      const pasted = String(settings.pastedContent || '');
      const entries = parseEf2Input(pasted);
      if (entries.length === 0) {
        failMessage(
          'No valid .ef2 blocks or ef2:// links found in extension setting "Pasted .ef2 / ef2:// content".',
        );
      }
      logInfo(`Parsed ${entries.length} EF2 entry(ies) from extension settings`);
      ctx.res = await buildResolveResource(
        entries,
        cmd.params.name || 'ef2_batch',
        settings,
      );
      return;
    }

    if (cmd.command === 'pick' || cmd.command === 'open') {
      const picked = await pickLocalEf2ViaWebView();
      const entries = parseEf2Input(picked.text);
      if (entries.length === 0) {
        failMessage('No valid .ef2 blocks or ef2:// links found in the selected input.');
      }
      logInfo(`Parsed ${entries.length} EF2 entry(ies) from WebView file picker`);
      ctx.res = await buildResolveResource(entries, picked.title, settings);
      return;
    }
  }

  // 2. Standard ef2://<base64> protocol URI (with optional ?name=<folder> hint)
  if (isEf2Uri(rawUrl)) {
    const uriParams = parseQueryParams(rawUrl);
    const cleanUri = rawUrl.split(/[?#]/, 1)[0];
    let entries;
    try {
      entries = parseEf2Uri(cleanUri);
    } catch (err) {
      failMessage(`Failed to parse ef2:// link: ${err && err.message ? err.message : String(err)}`);
    }
    logInfo(`Parsed ${entries.length} EF2 entry(ies) from ef2:// URI`);
    const batchName =
      uriParams.name ||
      (entries.length > 0 ? displayName(entries[0], 0).replace(/\.[^.]+$/, '') : 'ef2_batch');
    ctx.res = await buildResolveResource(entries, batchName, settings);
    return;
  }

  // 3. Online HTTP/HTTPS .ef2 URL
  if (HTTP_SCHEMES.has(urlScheme(rawUrl))) {
    if (settings.parseOnlineEf2 === false) {
      // Let Gopeed download the raw .ef2 file directly.
      return;
    }

    let response;
    try {
      response = await fetch(rawUrl, { method: 'GET', headers: baseHeaders });
    } catch (err) {
      failMessage(`Failed to fetch .ef2 URL: ${err && err.message ? err.message : String(err)}`);
    }

    if (!response.ok) {
      failMessage(`Failed to fetch .ef2 URL: HTTP ${response.status}`);
    }

    const buf = await response.arrayBuffer();
    const entries = parseEf2Bytes(new Uint8Array(buf));
    if (entries.length === 0) {
      failMessage('No valid IDM .ef2 download entries found in the fetched file.');
    }

    logInfo(`Parsed ${entries.length} EF2 entry(ies) from ${rawUrl}`);
    ctx.res = await buildResolveResource(entries, batchNameFromUrl(rawUrl), settings);
  }
}

if (typeof gopeed !== 'undefined' && gopeed.events && typeof gopeed.events.onResolve === 'function') {
  gopeed.events.onResolve(resolveEf2Context);
}

})();
