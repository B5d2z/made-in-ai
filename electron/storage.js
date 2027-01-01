'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function inside(base, file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return false;
  const relative = path.relative(base, file);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function checkedPath(root, target) {
  if (!inside(root, target)) throw Error('Path outside workspace');
  const base = fs.realpathSync(root);
  let current = path.resolve(root);
  for (const part of path.relative(root, target).split(path.sep)) {
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (err) { if (err.code === 'ENOENT') break; throw err; }
    if (stat.isSymbolicLink() || !inside(base, fs.realpathSync(current))) throw Error('Unsafe workspace link');
  }
  return path.resolve(target);
}

function atomicJson(file, value) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), {flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw Error('Cannot read ' + path.basename(file) + '. The original file was preserved.');
  }
}

function projectPaths(root, id, name, previous) {
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(id)) throw Error('Invalid project identifier');
  const slug = String(name || 'project').replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 40) || 'project';
  const projects = path.join(root,'Projects');
  let dir = path.join(projects, slug+'-'+id);
  const saved = previous?.dir || (previous?.out && path.dirname(previous.out));
  if (saved && path.relative(projects,path.dirname(saved))==='' && path.basename(saved).endsWith('-'+id)) dir=saved;
  const out = checkedPath(root,path.join(dir,'model'));
  checkedPath(root,path.join(dir,'data'));
  return {dir,out};
}

function prepareOutput({dir,out},resume,protectedRun) {
  const metadata=path.join(out,'meta.json');
  if (resume) {
    if (!fs.existsSync(metadata)) throw Error('تعذّر الاستئناف. ملف تعريف النموذج غير موجود. لم تتغيّر الأوزان.');
    return;
  }
  if (!fs.existsSync(out) || !fs.readdirSync(out).length) return;
  if (protectedRun) throw Error('MCP cannot replace an existing model.');
  const archive=path.join(dir,'previous-'+Date.now()+'-'+randomUUID().slice(0,8));
  fs.renameSync(out,archive);
  return archive;
}

async function directorySize(root) {
  const todo=[root];
  let bytes=0;
  while(todo.length) {
    const dir=todo.pop();
    try {
      const stream=await fs.promises.opendir(dir);
      for await(const entry of stream) {
        if(entry.isSymbolicLink())continue;
        const file=path.join(dir,entry.name);
        if(entry.isDirectory())todo.push(file);
        else if(entry.isFile())bytes+=(await fs.promises.lstat(file).catch(()=>null))?.size||0;
      }
    } catch (error) {
      if(!['EACCES','EPERM','ENOENT','ENOTDIR'].includes(error.code))throw error;
    }
  }
  return bytes;
}

async function copyModel(source, destination) {
  const stat=await fs.promises.lstat(source);
  if(!stat.isDirectory() || stat.isSymbolicLink())throw Error('Invalid model folder');
  const real=await fs.promises.realpath(source);
  const parent=await fs.promises.realpath(path.dirname(destination));
  if (real===parent || inside(real,parent)) throw Error('اختر وجهة خارج مجلد النموذج.');
  await fs.promises.cp(source,destination,{recursive:true,force:false,errorOnExist:true,
    filter: async file => (file===source || (!path.basename(file).startsWith('.') &&
      !['secrets.json','train.json','project.json'].includes(path.basename(file).toLowerCase()) &&
      !file.toLowerCase().endsWith('.tmp')))
      && !(await fs.promises.lstat(file)).isSymbolicLink()});
}
function restorePrevious(out,archive) {
  if(!archive || fs.existsSync(path.join(out,'meta.json'))) return false;
  if(fs.existsSync(out)) fs.renameSync(out,path.join(path.dirname(out),'incomplete-'+randomUUID()));
  fs.renameSync(archive,out);
  return true;
}

module.exports={restorePrevious,inside,checkedPath,readJson,atomicJson,projectPaths,prepareOutput,directorySize,copyModel};
