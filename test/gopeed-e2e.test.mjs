import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CRLF, parseEf2Bytes, parseEf2Uri } from '../src/parser.mjs';

const execFileAsync = promisify(execFile);
const EXT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GOPEED_BIN = process.env.GOPEED_BIN || '';

async function hasGopeedBinary() {
  if (!GOPEED_BIN) {
    return false;
  }
  try {
    await access(GOPEED_BIN);
    return true;
  } catch {
    return false;
  }
}

async function runGopeed(args) {
  try {
    const { stdout, stderr } = await execFileAsync(GOPEED_BIN, args, {
      maxBuffer: 10 * 1024 * 1024,
      timeout: 30000,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout || '',
      stderr: err.stderr || '',
    };
  }
}

function parseJsonOutput(raw) {
  const trimmed = raw.trim();
  assert.ok(trimmed, 'Expected non-empty JSON output from gopeed CLI');
  return JSON.parse(trimmed);
}

test('real Gopeed CLI end-to-end verification', async (t) => {
  if (!(await hasGopeedBinary())) {
    t.skip('Set GOPEED_BIN=/path/to/gopeed to run real Gopeed CLI E2E tests');
    return;
  }

  const receivedRequests = [];
  const basicExpected = `Basic ${Buffer.from('alice:p@ss', 'utf8').toString('base64')}`;

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      receivedRequests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });

      const urlObj = new URL(req.url, 'http://127.0.0.1');
      const pathname = urlObj.pathname;

      if (pathname === '/gofile_batch.ef2' || pathname === '/UPPER_BATCH.EF2') {
        const origin = `http://127.0.0.1:${server.address().port}`;
        const ef2 =
          `<${CRLF}` +
          `${origin}/files/archive1.bin${CRLF}` +
          `cookie: accountToken=tok_gofile_1${CRLF}` +
          `referer: https://gofile.io/d/abc${CRLF}` +
          `User-Agent: GoFileAgent/1.0${CRLF}` +
          `username: alice${CRLF}` +
          `password: p@ss${CRLF}` +
          `X-Custom: ok-1${CRLF}` +
          `>${CRLF}` +
          `<${CRLF}` +
          `${origin}/files/archive2.bin${CRLF}` +
          `cookie: accountToken=tok_gofile_2${CRLF}` +
          `>${CRLF}`;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(ef2);
        return;
      }

      if (pathname === '/probe_list.ef2') {
        const origin = `http://127.0.0.1:${server.address().port}`;
        const ef2 =
          `<${CRLF}` +
          `${origin}/probed/item${CRLF}` +
          `cookie: probe=yes${CRLF}` +
          `>${CRLF}`;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(ef2);
        return;
      }

      if (pathname === '/probed/item') {
        if (req.headers.cookie !== 'probe=yes') {
          res.writeHead(403);
          res.end('missing probe cookie');
          return;
        }
        const payload = Buffer.from('0123456789ABCDEF', 'utf8');
        res.writeHead(200, {
          'Content-Length': String(payload.length),
          'Content-Disposition': "attachment; filename*=UTF-8''probed_%E6%B5%8B%E8%AF%95.dat",
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          res.end(payload);
        }
        return;
      }

      if (pathname === '/files/archive1.bin') {
        if (
          req.headers.cookie !== 'accountToken=tok_gofile_1' ||
          req.headers.referer !== 'https://gofile.io/d/abc' ||
          req.headers['user-agent'] !== 'GoFileAgent/1.0' ||
          req.headers.authorization !== basicExpected ||
          req.headers['x-custom'] !== 'ok-1'
        ) {
          res.writeHead(403);
          res.end('header verification failed');
          return;
        }
        const payload = Buffer.from('PAYLOAD-ARCHIVE-1', 'utf8');
        res.writeHead(200, { 'Content-Length': String(payload.length) });
        res.end(payload);
        return;
      }

      if (pathname === '/files/archive2.bin') {
        if (req.headers.cookie !== 'accountToken=tok_gofile_2') {
          res.writeHead(403);
          res.end('missing cookie 2');
          return;
        }
        const payload = Buffer.from('PAYLOAD-ARCHIVE-2', 'utf8');
        res.writeHead(200, { 'Content-Length': String(payload.length) });
        res.end(payload);
        return;
      }

      if (pathname === '/files/post_download') {
        if (
          req.method !== 'POST' ||
          body !== 'token=xyz&mode=1' ||
          req.headers.cookie !== 'postCookie=yes' ||
          req.headers.referer !== 'https://example.org/post'
        ) {
          res.writeHead(403);
          res.end('post verification failed');
          return;
        }
        const payload = Buffer.from('POST-DOWNLOAD-OK', 'utf8');
        res.writeHead(200, { 'Content-Length': String(payload.length) });
        res.end(payload);
        return;
      }

      if (pathname === '/api/v1/tasks') {
        if (req.headers['x-api-token'] !== 'secret-token') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 1001, msg: 'unauthorized', data: null }));
          return;
        }
        const statusFilter = urlObj.searchParams.getAll('status');
        const allTasks = [
          {
            id: 't1',
            protocol: 'http',
            status: 'done',
            meta: {
              req: {
                url: 'https://store1.gofile.io/download/web/1/pack.zip',
                extra: {
                  method: 'GET',
                  header: {
                    Cookie: 'accountToken=exported_tok',
                    Referer: 'https://gofile.io/',
                    'User-Agent': 'ExportUA/1.0',
                    Authorization: basicExpected,
                    'Accept-Encoding': 'gzip',
                    'X-Keep': 'yes',
                  },
                },
              },
              opts: { name: 'pack.zip', path: '/downloads' },
              res: { name: '', files: [{ name: 'pack.zip', path: '', size: 42 }] },
            },
          },
          {
            id: 't2',
            protocol: 'bt',
            status: 'running',
            meta: { req: { url: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567' } },
          },
          {
            id: 't3',
            protocol: 'ftp',
            status: 'error',
            meta: {
              req: { url: 'ftp://u1:p1@ftp.example.com/pub/readme.txt' },
              opts: { name: 'readme.txt', path: '/downloads' },
            },
          },
        ];
        const filtered = statusFilter.length
          ? allTasks.filter((item) => statusFilter.includes(item.status))
          : allTasks;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 0, msg: '', data: filtered }));
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const workDir = await mkdtemp(join(tmpdir(), 'gopeed-ef2-e2e-'));
  t.after(async () => {
    server.close();
    await rm(workDir, { recursive: true, force: true });
  });

  await t.test('resolves and downloads online .ef2 batch preserving all headers', async () => {
    const resCmd = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-format',
      'json',
      `${origin}/gofile_batch.ef2?token=abc`,
    ]);
    assert.equal(resCmd.code, 0, resCmd.stderr);
    const resolved = parseJsonOutput(resCmd.stdout);
    assert.equal(resolved.res.name, 'gofile_batch');
    assert.deepEqual(
      resolved.res.files.map((f) => f.name),
      ['archive1.bin', 'archive2.bin'],
    );
    assert.equal(resolved.res.files[0].req.extra.header.Cookie, 'accountToken=tok_gofile_1');
    assert.equal(resolved.res.files[0].req.extra.header.Authorization, basicExpected);

    const outDir = join(workDir, 'batch-dl');
    const dlCmd = await runGopeed([
      '-extension',
      EXT_DIR,
      '-D',
      outDir,
      '-format',
      'json',
      `${origin}/gofile_batch.ef2`,
    ]);
    assert.equal(dlCmd.code, 0, dlCmd.stderr);
    assert.equal(
      await readFile(join(outDir, 'gofile_batch', 'archive1.bin'), 'utf8'),
      'PAYLOAD-ARCHIVE-1',
    );
    assert.equal(
      await readFile(join(outDir, 'gofile_batch', 'archive2.bin'), 'utf8'),
      'PAYLOAD-ARCHIVE-2',
    );
  });

  await t.test('respects probeOnImport=true, groupMultiFiles=false, and parseOnlineEf2=false', async () => {
    const probedCmd = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-setting',
      'probeOnImport=true',
      '-format',
      'json',
      `${origin}/probe_list.ef2`,
    ]);
    assert.equal(probedCmd.code, 0, probedCmd.stderr);
    const probed = parseJsonOutput(probedCmd.stdout);
    assert.equal(probed.res.files.length, 1);
    assert.equal(probed.res.files[0].name, 'probed_测试.dat');
    assert.equal(probed.res.files[0].size, 16);

    const ungroupedCmd = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-setting',
      'groupMultiFiles=false',
      '-format',
      'json',
      `${origin}/gofile_batch.ef2`,
    ]);
    assert.equal(ungroupedCmd.code, 0, ungroupedCmd.stderr);
    const ungrouped = parseJsonOutput(ungroupedCmd.stdout);
    assert.equal(ungrouped.res.name, '');

    const rawFallbackCmd = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-setting',
      'parseOnlineEf2=false',
      '-format',
      'json',
      `${origin}/gofile_batch.ef2`,
    ]);
    assert.equal(rawFallbackCmd.code, 0, rawFallbackCmd.stderr);
    const fallback = parseJsonOutput(rawFallbackCmd.stdout);
    assert.equal(fallback.res.files.length, 1);
    assert.equal(fallback.res.files[0].name, 'gofile_batch.ef2');
  });

  await t.test('resolves and downloads ef2:// CLI URI with POST body and custom filename', async () => {
    const cliArgs =
      `-u ${origin}/files/post_download ` +
      `-r https://example.org/post ` +
      `-c "postCookie=yes" ` +
      `-d "token=xyz&mode=1" ` +
      `-s "custom_post.txt" -f`;
    const uri = 'ef2://' + Buffer.from(cliArgs, 'utf8').toString('base64');

    const outDir = join(workDir, 'post-dl');
    const dlCmd = await runGopeed([
      '-extension',
      EXT_DIR,
      '-D',
      outDir,
      '-format',
      'json',
      uri,
    ]);
    assert.equal(dlCmd.code, 0, dlCmd.stderr);
    assert.equal(await readFile(join(outDir, 'custom_post.txt'), 'utf8'), 'POST-DOWNLOAD-OK');
  });

  await t.test('resolves URL-safe base64 ef2:// multi-block URI and deduplicates filenames', async () => {
    const block =
      `<\r\n${origin}/files/archive1.bin\r\ncookie: accountToken=tok_gofile_1\r\nfilename: dup.bin\r\n>\r\n` +
      `<\r\n${origin}/files/archive2.bin\r\ncookie: accountToken=tok_gofile_2\r\nfilename: dup.bin\r\n>\r\n`;
    const b64 = Buffer.from(block, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const resCmd = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-format',
      'json',
      `ef2://${b64}?name=GoFile_Pack`,
    ]);
    assert.equal(resCmd.code, 0, resCmd.stderr);
    const resolved = parseJsonOutput(resCmd.stdout);
    assert.equal(resolved.res.name, 'GoFile_Pack');
    assert.deepEqual(
      resolved.res.files.map((f) => f.name),
      ['dup.bin', 'dup(1).bin'],
    );
  });

  await t.test('resolves ef2://paste (collapsed single-line), uppercase .EF2, and +/= standard base64', async () => {
    const collapsed =
      `< ${origin}/files/archive1.bin cookie: accountToken=tok_gofile_1 referer: https://gofile.io/d/abc User-Agent: GoFileAgent/1.0 username: alice password: p@ss X-Custom: ok-1 > ` +
      `< ${origin}/files/archive2.bin cookie: accountToken=tok_gofile_2 >`;
    const outDir = join(workDir, 'paste-dl');
    const dlCmd = await runGopeed([
      '-extension',
      EXT_DIR,
      '-D',
      outDir,
      '-setting',
      `pastedContent=${collapsed}`,
      '-format',
      'json',
      'ef2://paste',
    ]);
    assert.equal(dlCmd.code, 0, dlCmd.stderr);
    assert.equal(await readFile(join(outDir, 'ef2_batch', 'archive1.bin'), 'utf8'), 'PAYLOAD-ARCHIVE-1');
    assert.equal(await readFile(join(outDir, 'ef2_batch', 'archive2.bin'), 'utf8'), 'PAYLOAD-ARCHIVE-2');

    // Uppercase .EF2 URL match
    const upperCmd = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-format',
      'json',
      `${origin}/UPPER_BATCH.EF2`,
    ]);
    assert.equal(upperCmd.code, 0, upperCmd.stderr);
    assert.equal(parseJsonOutput(upperCmd.stdout).res.files.length, 2);

    // Standard Base64 containing '+', '/', and '=' padding in ef2:// URI
    const stdCmdText = `-u ${origin}/files/archive2.bin -c "accountToken=tok_gofile_2" --description "?>?"`;
    const stdB64 = Buffer.from(stdCmdText, 'utf8').toString('base64');
    assert.ok(stdB64.includes('+') || stdB64.includes('/') || stdB64.includes('='));
    const stdRes = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-format',
      'json',
      `ef2://${stdB64}`,
    ]);
    assert.equal(stdRes.code, 0, stdRes.stderr);
    const stdParsed = parseJsonOutput(stdRes.stdout);
    assert.equal(stdParsed.res.files[0].req.extra.header.Cookie, 'accountToken=tok_gofile_2');
  });

  await t.test('exports Gopeed tasks via ef2://export and ef2://export-uri through gblob', async () => {
    const outDir = join(workDir, 'export-dl');
    const exportCmd = await runGopeed([
      '-extension',
      EXT_DIR,
      '-D',
      outDir,
      '-setting',
      `apiUrl=${origin}`,
      '-setting',
      'apiToken=secret-token',
      '-setting',
      'exportEncoding=utf-8-bom',
      '-setting',
      'includeFilenameOnExport=true',
      '-format',
      'json',
      'ef2://export',
    ]);
    assert.equal(exportCmd.code, 0, exportCmd.stderr);
    const exportedBytes = await readFile(join(outDir, 'gopeed-tasks.ef2'));
    assert.deepEqual(Array.from(exportedBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    const parsed = parseEf2Bytes(exportedBytes);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].url, 'https://store1.gofile.io/download/web/1/pack.zip');
    assert.equal(parsed[0].cookie, 'accountToken=exported_tok');
    assert.equal(parsed[0].username, 'alice');
    assert.equal(parsed[0].password, 'p@ss');
    assert.equal(parsed[0].filename, 'pack.zip');
    assert.deepEqual(parsed[0].extraHeaders, { 'X-Keep': 'yes' });
    assert.equal(parsed[1].url, 'ftp://ftp.example.com/pub/readme.txt');
    assert.equal(parsed[1].username, 'u1');

    const uriCmd = await runGopeed([
      '-extension',
      EXT_DIR,
      '-D',
      outDir,
      '-setting',
      `apiUrl=${origin}`,
      '-setting',
      'apiToken=secret-token',
      '-format',
      'json',
      'ef2://export-uri?status=done&name=done-links.txt',
    ]);
    assert.equal(uriCmd.code, 0, uriCmd.stderr);
    const uriText = (await readFile(join(outDir, 'done-links.txt'), 'utf8')).trim();
    const lines = uriText.split(/\r?\n/);
    assert.equal(lines.length, 1);
    const uriEntries = parseEf2Uri(lines[0]);
    assert.equal(uriEntries[0].url, 'https://store1.gofile.io/download/web/1/pack.zip');
    assert.equal(uriEntries[0].cookie, 'accountToken=exported_tok');
  });

  await t.test('surfaces clear MessageErrors for auth failure, websocket URI, and headless pick', async () => {
    const authFail = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-setting',
      `apiUrl=${origin}`,
      '-setting',
      'apiToken=wrong-token',
      '-format',
      'json',
      'ef2://export',
    ]);
    assert.notEqual(authFail.code, 0);
    assert.match(authFail.stdout + authFail.stderr, /authentication/i);

    const wsFail = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-format',
      'json',
      'ef2://websocket:12345',
    ]);
    assert.notEqual(wsFail.code, 0);
    assert.match(wsFail.stdout + wsFail.stderr, /websocket/i);

    const pickFail = await runGopeed([
      'resolve',
      '-extension',
      EXT_DIR,
      '-format',
      'json',
      'ef2://pick',
    ]);
    assert.notEqual(pickFail.code, 0);
    assert.match(pickFail.stdout + pickFail.stderr, /WebView/i);
  });
});
