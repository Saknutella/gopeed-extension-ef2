// Extract Ef2Entry items from Gopeed REST API Task objects for .ef2 / ef2:// export.

import {
  CRLF,
  FTP_SCHEMES,
  base64ToBytes,
  createEf2Entry,
  decodeEf2Bytes,
  encodeEf2Bytes,
  encodeEf2TextWithEncoding,
  encodeEf2Uri,
  isSupportedUrl,
  serializeEf2Entries,
  splitUrlAuthority,
  urlScheme,
} from './parser.mjs';

export const DEFAULT_NOISE_HEADERS = new Set([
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

export function decodeBasicAuth(authValue) {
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

export function buildEntryFromHttpFields(fields) {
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

export function extractEntriesFromGopeedTask(task, options) {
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

export function isGopeedTaskExportable(task, options) {
  return extractEntriesFromGopeedTask(task, options).length > 0;
}

export function exportGopeedTasksToEf2Text(tasks, options) {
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

export function exportGopeedTasksToEf2Payload(tasks, options) {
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

export function exportGopeedTasksToEf2Uris(tasks, options) {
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
