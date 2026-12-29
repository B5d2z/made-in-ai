const {test}=require('node:test');
const assert=require('node:assert/strict');
const events=require('node:events');
const register=require('../electron/mcp');
test('MCP discovery, parallel reads, serialized writes, consent and permissions', async t=>{
  const ipc=new events.EventEmitter();
  ipc.handle=(key,fn)=>ipc[key]=fn;
  const calls=[];
  let active=0, peak=0, writers=0, peakWriters=0;
  const sender={mainFrame:{},isDestroyed:()=>false,send(key,arg){
    if(key==='mcp:prompt'&&arg)ipc.emit('mcp:decision',e,arg.key,true);
    if(key!=='mcp:call')return;
    const write=arg.name==="configure_architecture";
    if(write)peakWriters=Math.max(peakWriters,++writers);
    calls.push(arg);
    active++;peak=Math.max(peak,active);
    setTimeout(async()=>{
      if(arg.name==='configure_architecture')
        assert.equal(await ipc['mcp:approve'](e,arg.key,'review'),true);
      active--;
      if(write)writers--;
      ipc.emit('mcp:result',e,{key:arg.key,result:{accepted:arg.args}});
    },20);
  }};
  const e={sender,senderFrame:sender.mainFrame};
  const stop=register({ipcMain:ipc,windowOf:()=>({isDestroyed:()=>false,isFocused:()=>true,webContents:sender,flashFrame(){}})});
  t.after(stop);
  const manage=(action,control)=>ipc['mcp:manage'](e,action,control);
  const {url}=await manage('start',true);
  const original=global.fetch;
  let auth;
  global.fetch=(url,options)=>{auth=options.headers.Authorization;return original(url,options)};
  try{assert.equal((await manage('test')).stats.ok,0)}finally{global.fetch=original}
  async function rpc(name,args={},header=name){
    const version='2026-07-28';
    const res=await original(url,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json','Mcp-Method':'tools/call','Mcp-Name':header,'MCP-Protocol-Version':version},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args,_meta:{
        'io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},
        'io.modelcontextprotocol/clientCapabilities':{},'io.modelcontextprotocol/protocolVersion':version}}})});
    return res.json();
  }
  const shape={projectId:'p',layers:49,hidden:129,heads:8,ctx:40960,headDim:16,attention:'gqa',kvHeads:2,activation:'swiglu',bias:false};
  const result=await Promise.all([...Array.from({length:9},()=>rpc('list_projects')),
    ...[49,50,51].map(layers=>rpc('configure_architecture',{...shape,layers}))]);
  assert.ok(result.every(x=>x.result&&!x.result.isError));
  assert.ok(peak>1);
  assert.equal(peakWriters,1);
  assert.deepEqual(calls.filter(x=>x.name==='configure_architecture').map(x=>x.args.layers).sort(),[49,50,51]);
  assert.equal((await rpc('list_projects',{},'hardware')).error.code,-32020);
  assert.equal((await rpc('configure_architecture',{...shape,bias:123})).error.code,-32602);
  const status=await manage('status');
  assert.equal(status.stats.ok,12);
  assert.equal(status.stats.queued,0);
  await manage('scope','p');
  assert.equal((await rpc('configure_architecture',{...shape,projectId:'other'})).result.isError,true);
});