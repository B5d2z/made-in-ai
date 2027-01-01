const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { secureIpc, singleFlight, stopTraining } = require('../electron/lifecycle');
const storage = require('../electron/storage');
const providers = require('../electron/providers');

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mia-check-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('failed launch restores previous model and preserves incomplete files', t => {
  const root=temporary(t);
  const project=storage.projectPaths(root,'p123','تجربة');
  const {dir,out}=project;
  fs.mkdirSync(out,{recursive:true});
  storage.atomicJson(path.join(out,'meta.json'),{step:50});
  assert.deepEqual(storage.projectPaths(root,'p123','Renamed',project),project);
  assert.throws(()=>storage.prepareOutput(project,false,true));
  assert.equal(storage.prepareOutput(project,true),undefined);
  const archive=storage.prepareOutput(project,false,false);
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out,'unfinished'),'1');
  assert.equal(storage.restorePrevious(out,archive),true);
  assert.equal(storage.readJson(path.join(out,'meta.json')).step,50);
  assert.ok(fs.readdirSync(dir).some(n=>n.startsWith('incomplete-')));
  assert.equal(storage.restorePrevious(out,archive),false);
});

test('failed reads never silently reset corrupt JSON', t => {
  const root=temporary(t), file=path.join(root,'config.json');
  fs.writeFileSync(file,'{');
  assert.throws(()=>storage.readJson(file,{}));
  assert.equal(fs.readFileSync(file,'utf8'),'{');
  assert.throws(()=>storage.checkedPath(root,root));
  assert.throws(()=>storage.checkedPath(root,path.dirname(root)));
  assert.throws(()=>storage.projectPaths(root,'invalid/id','test'));
});

test('copy excludes cache and flags and never overwrites an existing model',async t=>{
  const root=temporary(t), out=path.join(root,'out'), dest=path.join(root,'copy');
  fs.mkdirSync(path.join(out,'.cache'),{recursive:true});
  for (const name of ['.stop','.undo.pt','model.pt','project.json','secrets.json','model.pt.tmp']) fs.writeFileSync(path.join(out,name),'123');
  await storage.copyModel(out,dest);
  assert.deepEqual(fs.readdirSync(dest),['model.pt']);
  assert.equal(await storage.directorySize(dest),3);
  await assert.rejects(storage.copyModel(out,dest));
  await assert.rejects(storage.copyModel(out,path.join(out,'copy')));
});

test('stop requests share a single wait and only finish on process close', async t=>{
  const root=temporary(t);
  const child=Object.assign(new EventEmitter(),{exitCode:null,stopPath:path.join(root,'.stop'),pausePath:path.join(root,'.paused')});
  fs.writeFileSync(child.pausePath,'1');
  const first=stopTraining(child);
  assert.equal(first,stopTraining(child));
  assert.ok(fs.existsSync(child.stopPath));
  assert.ok(!fs.existsSync(child.pausePath));
  child.emit('close',0);
  await first;
  assert.equal(child.listenerCount('close'),0);
  await assert.rejects(stopTraining(child,5));
  assert.equal(child.listenerCount('close'),0);
});

test('concurrent polls share one process and failures can be retried',async()=>{
  let calls=0;
  const read=singleFlight(async()=>{ if(++calls===1)throw Error('busy');return calls; });
  await assert.rejects(read());
  assert.deepEqual(await Promise.all(Array.from({length:50},()=>read())),Array(50).fill(2));
});

test('only active application frame can call IPC',()=>{
  let handler;
  const wc={mainFrame:{},isDestroyed:()=>false};
  secureIpc({handle:(_,fn)=>{handler=fn}},()=>({webContents:wc})).handle('x',()=>1);
  assert.equal(handler({sender:wc,senderFrame:wc.mainFrame}),1);
  assert.throws(()=>handler({sender:wc,senderFrame:{}}));
  assert.throws(()=>handler({sender:{},senderFrame:wc.mainFrame}));
});

test('keyed remote providers require HTTPS and never follow redirects or reflect keys',async()=>{
  let calls=0;
  const params={id:'custom-1',key:'fake-test-key',fetchImpl:async(_,options)=>{
    calls++;
    assert.equal(options.redirect,'error');
    return new Response('fake-test-key',{status:401});
  }};
  await assert.rejects(providers.listModels({...params,baseUrl:'http://example.invalid'}),/HTTPS/);
  assert.equal(calls,0);
  await assert.rejects(providers.listModels({...params,baseUrl:'https://example.invalid'}),e=>!e.message.includes(params.key));
  assert.equal(calls,1);
});

test('studio keeps split Arabic bytes intact and does not pass settings to Python',async()=>{
  let run;
  const fake=(args,env)=>{
    assert.deepEqual(env,{});
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()});
    const bytes=Buffer.from(JSON.stringify({type:'result',result:'اختبار'})+'\n');
    setImmediate(()=>{
      for (const b of bytes) child.stdout.write(Buffer.from([b]));
      child.stdout.end();
      child.emit('close',0);
    });
    return child;
  };
  require('../electron/studio')({ipcMain:{handle:(name,fn)=>{run=fn}},settingsOf:()=>({ws:'private'}),spawnPython:fake,TRAINER:'trainer.py'});
  assert.equal(await run({},'mediaCaps'),'اختبار');
});
