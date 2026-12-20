import path from 'node:path';
import babel from '@babel/core';

const { transformSync, types: t } = babel;

const AR_RE = /[\u0600-\u06FF]/;
const I18N_ENTRY = path.resolve(process.cwd(), 'src/i18n/index.ts');

const KEY_SKIP_PARENTS = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'TSImportType',
  'TSLiteralType',
  'TSEnumMember',
  'DirectiveLiteral',
]);

const DATA_NAMES = new Set([
  'DEFAULT_TRAINER_PROMPT', 'Q_FIELD_KEYS', 'A_FIELD_KEYS', 'TURN_KEYS',
  'WRAPPER_KEYS', 'USER_ROLES', 'ASSISTANT_ROLES', 'system',
]);
const DATA_FIELDS = new Set(['prompt', 'content', 'code']);

function isSourceText(nodePath) {
  return Boolean(nodePath.findParent(({ node }) => {
    if (t.isVariableDeclarator(node)) return DATA_NAMES.has(node.id.name);
    if (t.isObjectProperty(node)) return DATA_FIELDS.has(node.key.name) && !(node.key.name === 'prompt' && t.isTemplateLiteral(node.value));
    if (t.isFunctionDeclaration(node)) return node.id?.name === 'buildPersonaSystem';
    return t.isCallExpression(node) && t.isMemberExpression(node.callee)
      && (t.isIdentifier(node.callee.object, { name: 'last' }) || t.isMemberExpression(node.callee.object) && t.isIdentifier(node.callee.object.property, { name: 'system' }))
      && t.isIdentifier(node.callee.property, { name: 'includes' });
  }));
}

function isNonComputedKey(path) {
  const parent = path.parent;
  if (!parent) return false;
  if (parent.type === 'ObjectProperty' && parent.key === path.node && !parent.computed) return true;
  if ((parent.type === 'ObjectMethod' || parent.type === 'ClassMethod' || parent.type === 'ClassProperty') && parent.key === path.node && !parent.computed) return true;
  if (parent.type === 'MemberExpression' && parent.property === path.node && !parent.computed) return true;
  return false;
}

export function jsxTextKey(value) {
  return value.replace(/\s+/g, ' ').trim();
}

export function templatePattern(quasis) {
  let pattern = '';
  quasis.forEach((quasi, index) => {
    pattern += quasi.value.cooked ?? quasi.value.raw;
    if (index < quasis.length - 1) pattern += `{${index}}`;
  });
  return pattern;
}

export function createI18nPlugin(options = {}) {
  const { collect = null } = options;
  const done = new WeakSet();
  const record = (key, node, filename) => {
    if (collect && key) collect.push({ key, file: filename, line: node.loc ? node.loc.start.line : 0 });
  };
  const call = (key, args) => {
    const literal = t.stringLiteral(key);
    done.add(literal);
    return t.callExpression(t.identifier('__t'), args ? [literal, ...args] : [literal]);
  };
  return {
    name: 'mia-i18n',
    visitor: {
      Program: {
        enter(_programPath, state) {
          state.file.set('miaDirty', false);
        },
        exit(programPath, state) {
          const filename = (state.filename || state.file.opts.filename || '').replace(/\\/g, '/');
          if (!state.file.get('miaDirty')) return;
          if (path.resolve(filename) === I18N_ENTRY) return;
          let relative = path.relative(path.dirname(path.resolve(filename)), I18N_ENTRY).replace(/\\/g, '/');
          if (!relative.startsWith('.')) relative = `./${relative}`;
          relative = relative.replace(/\/index(\.ts)?$/, '');
          const imp = t.importDeclaration(
            [t.importSpecifier(t.identifier('__t'), t.identifier('t'))],
            t.stringLiteral(relative),
          );
          programPath.unshiftContainer('body', imp);
          state.file.set('miaDirty', false);
        },
      },

      StringLiteral(stringPath, state) {
        const node = stringPath.node;
        if (done.has(node)) return;
        if (!AR_RE.test(node.value)) return;
        if (KEY_SKIP_PARENTS.has(stringPath.parent.type)) return;
        if (isNonComputedKey(stringPath)) return;
        if (isSourceText(stringPath)) return;
        const filename = (state.filename || state.file.opts.filename || '').replace(/\\/g, '/');
        record(node.value, node, filename);
        if (collect === null && state.file) state.file.set('miaDirty', true);
        const expression = call(node.value);
        if (stringPath.parent.type === 'JSXAttribute') {
          stringPath.replaceWith(t.jsxExpressionContainer(expression));
        } else {
          stringPath.replaceWith(expression);
        }
      },

      JSXText(jsxPath, state) {
        const raw = jsxPath.node.value;
        const key = jsxTextKey(raw);
        if (!key || !AR_RE.test(key)) return;
        if (isSourceText(jsxPath)) return;
        const filename = (state.filename || state.file.opts.filename || '').replace(/\\/g, '/');
        record(key, jsxPath.node, filename);
        if (collect === null && state.file) state.file.set('miaDirty', true);
        const lead = /^[ \t]+(?=\S)/.test(raw);
        const trail = /\S[ \t]+$/.test(raw);
        let expression = call(key);
        if (lead) expression = t.binaryExpression('+', t.stringLiteral(' '), expression);
        if (trail) expression = t.binaryExpression('+', expression, t.stringLiteral(' '));
        jsxPath.replaceWith(t.jsxExpressionContainer(expression));
      },

      TemplateLiteral(tplPath, state) {
        if (tplPath.parent.type === 'TaggedTemplateExpression') return;
        const node = tplPath.node;
        if (!node.quasis.some((quasi) => AR_RE.test(quasi.value.cooked ?? quasi.value.raw))) return;
        if (isSourceText(tplPath)) return;
        const pattern = templatePattern(node.quasis);
        const filename = (state.filename || state.file.opts.filename || '').replace(/\\/g, '/');
        record(pattern, node, filename);
        if (collect === null && state.file) state.file.set('miaDirty', true);
        const args = node.expressions.length ? [t.arrayExpression(node.expressions)] : undefined;
        tplPath.replaceWith(call(pattern, args));
      },
    },
  };
}

export function transformI18n(code, filename, options = {}) {
  const result = transformSync(code, {
    filename,
    babelrc: false,
    configFile: false,
    sourceMaps: true,
    compact: false,
    parserOpts: { sourceType: 'module', plugins: ['typescript', 'jsx'] },
    generatorOpts: { retainLines: false, comments: false },
    plugins: [createI18nPlugin(options)],
  });
  return result;
}

export function i18nVitePlugin() {
  const norm = (value) => value.replace(/\\/g, '/');
  const srcRoot = `${norm(path.resolve(process.cwd(), 'src'))}/`;
  const i18nRoot = `${norm(path.resolve(process.cwd(), 'src/i18n'))}/`;
  return {
    name: 'mia-i18n-transform',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = norm(id.split('?')[0]);
      if (!cleanId.startsWith(srcRoot)) return null;
      if (!/\.(tsx?|jsx?)$/.test(cleanId)) return null;
      if (cleanId.startsWith(i18nRoot)) return null;
      if (!AR_RE.test(code)) return null;
      const result = transformI18n(code, cleanId);
      if (!result || typeof result.code !== 'string') return null;
      return { code: result.code, map: result.map };
    },
  };
}
