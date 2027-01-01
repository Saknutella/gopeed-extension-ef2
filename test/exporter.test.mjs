import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportGopeedTasksToEf2Payload,
  exportGopeedTasksToEf2Text,
  exportGopeedTasksToEf2Uris,
  extractEntriesFromGopeedTask,
  isGopeedTaskExportable,
} from '../src/exporter.mjs';
import { parseEf2Bytes, parseEf2Text, parseEf2Uri } from '../src/parser.mjs';

test('extracts HTTP Gopeed task, filters noise headers, and decodes Basic Auth', () => {
  const basicToken = Buffer.from('alice:s3cr3t', 'utf8').toString('base64');
  const task = {
    id: 'task-1',
    protocol: 'http',
    status: 'done',
    meta: {
      req: {
        url: 'https://store1.gofile.io/download/web/1/pack.zip',
        extra: {
          method: 'POST',
          body: 'k=v',
          header: {
            'Accept-Encoding': 'gzip, deflate',
            'Accept-Language': 'zh-CN',
            'Sec-Fetch-Dest': 'document',
            Cookie: 'accountToken=real_token',
            Referer: 'https://gofile.io/',
            'User-Agent': 'CustomUA/3.0',
            Authorization: `Basic ${basicToken}`,
            'X-Custom': 'hello',
          },
        },
      },
      res: {
        name: '',
        files: [{ name: 'pack.zip', path: '', size: 123 }],
      },
      opts: {
        name: 'custom-pack.zip',
        path: '/downloads',
      },
    },
  };

  const entries = extractEntriesFromGopeedTask(task);
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.equal(entry.url, 'https://store1.gofile.io/download/web/1/pack.zip');
  assert.equal(entry.cookie, 'accountToken=real_token');
  assert.equal(entry.referer, 'https://gofile.io/');
  assert.equal(entry.userAgent, 'CustomUA/3.0');
  assert.equal(entry.username, 'alice');
  assert.equal(entry.password, 's3cr3t');
  assert.equal(entry.postdata, 'k=v');
  assert.equal(entry.filename, 'custom-pack.zip');
  assert.deepEqual(entry.extraHeaders, { 'X-Custom': 'hello' });
});

test('extracts multi-file FTP task respecting selectFiles and stripping credentials', () => {
  const task = {
    id: 'ftp-1',
    protocol: 'ftp',
    status: 'running',
    meta: {
      req: {
        url: 'ftps://dev:pwd@ftp.example.com:990/pub/',
      },
      res: {
        name: 'pub',
        files: [
          { name: 'a.tar.gz', path: 'sub', size: 10 },
          { name: 'b.tar.gz', path: 'sub', size: 20 },
        ],
      },
      opts: {
        path: '/downloads',
        selectFiles: [0],
      },
    },
  };

  const selected = extractEntriesFromGopeedTask(task, { onlySelected: true });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].url, 'ftps://ftp.example.com:990/pub/sub/a.tar.gz');
  assert.equal(selected[0].username, 'dev');
  assert.equal(selected[0].password, 'pwd');
  assert.equal(selected[0].filename, 'a.tar.gz');

  const all = extractEntriesFromGopeedTask(task, { onlySelected: false });
  assert.equal(all.length, 2);
});

test('skips BitTorrent, ed2k, blob, and self-export tasks and roundtrips exports', () => {
  const httpTask = {
    id: 't-http',
    protocol: 'http',
    status: 'done',
    meta: {
      req: {
        url: 'https://cdn.example.com/movie.mkv',
        extra: {
          header: {
            Cookie: 'sid=xyz',
            Referer: 'https://cdn.example.com/',
          },
        },
      },
      opts: { name: 'movie.mkv', path: '/downloads' },
    },
  };
  const btTask = {
    id: 't-bt',
    protocol: 'bt',
    status: 'running',
    meta: { req: { url: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567' } },
  };
  const selfExportTask = {
    id: 't-self',
    protocol: 'http',
    status: 'done',
    meta: { req: { rawUrl: 'ef2://export', url: 'gblob://12345' } },
  };

  assert.equal(isGopeedTaskExportable(httpTask), true);
  assert.equal(isGopeedTaskExportable(btTask), false);
  assert.equal(isGopeedTaskExportable(selfExportTask), false);

  const textRes = exportGopeedTasksToEf2Text([httpTask, btTask, selfExportTask]);
  assert.equal(textRes.count, 1);
  assert.equal(textRes.skipped, 2);
  assert.equal(parseEf2Text(textRes.text)[0].cookie, 'sid=xyz');

  const payload = exportGopeedTasksToEf2Payload([httpTask, btTask], {
    encoding: 'utf-8-bom',
    includeFilename: true,
  });
  assert.equal(payload.count, 1);
  assert.deepEqual(Array.from(payload.bytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  const reparsed = parseEf2Bytes(payload.bytes);
  assert.equal(reparsed[0].url, 'https://cdn.example.com/movie.mkv');
  assert.equal(reparsed[0].referer, 'https://cdn.example.com/');
  assert.equal(reparsed[0].filename, 'movie.mkv');

  const uriRes = exportGopeedTasksToEf2Uris([httpTask, btTask]);
  assert.equal(uriRes.uris.length, 1);
  assert.equal(uriRes.skipped, 1);
  const uriEntries = parseEf2Uri(uriRes.uris[0]);
  assert.equal(uriEntries[0].url, 'https://cdn.example.com/movie.mkv');
  assert.equal(uriEntries[0].cookie, 'sid=xyz');
});
