'use strict';
const fs=require('node:fs');

function stopTraining(child,timeout=90000) {
  if (child.exitCode!==null || child.signalCode) return Promise.resolve();
  if (child.stopping) return child.stopping;
  child.stopping=new Promise((resolve,reject)=>{
    function done(error) {
      clearTimeout(timer);
      child.off('close',closed);
      if(error)reject(error);
      else resolve();
    }
    const closed=()=>done();
    const timer=setTimeout(()=>done(Error('التدريب ما زال ينهي الخطوة ويحفظ البيانات. انتظر ثم أعد المحاولة.')),timeout);
    child.once('close',closed);
    try {
      fs.writeFileSync(child.stopPath,'1');
      fs.rmSync(child.pausePath,{force:true});
    } catch(error){done(error)}
  }).finally(()=>{child.stopping=null});
  return child.stopping;
}

function singleFlight(fn,ttl=0) {
  let current,until=0;
  return (...args)=>{
    if(current && Date.now()<until)return current;
    until=Infinity;
    current=Promise.resolve().then(()=>fn(...args)).then(value=>{
      until=Date.now()+ttl;
      return value;
    },error=>{current=null;throw error});
    return current;
  };
}

function secureIpc(ipc,windowOf){
  const trusted=e=>{
    const wc=windowOf()?.webContents;
    return !!wc && !wc.isDestroyed() && e.sender===wc && e.senderFrame===wc.mainFrame;
  };
  return {
    handle:(name,fn)=>ipc.handle(name,(event,...args)=>{
      if(!trusted(event))throw Error('Invalid application window');
      return fn(event,...args);
    }),
    on:(name,fn)=>ipc.on(name,(event,...args)=>{
      if(trusted(event))return fn(event,...args);
    })
  };
}
module.exports={stopTraining,singleFlight,secureIpc};
