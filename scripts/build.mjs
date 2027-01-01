#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modules = [
  'src/parser.mjs',
  'src/exporter.mjs',
  'src/picker.mjs',
  'src/index.mjs',
];

function stripModuleSyntax(source, relPath) {
  let out = source.replace(/\r\n/g, '\n');
  // Remove static ES import declarations (single-line or multi-line).
  out = out.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  // Strip `export ` prefixes on declarations.
  out = out.replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  // Remove bare `export { ... };` re-export blocks if any.
  out = out.replace(/^export\s*\{[\s\S]*?\};?\s*$/gm, '');
  return `  // --- ${relPath} ---\n${out.trim()}\n`;
}

const chunks = modules.map((relPath) => {
  const fullPath = resolve(root, relPath);
  const content = readFileSync(fullPath, 'utf8');
  return stripModuleSyntax(content, relPath);
});

const bundle = [
  '// Built by scripts/build.mjs — do not edit dist/index.js directly.',
  '(function () {',
  "  'use strict';",
  '',
  ...chunks,
  '})();',
  '',
].join('\n');

const outPath = resolve(root, 'dist/index.js');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, bundle, 'utf8');

// Verify syntax using Node's parser.
execFileSync(process.execPath, ['--check', outPath], { stdio: 'inherit' });
console.log(`Built ${outPath} (${Buffer.byteLength(bundle, 'utf8')} bytes)`);
