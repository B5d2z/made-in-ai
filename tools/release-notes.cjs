'use strict';

const fs = require('node:fs');
const path = require('node:path');

function notes(root = path.resolve(__dirname, '..')) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const heading = '## ' + version;
  const start = changelog.indexOf(heading);
  if (start < 0) throw Error('CHANGELOG.md is missing a section for ' + version);
  const rest = changelog.slice(start + heading.length);
  const next = rest.search(/\n## /);
  const section = (next < 0 ? rest : rest.slice(0, next)).trim();
  if (!section.includes('### العربية') || !section.includes('### English')) {
    throw Error('CHANGELOG.md section ' + version + ' must include Arabic and English notes');
  }
  const installer = 'MADE-IN-AI-Setup-' + version + '.exe';
  const archive = 'made-in-ai-app-' + version + '.zip';
  return [
    '## Windows setup / تثبيت ويندوز',
    '',
    'Download **' + installer + '** under Assets for a new Windows x64 installation. Existing users can check for updates in Settings.',
    '',
    'حمّل **' + installer + '** من المرفقات لتثبيت جديد على ويندوز. المستخدمون الحاليون يتحققون من التحديثات من الإعدادات.',
    '',
    'The unsigned Windows x64 installer requires internet access, Node.js 22.12 or later and Python 3.11–3.14. NVIDIA CUDA support is optional.',
    '',
    'المثبّت غير موقّع ويتطلب اتصالاً بالإنترنت وNode.js 22.12 أو أحدث وPython 3.11–3.14. دعم NVIDIA CUDA اختياري.',
    '',
    'Manual updates can also use **' + archive + '** with UPDATE.bat.',
    '',
    'يمكن التحديث اليدوي أيضاً عبر **' + archive + '** مع UPDATE.bat.',
    '',
    section,
    '',
  ].join('\n');
}

if (require.main === module) {
  try {
    const body = notes();
    if (process.argv[2]) fs.writeFileSync(process.argv[2], body);
    else process.stdout.write(body);
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exit(1);
  }
}

module.exports = notes;
