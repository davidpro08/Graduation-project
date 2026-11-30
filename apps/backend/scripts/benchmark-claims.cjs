// 합성 입력으로 DB 확인 왕복 비용만 분리한다. 실제 모델/DB 성능 측정이 아니다.
require('reflect-metadata');
process.env.CLAIM_PAIR_MODE='exhaustive';
const {execFileSync}=require('node:child_process');
const Module=require('node:module');
const path=require('node:path');
const ts=require('typescript');
const {ClaimPipeline}=require('../dist/analyses/claim-pipeline');
const source=execFileSync('git',['show','9194db3:apps/backend/src/analyses/claim-pipeline.ts'],{encoding:'utf8'});
const baseline=new Module(path.resolve(__dirname,'../dist/analyses/baseline.cjs'),module);
baseline.filename=baseline.id;baseline.paths=module.paths;
baseline._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2023,experimentalDecorators:true,emitDecoratorMetadata:true}}).outputText,baseline.filename);
const messages=Array.from({length:60},(_,i)=>({id:`synthetic-${i}`,text:'합성 주장',speaker:'합성',participantId:'p',date:'2026-11-01',time:'10:00',kind:'text'}));
const store={load:async(_u,_c,m)=>({message_id:m.id,claims:[{evidence:m.text,subject:null,predicate:'주장',object:null,polarity:'positive',qualifiers:[]}]})};
const judge={judge:async()=>({verdict:'compatible',model:'synthetic',probabilities:[0,1,0]})};
async function measure(Pipeline){
 let checks=0;const start=performance.now();
 const result=await new Pipeline(store,{},judge).run({id:'synthetic',token:'synthetic'},'synthetic',messages,new AbortController().signal,async()=>{checks++;await new Promise(resolve=>setTimeout(resolve,2));});
 return {elapsedMs:Math.round(performance.now()-start),dbChecks:checks,comparedPairs:result.metadata.comparedPairs,decisions:result.metadata.decisions};
}
(async()=>{
 const before=await measure(baseline.exports.ClaimPipeline),after=await measure(ClaimPipeline);
 require('node:assert/strict').deepEqual(after.decisions,before.decisions);
 delete before.decisions;delete after.decisions;
 console.log(JSON.stringify({scope:'synthetic DB wait only; no real model or DB',messages:60,delayMs:2,before,after},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
