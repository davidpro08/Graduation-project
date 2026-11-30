// 합성 입력만 사용한다. 실행 중인 SemIF 브리지의 단건/배치 HTTP 처리량 대조.
const assert=require('node:assert/strict');
require('reflect-metadata');
const base=process.argv[2]??'http://127.0.0.1:18081';
const ref=(id,text,predicate,object=null)=>({message:{id,text,speaker:'합성',date:'2026-11-30',time:'10:00',participantId:'synthetic',kind:'text'},claim:{evidence:text,subject:'합성',predicate,object,polarity:'positive',qualifiers:[]}});
const examples=[['금요일에 제출한다.','금요일에 제출하지 않는다.','제출하다'],['예산은 10만원이다.','예산은 20만원이다.','예산이다'],['회의는 세 시에 시작한다.','회의는 네 시에 시작한다.','시작하다'],['비가 온다.','자료를 보냈다.','하다']];
const pairs=Array.from({length:8},(_,i)=>{
 const [a,b,p]=examples[i%4],context=i>=4?' 회의 자료와 일정은 오늘 검토했다.'.repeat(i===7?40:8):'';
 return {left:ref(`l${i}`,a+context,p),right:ref(`r${i}`,b,p)};
});
async function post(path,body){
 const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
 assert.equal(response.status,200);return response.json();
}
async function measure(size){
 const start=performance.now(),results=[];
 for(let i=0;i<pairs.length;i+=size){
  const group=pairs.slice(i,i+size);
  if(size===1)results.push(await post('/v1/claim-pair',{version:'claim-pair-v1',...group[0]}));
  else results.push(...(await post('/v1/claim-pairs',{version:'claim-pairs-v1',pairs:group})).results);
 }
 return {size,ms:Math.round(performance.now()-start),results};
}
(async()=>{
 await post('/v1/claim-pair',{version:'claim-pair-v1',...pairs[0]});
 const runs=[];let baseline,maxDifference=0;
 for(let round=0;round<3;round++)for(const size of (round%2?[4,2,1]:[1,2,4])){
  const run=await measure(size);baseline??=run.results;
  assert.equal(run.results.length,baseline.length);
  run.results.forEach((result,i)=>{
   assert.equal(result.verdict,baseline[i].verdict,`batch${size} case${i}`);
   result.probabilities.forEach((p,j)=>{maxDifference=Math.max(maxDifference,Math.abs(p-baseline[i].probabilities[j]));});
  });
  delete run.results;runs.push(run);
 }
 assert.ok(maxDifference<0.02,`probability drift: ${maxDifference}`);
 const {ClaimPipeline}=require('../dist/analyses/claim-pipeline');
 const {JevClaimHttp}=require('../dist/analyses/claim.http');
 const references=pairs.flatMap(pair=>[pair.left,pair.right]),byId=new Map(references.map(ref=>[ref.message.id,ref]));
 process.env.JEV_CLAIMS_URL=base+'/v1/claim-pair';process.env.CLAIM_PAIR_MODE='retrieval';
 const pipeline=new ClaimPipeline({load:async(_u,_c,m)=>({message_id:m.id,claims:[byId.get(m.id).claim]})},{},new JevClaimHttp());
 const result=await pipeline.run({id:'synthetic',token:'synthetic'},'synthetic',references.map(ref=>ref.message),new AbortController().signal,async()=>{});
 const {pipeline:version,possiblePairs,comparedPairs,skippedPairs,coverage,batchSize}=result.metadata;
 console.log(JSON.stringify({scope:'synthetic mixed-length HTTP; no real user data',pairs:pairs.length,runs,maxProbabilityDifference:maxDifference,verdictsMatch:true,syntheticDecisions:baseline.map(result=>({verdict:result.verdict,probabilities:result.probabilities})),pipeline:{version,possiblePairs,comparedPairs,skippedPairs,coverage,batchSize,items:result.items.length}},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
