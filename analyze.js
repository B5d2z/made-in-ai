const fs = require('fs');
const crypto = require('crypto');
module.exports = function analyzeJsonl(path) {
  const lines = fs.readFileSync(path, 'utf8').split(/\r?\n/);
  const seen = new Set();
  let rows = 0, invalid = 0, empty = 0, duplicates = 0, firstError = null;
  lines.forEach((raw, i) => {
    const t = raw.trim();
    if (!t) return;
    rows++;
    try {
      const v = JSON.parse(t);
      if (!v || typeof v !== 'object' || !Object.keys(v).length) empty++;
      const h = crypto.createHash('sha1').update(t).digest('hex');
      if (seen.has(h)) duplicates++; else seen.add(h);
    } catch (e) {
      invalid++;
      if (!firstError) firstError = `السطر ${i + 1}: ${e.message}`;
    }
  });
  const good = Math.max(0, rows - invalid - empty - duplicates);
  return { rows, invalid, empty, duplicates, quality: rows ? Math.round(good * 100 / rows) : 0, firstError };
};
