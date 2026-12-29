import {describe,expect,it} from 'vitest';
import {normalizeConfig,serializeConfig} from './config';
import {canTest,passedTest,testSucceeded,nextRevision} from './modelTesting';

const cfg=normalizeConfig({version:2,projects:[{id:'p1',name:'Model',method:'scratch',status:'ready',out:'model',hasModel:true}]},[]);
const model=cfg.projects[0];
describe('Getting started',()=>{
  it('requires a real response from the current version',()=>{
    expect(passedTest(model)).toBe(false);
    for(const reply of [null,undefined,'  ',new Error()]) expect(testSucceeded(model,model,reply,true)).toBe(false);
    expect(testSucceeded(model,model,'ok',false)).toBe(true);
    expect(testSucceeded(model,{...model,status:'failed'},'ok',true)).toBe(false);
    const tested={...model,testedAt:123};
    expect(passedTest(tested)).toBe(true);
    const next={...tested,...nextRevision(tested)};
    expect(passedTest(next)).toBe(false);
    expect(testSucceeded(model,next,'late',true)).toBe(false);
  });
  it('accepts prepared RAG with actual retrieval enabled',()=>{
    const rag={...model,method:'none',rag:{...model.rag,docs:['a.txt']},hasModel:false,testedAt:123};
    expect(passedTest(rag)).toBe(true);
    expect(testSucceeded(rag,rag,'answer',false)).toBe(false);
    expect(testSucceeded(rag,rag,'answer',true)).toBe(true);
    expect(canTest({...rag,out:null})).toBe(false);
  });
  it('round trips through application persistence',()=>{
    const saved=serializeConfig({...cfg,projects:[{...model,testedAt:123}]});
    expect(passedTest(normalizeConfig(JSON.parse(JSON.stringify(saved)),[]).projects[0])).toBe(true);
  });
});
