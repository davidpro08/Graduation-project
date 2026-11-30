// 정답을 지정한 소규모 합성 회귀 사례. 사용자 대화·DB에는 접근하지 않는다.
require('reflect-metadata');
const {existsSync,writeFileSync}=require('node:fs');
const {resolve}=require('node:path');
const envPath=resolve(__dirname,'../../../.env');if(existsSync(envPath))process.loadEnvFile(envPath);
const {QwenHttp}=require('../dist/analyses/qwen.http');
const {QwenClaimHttp,JevClaimHttp}=require('../dist/analyses/claim.http');
const {ClaimPipeline}=require('../dist/analyses/claim-pipeline');
const cases=[
 {id:'greeting',texts:['안녕하세요!','안녕하세요 ㅋㅋ'],expected:false},
 {id:'unrelated',texts:['지금 밖에 비가 온다.','내가 지금 자료를 보냈다.'],expected:false},
 {id:'same-fact',texts:['이번 회의 예산은 10만원이다.','이번 회의 예산은 10만원이다.'],expected:false},
 {id:'opposite-fact',texts:['나는 오늘 아침 식사를 했다.','나는 오늘 아침 식사를 하지 않았다.'],expected:true},
 {id:'different-amount',texts:['현재 확정된 이번 회의 총예산은 10만원이다.','현재 확정된 이번 회의 총예산은 20만원이다.'],expected:true},
];
const user={id:'synthetic',token:'synthetic'},signal=AbortSignal.timeout(480000);
const raw=new QwenHttp(),extractor=new QwenClaimHttp(),judge=new JevClaimHttp();
(async()=>{
 const results=[];
 for(const entry of cases){
  const messages=entry.texts.map((text,i)=>({id:`${entry.id}-${i}`,text,speaker:'합성화자',participantId:'synthetic-person',date:'2026-11-30',time:'10:00',sequence:i,kind:'text'}));
  const saved=new Map(),pipeline=new ClaimPipeline({load:async(_u,_c,m)=>saved.get(m.id)??null,save:async(_u,_c,m,value)=>saved.set(m.id,value)},extractor,judge);
  const start=performance.now(),direct=await raw.analyze('contradiction',messages,signal),directMs=Math.round(performance.now()-start);
  const next=performance.now(),claims=await pipeline.run(user,'synthetic',messages,signal,async()=>{});
  const result={id:entry.id,expected:entry.expected,directQwen:direct.items.length>0,claimsSemif:claims.items.length>0,directMs,claimsMs:Math.round(performance.now()-next),claimCount:claims.metadata.claimCount,filteredMessages:claims.metadata.filteredMessages,comparedPairs:claims.metadata.comparedPairs};
  results.push(result);console.log(JSON.stringify(result));
 }
 const summary={scope:'5 synthetic controls; different model and input pathways, not an extraction-only ablation',results,
  directCorrect:results.filter(r=>r.directQwen===r.expected).length,claimsCorrect:results.filter(r=>r.claimsSemif===r.expected).length};
 if(process.argv[2])writeFileSync(resolve(process.argv[2]),JSON.stringify(summary,null,2)+'\n');
 console.log(JSON.stringify({directCorrect:summary.directCorrect,claimsCorrect:summary.claimsCorrect,total:results.length}));
})().catch(error=>{console.error(error.code??error.message);process.exitCode=1;});
