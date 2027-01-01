// Pure-JS parser and serializer for IDM .ef2 batch files and ef2:// URIs.
// Compatible with Gopeed's Goja runtime (no Node built-ins, no atob/btoa assumptions).

export const SUPPORTED_URL_SCHEMES = new Set(['http', 'https', 'ftp', 'ftps', 'ftpes']);
export const HTTP_SCHEMES = new Set(['http', 'https']);
export const FTP_SCHEMES = new Set(['ftp', 'ftps', 'ftpes']);
export const CRLF = '\r\n';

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

export function failMessage(message) {
  if (typeof MessageError !== 'undefined') {
    throw new MessageError(message);
  }
  throw new Error(message);
}

export function encodeUtf8Bytes(str) {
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

export function decodeEf2Bytes(raw) {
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

export function bytesToBase64(bytes) {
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

export function base64ToBytes(input) {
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

export function urlScheme(url) {
  const match = SCHEME_RE.exec(String(url || '').trim());
  return match ? match[1].toLowerCase() : '';
}

export function isSupportedUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return false;
  }
  return SUPPORTED_URL_SCHEMES.has(urlScheme(trimmed));
}

export function isEf2Uri(text) {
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

export function setCaseInsensitiveHeader(headers, name, value) {
  const target = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === target) {
      delete headers[keys[i]];
    }
  }
  headers[name] = value;
}

export function hasCaseInsensitiveHeader(headers, name) {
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

export function splitUrlAuthority(rawUrl) {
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

export function createEf2Entry(fields) {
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

export function effectiveUrl(entry) {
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

export function buildHeaders(entry, baseHeaders) {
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

export function displayName(entry, index) {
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

export function toSafeFilename(raw, fallback) {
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

export function splitStemExt(filename) {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) {
    return [filename, ''];
  }
  return [filename.slice(0, idx), filename.slice(idx)];
}

export function deduplicateFilenames(rawNames) {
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

export function parseEf2Text(text) {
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

export function parseEf2Bytes(raw) {
  return parseEf2Text(decodeEf2Bytes(raw));
}

export function tokenizeEf2CliLine(line) {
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

export function parseEf2CliArgs(text) {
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

export function parseEf2Uri(uri) {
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

export function parseEf2Input(text) {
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

export function serializeEf2Entry(entry, options) {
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

export function serializeEf2Entries(entries, options) {
  const blocks = [];
  for (let i = 0; i < entries.length; i++) {
    const block = serializeEf2Entry(entries[i], options);
    if (block) {
      blocks.push(block);
    }
  }
  return blocks.join('');
}

export function encodeEf2TextWithEncoding(entries, options) {
  const opts = options || {};
  const encoding = String(opts.encoding || 'utf-8').toLowerCase();
  const text = serializeEf2Entries(entries, opts);
  if (encoding === 'utf-8-bom' || encoding === 'utf-8-sig') {
    return '\uFEFF' + text;
  }
  return text;
}

export function encodeEf2Bytes(entries, options) {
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

export function encodeEf2Uri(entry, options) {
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
