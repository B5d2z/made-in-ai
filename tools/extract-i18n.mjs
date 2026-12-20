import fs from 'node:fs';
import path from 'node:path';
import { transformI18n } from './i18n-plugin.mjs';

const root = process.cwd();
const srcRoot = path.join(root, 'src');
const outPath = process.argv[2] || path.join(root, 'src', 'i18n', 'keys.json');

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(tsx?|jsx?)$/.test(entry.name)) files.push(full);
  }
})(srcRoot);

const collect = [];
for (const file of files) {
  if (file.includes(`${path.sep}i18n${path.sep}`)) continue;
  const code = fs.readFileSync(file, 'utf8');
  if (!/[\u0600-\u06FF]/.test(code)) continue;
  try {
    transformI18n(code, file, { collect });
  } catch (error) {
    console.error('FAILED', path.relative(root, file), error.message);
    process.exitCode = 1;
  }
}

const map = new Map();
for (const item of collect) {
  const rel = path.relative(root, item.file).replace(/\\/g, '/');
  if (!map.has(item.key)) map.set(item.key, { file: rel, lines: new Set() });
  map.get(item.key).lines.add(item.line);
}

const keys = [...map.entries()].map(([key, meta]) => ({
  key,
  file: meta.file,
  lines: [...meta.lines].sort((a, b) => a - b),
}));

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(keys, null, 1), 'utf8');
console.log(`keys: ${keys.length} from ${files.length} files -> ${path.relative(root, outPath)}`);
