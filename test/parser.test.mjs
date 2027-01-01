import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CRLF,
  buildHeaders,
  createEf2Entry,
  decodeEf2Bytes,
  deduplicateFilenames,
  displayName,
  effectiveUrl,
  encodeEf2Bytes,
  encodeEf2Uri,
  isEf2Uri,
  parseEf2Bytes,
  parseEf2Input,
  parseEf2Text,
  parseEf2Uri,
  serializeEf2Entries,
} from '../src/parser.mjs';

test('parses GoFile Enhanced .ef2 output', () => {
  const raw =
    `<${CRLF}` +
    `https://store1.gofile.io/download/web/abc/archive1.zip${CRLF}` +
    `cookie: accountToken=tok_12345; theme=dark${CRLF}` +
    `>${CRLF}` +
    `<${CRLF}` +
    `https://store2.gofile.io/download/web/def/archive2.zip${CRLF}` +
    `cookie: accountToken=tok_12345; theme=dark${CRLF}` +
    `>${CRLF}`;

  const entries = parseEf2Text(raw);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].url, 'https://store1.gofile.io/download/web/abc/archive1.zip');
  assert.equal(entries[0].cookie, 'accountToken=tok_12345; theme=dark');
  assert.equal(displayName(entries[0], 0), 'archive1.zip');
  assert.equal(entries[1].url, 'https://store2.gofile.io/download/web/def/archive2.zip');
});

test('parses full IDM fields, custom headers, and FTP credentials', () => {
  const text = `
    < https://cdn.example.com/files/video.mp4
    Referer: https://example.com/watch?v=1
    User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)
    Cookie: a=1; arrow=x>y
    username: alice
    password: p@ss:word
    postdata: token=abc&mode=1
    description: Full HD Video
    filename: 01 - Episode.mp4
    X-Custom-Token: secret-42
    >

    <
    url: ftp://files.example.org:2121/pub/readme.txt
    username: ftpuser
    password: ftppass
    >
  `;
  const entries = parseEf2Text(text);
  assert.equal(entries.length, 2);

  const first = entries[0];
  assert.equal(first.url, 'https://cdn.example.com/files/video.mp4');
  assert.equal(first.referer, 'https://example.com/watch?v=1');
  assert.equal(first.userAgent, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  assert.equal(first.cookie, 'a=1; arrow=x>y');
  assert.equal(first.username, 'alice');
  assert.equal(first.password, 'p@ss:word');
  assert.equal(first.postdata, 'token=abc&mode=1');
  assert.equal(first.description, 'Full HD Video');
  assert.equal(first.filename, '01 - Episode.mp4');
  assert.deepEqual(first.extraHeaders, { 'X-Custom-Token': 'secret-42' });

  const second = entries[1];
  assert.equal(second.url, 'ftp://files.example.org:2121/pub/readme.txt');
  assert.equal(effectiveUrl(second), 'ftp://ftpuser:ftppass@files.example.org:2121/pub/readme.txt');
});

test('decodes UTF-8, UTF-8 BOM, UTF-16 LE, and UTF-16 BE', () => {
  const sample = '<\r\nhttps://example.com/test.zip\r\ndescription: 中文描述测试\r\n>\r\n';
  const utf8 = Buffer.from(sample, 'utf8');
  const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]);

  // UTF-16 LE with BOM
  const utf16leBody = Buffer.from(sample, 'utf16le');
  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16leBody]);

  // UTF-16 BE with BOM
  const utf16beBody = Buffer.alloc(utf16leBody.length);
  for (let i = 0; i < utf16leBody.length; i += 2) {
    utf16beBody[i] = utf16leBody[i + 1];
    utf16beBody[i + 1] = utf16leBody[i];
  }
  const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16beBody]);

  for (const raw of [utf8, utf8Bom, utf16le, utf16be]) {
    const decoded = decodeEf2Bytes(raw);
    assert.ok(decoded.includes('中文描述测试'));
    const entries = parseEf2Bytes(raw);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].description, '中文描述测试');
  }
});

test('buildHeaders overrides case-insensitively and adds Basic Auth + POST Content-Type', () => {
  const entry = createEf2Entry({
    url: 'https://example.com/file.bin',
    cookie: 'session=real_token',
    referer: 'https://example.com/',
    userAgent: 'CustomUA/2.0',
    username: 'bob',
    password: 'pw',
    postdata: 'a=1&b=2',
    extraHeaders: { 'X-Test': '1' },
  });
  const base = {
    cookie: 'old=1',
    referer: 'https://old.example/',
    'Accept-Language': 'zh-CN',
  };
  const headers = buildHeaders(entry, base);
  const lowered = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  assert.equal(lowered.cookie, 'session=real_token');
  assert.equal(lowered.referer, 'https://example.com/');
  assert.equal(lowered['user-agent'], 'CustomUA/2.0');
  assert.equal(lowered['x-test'], '1');
  assert.equal(lowered['accept-language'], 'zh-CN');
  assert.equal(lowered['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(
    lowered.authorization,
    `Basic ${Buffer.from('bob:pw', 'utf8').toString('base64')}`,
  );
  const cookieKeys = Object.keys(headers).filter((k) => k.toLowerCase() === 'cookie');
  assert.equal(cookieKeys.length, 1);
});

test('serializes roundtrip and prevents CRLF boundary injection', () => {
  const entries = [
    createEf2Entry({
      url: 'https://example.com/a.zip',
      cookie: 'a=1\r\n>\r\n<\r\nhttps://evil.com/x',
      referer: 'https://example.com/ref',
      userAgent: 'TestAgent/1.0',
      filename: 'custom.zip',
    }),
  ];
  const serialized = serializeEf2Entries(entries, {
    includeExtraHeaders: true,
    includeFilename: true,
  });
  assert.ok(serialized.includes(CRLF));
  const reparsed = parseEf2Text(serialized);
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].url, 'https://example.com/a.zip');
  assert.equal(reparsed[0].filename, 'custom.zip');
  assert.ok(!reparsed[0].cookie.includes('\n'));

  const bomBytes = encodeEf2Bytes(entries, { encoding: 'utf-8-bom' });
  assert.deepEqual(Array.from(bomBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  assert.equal(parseEf2Bytes(bomBytes)[0].url, 'https://example.com/a.zip');
});

test('parses MotooriKashin/ef2 CLI URI with Windows paths and quotes', () => {
  const cmd =
    '-u https://upos.bilivideo.com/v.m4s ' +
    '-r https://www.bilibili.com/video/BV1xx ' +
    '-a "Mozilla/5.0 Bilibili/1.0" ' +
    '-c "SESSDATA=abc; bili_jct=xyz" ' +
    '-o "F:\\下载\\B站视频" ' +
    '-s "测试视频 01.mp4" -f -q';
  const uri = 'ef2://' + Buffer.from(cmd, 'utf8').toString('base64');
  assert.equal(isEf2Uri(uri), true);

  const entries = parseEf2Uri(uri);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].url, 'https://upos.bilivideo.com/v.m4s');
  assert.equal(entries[0].referer, 'https://www.bilibili.com/video/BV1xx');
  assert.equal(entries[0].userAgent, 'Mozilla/5.0 Bilibili/1.0');
  assert.equal(entries[0].cookie, 'SESSDATA=abc; bili_jct=xyz');
  assert.equal(entries[0].outputFolder, 'F:\\下载\\B站视频');
  assert.equal(entries[0].filename, '测试视频 01.mp4');
});

test('parses URL-safe base64 ef2:// URI wrapping multi-block .ef2 text', () => {
  const block =
    '<\r\nhttps://example.com/1.bin\r\ncookie: k=1\r\n>\r\n' +
    '<\r\nhttps://example.com/2.bin\r\n>\r\n';
  const payload = Buffer.from(block, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const entries = parseEf2Uri(`ef2://${payload}`);
  assert.deepEqual(
    entries.map((e) => e.url),
    ['https://example.com/1.bin', 'https://example.com/2.bin'],
  );
  assert.equal(entries[0].cookie, 'k=1');
});

test('encodeEf2Uri roundtrips cleanly', () => {
  const original = createEf2Entry({
    url: 'https://example.com/file.zip',
    referer: 'https://example.com/page',
    userAgent: 'GopeedAgent/2.1 (Linux)',
    cookie: 'sid="quoted"; token=123',
    filename: 'My Archive.zip',
    username: 'u1',
    password: 'p1',
    extraHeaders: { 'X-API-Key': 'k-999' },
  });
  const uri = encodeEf2Uri(original);
  assert.ok(uri.startsWith('ef2://'));
  const decoded = parseEf2Uri(uri);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].url, original.url);
  assert.equal(decoded[0].referer, original.referer);
  assert.equal(decoded[0].userAgent, original.userAgent);
  assert.equal(decoded[0].cookie, original.cookie);
  assert.equal(decoded[0].filename, original.filename);
  assert.equal(decoded[0].username, original.username);
  assert.equal(decoded[0].password, original.password);
  assert.deepEqual(decoded[0].extraHeaders, { 'X-API-Key': 'k-999' });
});

test('rejects websocket control URI and parses mixed input + deduplicates filenames', () => {
  assert.throws(() => parseEf2Uri('ef2://websocket:12345'));

  const uri = encodeEf2Uri(createEf2Entry({ url: 'https://example.com/from_uri.zip' }));
  const mixed = `<\nhttps://example.com/from_block.zip\n>\n${uri}\n`;
  const entries = parseEf2Input(mixed);
  assert.deepEqual(
    entries.map((e) => e.url),
    ['https://example.com/from_block.zip', 'https://example.com/from_uri.zip'],
  );

  // Single-line escaped newline paste
  const escaped = '<\\nhttps://example.com/escaped.zip\\ncookie: a=1\\n>';
  assert.equal(parseEf2Input(escaped)[0].cookie, 'a=1');

  // Single-line space-collapsed paste (e.g. from single-line settings TextField)
  const collapsed =
    '< https://store1.gofile.io/download/web/1/a.zip cookie: accountToken=tok1; theme=dark referer: https://gofile.io/ > ' +
    '< https://store2.gofile.io/download/web/2/b.zip cookie: accountToken=tok2 >';
  const collapsedEntries = parseEf2Input(collapsed);
  assert.equal(collapsedEntries.length, 2);
  assert.equal(collapsedEntries[0].url, 'https://store1.gofile.io/download/web/1/a.zip');
  assert.equal(collapsedEntries[0].cookie, 'accountToken=tok1; theme=dark');
  assert.equal(collapsedEntries[0].referer, 'https://gofile.io/');
  assert.equal(collapsedEntries[1].url, 'https://store2.gofile.io/download/web/2/b.zip');
  assert.equal(collapsedEntries[1].cookie, 'accountToken=tok2');

  assert.deepEqual(
    deduplicateFilenames(['archive.zip', 'Archive.zip', 'archive.zip', 'CON']),
    ['archive.zip', 'Archive(1).zip', 'archive(2).zip', '_CON'],
  );
});
