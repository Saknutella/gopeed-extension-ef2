// Gopeed onResolve entry point for IDM .ef2 files and ef2:// URIs.

import {
  FTP_SCHEMES,
  HTTP_SCHEMES,
  buildHeaders,
  deduplicateFilenames,
  displayName,
  effectiveUrl,
  encodeUtf8Bytes,
  failMessage,
  isEf2Uri,
  parseEf2Bytes,
  parseEf2Input,
  parseEf2Uri,
  splitUrlAuthority,
  toSafeFilename,
  urlScheme,
} from './parser.mjs';
import {
  exportGopeedTasksToEf2Payload,
  exportGopeedTasksToEf2Uris,
} from './exporter.mjs';
import { pickLocalEf2ViaWebView } from './picker.mjs';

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

export async function resolveEf2Context(ctx) {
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
