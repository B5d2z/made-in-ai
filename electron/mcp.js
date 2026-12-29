'use strict';
const http = require('node:http');
const {randomBytes, randomUUID, timingSafeEqual} = require('node:crypto');

const id = {type:'string', minLength:1, maxLength:160};
const project = {projectId:id};
const actions = ['pause','resume','checkpoint','stop'];
function tool(name, description, properties={}, required=[], readOnly=true) {
  return {name, description, inputSchema:{type:'object', properties, required, additionalProperties:false},
    annotations:{readOnlyHint:readOnly, openWorldHint:false}};
}
const {fields}=require('../backend/architecture.json');
const trainingInput = {
    ...project, datasetIds:{type:'array',items:id,minItems:1,maxItems:32,uniqueItems:true},
    epochs:fields.epochs,batch:fields.batch
  };
const integer=(minimum,maximum)=>({type:'integer',minimum,maximum});
const catalog = [
  tool('add_examples','Save questions and answers directly as a training dataset. Pass parallel arrays in UTF-8. No JSONL template needed. Use Unicode escapes if the client corrupts Arabic.',{...project,name:id,questions:{type:'array',items:{...id,maxLength:2000},minItems:1,maxItems:100},answers:{type:'array',items:{...id,maxLength:6000},minItems:1,maxItems:100}},['projectId','name','questions','answers'],false),
  tool('inspect_model','Inspect architecture, recorded metrics and warning signals. No raw training samples.',project,['projectId']),
  tool('recovery_plan','Diagnose the latest failed training run and propose a safe next step.',project,['projectId']),
  tool('configure_architecture','Edit an untrained scratch draft only. Set headDim explicitly if hidden is not divisible by heads.',{...project,...fields},['projectId','layers','heads','hidden','ctx'],false),
  tool('set_learning_rate','Request a new base learning rate at the next scratch optimizer step. Scheduler still applies.',{...project,rate:{type:'number',minimum:1e-7,maximum:0.01}},['projectId','rate'],false),
  tool('prepare_dataset','Propose AI generation by topic or a Hugging Face repo ID. User reviews and starts the import in MCP Center.',{...project,topic:{...id,maxLength:500},repo:id,count:integer(1,2000)},[],false),
  tool('plan_training','Preview the exact inputs for start_training. Check metadata and blockers without changing the project. Does not check file contents or GPU availability.',trainingInput,['projectId']),
  tool('dataset_report','Review library validation, duplicates and size without exposing records or paths.',{datasetId:id},['datasetId']),
  tool('training_history','Read up to 100 recent metric samples, oldest first.',{...project,limit:{type:'integer',minimum:1,maximum:100}},['projectId']),
  tool('compare_projects','Compare recorded metrics for 2 to 8 projects. Verify evaluation sets match before ranking.',{projectIds:{type:'array',items:id,minItems:2,maxItems:8,uniqueItems:true}},['projectIds']),
  tool('list_projects','List projects, model IDs and training states.'),
  tool('list_datasets','List library metadata. Only train datasets can be used for training.'),
  tool('hardware','Get device and memory information.'),
  tool('training_status','Get live progress and losses for one project.',project,['projectId']),
  tool('create_project','Create a scratch text model draft with default architecture.',{name:{...id,maxLength:64}},['name'],false),
  tool('start_training','Start or continue a saved project. Omit datasetIds to reuse previous inputs. Supplied IDs replace previous inputs. Existing models always resume.',trainingInput,['projectId'],false),
  tool('control_training','Control an active run. Resume unpauses a paused run.',{...project,action:{type:'string',enum:actions}},['projectId','action'],false),
  tool('ask_model','Ask a trained local text model one question.',{...project,text:{...id,maxLength:4096}},['projectId','text'],false),
  tool('unload_model','Unload the current chat model.',{},[],false)
];
function valid(s,v) {
  if(s.type==='string') return typeof v==='string' && !!v.trim() && !/[\x00-\x08\x0b-\x1f\u202a-\u202e\u2066-\u2069]/.test(v) && (s.enum?s.enum.includes(v):v.length<=s.maxLength);
  if(s.type==='boolean')return typeof v==='boolean';
  if(s.type==='number') return Number.isFinite(v)&&v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity)&&v>(s.exclusiveMinimum??-Infinity)&&v<(s.exclusiveMaximum??Infinity);
  if(s.type==='integer') return Number.isInteger(v)&&v>=s.minimum&&v<=s.maximum;
  if(s.type==='array') return Array.isArray(v)&&v.length>=s.minItems&&v.length<=s.maxItems&&(!s.uniqueItems||new Set(v).size===v.length)&&v.every(x=>valid(s.items,x));
  return v && typeof v==='object'&&!Array.isArray(v)&&s.required.every(k=>Object.hasOwn(v,k))&&
    Object.keys(v).every(k=>Object.hasOwn(s.properties,k)&&valid(s.properties[k],v[k]));
}

module.exports = function register({ipcMain,windowOf}) {
  let server, secret, control=false, pending, starting=false;
  const host='127.0.0.1:38471';
  const trusted=e=>e.sender===windowOf()?.webContents && e.senderFrame===e.sender.mainFrame;
  const queue=[], reads=new Map();
  let scope=null;
  const modern='2026-07-28';
  const versions=[modern,'2025-11-25','2025-06-18','2025-03-26'];
  const empty=()=>({ok:0,failed:0,last:0,lastError:'',clientSeen:0});
  let stats=empty();
  const probe=randomUUID();
  const status=()=>({stats:{...stats,queued:queue.length,active:reads.size+Number(!!pending)},scope,running:!!secret && !!server?.listening,control,url:'http://'+host+'/mcp'});
  function stop(){
    scope=null;
    secret=null;
    control=false;
    for(const job of queue.splice(0))job.finish({error:'Server stopped'});
    for(const job of reads.values())job.finish({error:'Server stopped'});
    pending?.finish({error:'Server stopped'});
    server?.close();
    server?.closeAllConnections();
    server=null;
  }
  ipcMain.handle('mcp:approve',async(e,key,message)=>{
    if(!trusted(e)||!control||pending?.key!==key||pending.decide)return false;
    if(scope&&pending.scope===scope&&pending.projectId===scope)return true;
    const job=pending, win=windowOf();
    const allowed=await new Promise(resolve=>{
      job.decide=choice=>{
        job.decide=null;
        resolve(choice===true);
        if(!win.isDestroyed()){
          win.flashFrame(false);
          if(!win.webContents.isDestroyed()) win.webContents.send('mcp:prompt',null);
        }
      };
      if(!win.isFocused())win.flashFrame(true);
      win.webContents.send('mcp:prompt',{key,name:job.name,projectId:job.projectId,message,expires:job.expires});
    });
    return allowed&&control&&pending===job&&Date.now()<job.expires;
  });
  ipcMain.on('mcp:decision',(e,key,allowed)=>{
    if(trusted(e)&&pending?.key===key)pending.decide?.(allowed);
  });
  ipcMain.on('mcp:result',(e,{key,result})=>{
    if(!trusted(e))return;
    const job=reads.get(key)??(pending?.key===key?pending:null);
    job?.finish(result);
  });
  function dispatch(){
    if(!secret)return;
    for(let i=0;i<queue.length;){
      const job=queue[i];
      if(job.read?reads.size>=4:pending){i++;continue}
      queue.splice(i,1);
      if(job.read)reads.set(job.key,job);
      else pending=job;
      const win=windowOf();
      if(!win||win.isDestroyed()){job.finish({error:'Window unavailable'});continue}
      const {key,name,args,scope}=job;
      try {win.webContents.send('mcp:call',{key,name,args,scope})}
      catch {job.finish({error:'Window unavailable'})}
    }
  }
  function run(name,args,read,res){
    if(queue.length>=128)return {error:'Request queue full'};
    return new Promise(resolve=>{
      const key=randomUUID();
      const abort=()=>job.finish({error:'Client disconnected'});
      const timer=setTimeout(()=>job.finish({error:'Request expired. Check project before retrying.'}),120000);
      const job={key,name,args,read,scope,projectId:args.projectId,expires:Date.now()+120000,finish(result){
        if(this.finished)return;
        this.finished=true;
        clearTimeout(timer);
        res.off('close',abort);
        const idx=queue.indexOf(this);
        if(idx>=0)queue.splice(idx,1);
        if(pending===this)pending=null;
        reads.delete(key);
        this.decide?.(false);
        resolve(result);
        queueMicrotask(dispatch);
      }};
      res.once('close',abort);
      queue.push(job);
      dispatch();
    });
  }
  async function rpc(msg,send,headers,res){
    const {id,method,params={}}=msg||{};
    const version=headers['mcp-protocol-version'];
    const meta=params?._meta;
    const declared=meta?.['io.modelcontextprotocol/protocolVersion'];
    const current=declared!==undefined||headers['mcp-method']!==undefined&&!version||version===modern||method==='server/discover';
    const invalid=(code,message,data)=>send(400,{jsonrpc:'2.0',id:id??null,error:{code,message,data}});
    if(version&&!versions.includes(version))return invalid(-32022,'Unsupported protocol version',{supported:versions,requested:version});
    if(current){
      let name=headers['mcp-name'];
      if(name?.startsWith('=?base64?')&&name.endsWith('?='))name=Buffer.from(name.slice(9,-2),'base64').toString('utf8');
      if(!version||version!==declared||headers['mcp-method']!==method||
        (method==='tools/call'&&(!name||name!==params?.name)))return invalid(-32020,'Header mismatch');
      const client=meta?.['io.modelcontextprotocol/clientInfo'];
      const caps=meta?.['io.modelcontextprotocol/clientCapabilities'];
      if(version!==modern||!client?.name||typeof client.name!=='string'||typeof client.version!=='string'||!caps||typeof caps!=='object'||Array.isArray(caps))
        return invalid(-32602,'Invalid request metadata');
    }
    const result=value=>send(200,{jsonrpc:'2.0',id,result:current?
      {resultType:'complete',...(['tools/list','server/discover'].includes(method)?{ttlMs:0,cacheScope:'private'}:{}),...value}:value});
    const fail=(code,message)=>send(200,{jsonrpc:'2.0',id:id??null,error:{code,message}});
    if(msg?.jsonrpc!=='2.0'||typeof method!=='string') return fail(-32600,'Invalid request');
    if(id===undefined) return send(202);
    if(method==='server/discover')return result({supportedVersions:versions,capabilities:{tools:{}},serverInfo:{name:'made-in-ai',version:'1.0.0'}});
    if(method==='initialize'&&!current){
      const supported=['2025-11-25','2025-06-18','2025-03-26'];
      return result({protocolVersion:supported.includes(params?.protocolVersion)?params.protocolVersion:supported[0],
        capabilities:{tools:{}},serverInfo:{name:'made-in-ai',version:'1.0.0'}});
    }
    if(method==='ping') return result({});
    const tools=catalog.filter(t=>(control||t.annotations.readOnlyHint)&&(!scope||Object.hasOwn(t.inputSchema.properties,'projectId')||['hardware','list_projects','list_datasets','dataset_report'].includes(t.name)));
    if(method==='tools/list') return result({tools});
    if(method!=='tools/call') return fail(-32601,'Unknown method');
    const t=tools.find(t=>t.name===params?.name);
    const args=params?.arguments??{};
    if(!t||!valid(t.inputSchema,args)) return fail(-32602,'Tool unavailable or invalid arguments');
    if(scope && !['hardware','list_projects','list_datasets','dataset_report'].includes(t.name) && args.projectId!==scope)
      return result({isError:true,content:[{type:'text',text:'Access limited to the selected project.'}]});
    if([args.name,args.topic,...(args.questions||[]),...(args.answers||[])].some(x=>x&&/[?؟]{3,}|\uFFFD/.test(x)))
      return result({isError:true,content:[{type:'text',text:'Text appears corrupted. Resend valid UTF-8 or JSON Unicode escapes.'}]});
    const reply=await run(t.name,args,t.annotations.readOnlyHint,res);
    return result({isError:!!reply.error,content:[{type:'text',text:JSON.stringify(reply)}]});
  }
  async function handle(req,res,listener){
    const local=req.headers['x-mia-probe']===probe;
    const session=stats;
    if(!local)session.last=Date.now();
    const send=(code,data)=>{
      if(!local){
        if(code>=400||data?.error||data?.result?.isError){
          session.failed++;
          session.lastError=data?.error?'RPC '+data.error.code:code>=400?'HTTP '+code:'Tool error';
        }else{
          session.ok++;
          if(data?.result)session.clientSeen=Date.now();
        }
      }
      if(res.destroyed||res.headersSent)return;
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(data===undefined?undefined:JSON.stringify(data));
    };
    const auth=Buffer.from(req.headers.authorization||'');
    if(listener!==server||!secret||req.headers.host!==host||req.headers.origin!==undefined||req.url!=='/mcp')return send(403);
    if(auth.length!==secret.length||!timingSafeEqual(auth,secret)) return send(401);
    if(req.method!=='POST')return send(405);
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return send(415);
    try{
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>65536)return send(413);chunks.push(chunk)}
      if(listener!==server||!secret)return send(403);
      await rpc(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),send,req.headers,res);
    }catch{send(400,{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid request'}})}
  }
  ipcMain.handle('mcp:manage',async(e,action,allow)=>{
    if(!trusted(e))throw Error('Window unavailable');
    if(action==='test'){
      if(!secret||!server?.listening)throw Error('Server offline');
      const response=await fetch(status().url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
        headers:{Authorization:secret.toString(),'Content-Type':'application/json',Accept:'application/json, text/event-stream',
          'MCP-Protocol-Version':modern,'Mcp-Method':'server/discover','X-MIA-Probe':probe},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'server/discover',params:{_meta:{
          'io.modelcontextprotocol/protocolVersion':modern,'io.modelcontextprotocol/clientInfo':{name:'mia-probe',version:'1'},
          'io.modelcontextprotocol/clientCapabilities':{}
        }}})});
      const body=await response.json();
      if(!response.ok||!body.result?.supportedVersions?.includes(modern))throw Error('Discovery failed');
      return status();
    }
    if(action==='scope'){
      if(scope||!control||!secret||pending||reads.size||queue.length||typeof allow!=='string'||!allow)throw Error('Enable control mode and wait for pending work.');
      scope=allow;
    }
    if(action==='stop')stop();
    if(action==='copy'&&secret&&server?.listening){
      const headers={Authorization:secret.toString()};
      require('electron').clipboard.writeText(JSON.stringify({mcpServers:{'made-in-ai':{type:'http',url:status().url,headers}}},null,2));
    }
    if(action==='start'&&!server&&!starting){
      starting=true;
      const current=http.createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>handle(req,res,current));
      server=current;
      current.maxConnections=160;
      try{
        await new Promise((resolve,reject)=>{
          current.once('error',reject);
          current.listen(38471,'127.0.0.1',resolve);
        });
        if(server!==current){current.close();return status()}
        stats=empty();
        secret=Buffer.from('Bearer '+randomBytes(32).toString('hex'));
        control=allow===true;
      }catch(err){stop();throw err}
      finally{starting=false}
    }
    return status();
  });
  return stop;
};
