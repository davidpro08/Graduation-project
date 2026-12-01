require('reflect-metadata');
// 기존 전체비교 회귀검증은 명시적인 exhaustive 모드로 유지한다.
process.env.CLAIM_PAIR_MODE='exhaustive';
process.env.CONTRADICTION_PIPELINE='claims';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateClaims,sourceHash}=require('../dist/analyses/claims');
const {ClaimPipeline}=require('../dist/analyses/claim-pipeline');
const {AnalysesService}=require('../dist/analyses/analyses.service');
const {JevClaimHttp,QwenClaimHttp}=require('../dist/analyses/claim.http');
const {isSocialOnly}=require('../dist/analyses/claim-content');
const a={id:'a',text:'금요일에 제출한다.',speaker:'민수',participantId:'p',date:'2026-11-01',time:'10:00',kind:'text'};
const b={...a,id:'b',text:'금요일에 제출하지 않는다.'};
const claim=m=>({evidence:m.text,subject:'민수',predicate:'제출하다',object:null,polarity:m.id==='a'?'positive':'negative',qualifiers:['금요일']});
const value=m=>({message_id:m.id,claims:[claim(m)]});
const user={id:'owner',token:'synthetic'},signal=new AbortController().signal;
function fixture(){
 const saved=new Map(),events=[];
 const store={load:async(_u,_c,m)=>{events.push('load:'+m.id);return saved.get(m.id)??null;},save:async(_u,_c,m,v)=>{events.push('save:'+m.id);saved.set(m.id,v);}};
 const extractor={extract:async m=>{events.push('extract:'+m.id);return value(m);}};
 const judge={judge:async(l,r)=>{events.push('judge');assert.equal(saved.size,2);assert.deepEqual(l.claim,claim(a));assert.equal(r.message.text,b.text);return {verdict:'contradiction',probabilities:[0.8,0.1,0.1],model:'fake'};}};
 return {saved,events,store,extractor,judge,pipeline:new ClaimPipeline(store,extractor,judge)};
}
test('strict claim contract, optional original_text, multiple/empty claims, exact evidence',()=>{
 assert.equal(validateClaims(value(a),a).original_text,a.text);
 assert.deepEqual(validateClaims({message_id:a.id,claims:[]},a).claims,[]);
 const valid=value(a);valid.claims.push({...claim(a),subject:null,polarity:'uncertain',qualifiers:['부정 범위 불명확']});assert.equal(validateClaims(valid,a).claims.length,2);
 for(const bad of [{...value(a),extra:1},{...value(a),message_id:'b'},{...value(a),original_text:'위조'},
  ...[{evidence:'위조'},{predicate:''},{subject:undefined},{object:3},{polarity:'maybe'},{qualifiers:['']},{extra:true}].map(change=>({message_id:'a',claims:[{...claim(a),...change}]}))])assert.throws(()=>validateClaims(bad,a),/AI_INVALID_CLAIMS/);
 assert.notEqual(sourceHash(a),sourceHash({...a,text:'수정'}));assert.notEqual(sourceHash(a),sourceHash({...a,speaker:'영희'}));
});

test('social-only full utterances are excluded while mixed factual messages remain intact',()=>{
 for(const text of ['ㅋㅋㅋㅋ','ㅎㅎㅎ','ㅠㅠ','😂👍','...','안녕하세요!','하이 ㅋㅋ','안녕~ 반가워요','안녕하세용','좋은 아침입니다','넵!','ㅇㅋㅇㅋ','고마워요ㅎㅎ','수고하셨습니다','잘 자요','thanks!','ㅎㅇㅋㅋ','ㅎㅇ 안녕','ㅂㅂ','ㄱㅅ','오랜만이야','헐ㅋㅋ'])assert.equal(isSocialOnly(text),true,text);
 for(const text of ['ㅋㅋ 내일은 참석하지 않아','안녕! 예산은 10만원이야','감사하지만 금요일에는 못 가요','민수가 어제 인사하지 않았다','회의는 오후 3시','10만원','아니요 저는 안 갑니다','네 내일 제출할게요','반갑지만 나는 민수가 아닙니다'])assert.equal(isSocialOnly(text),false,text);
});

test('social-only messages bypass even poisoned cache and classifier; all-social input produces no pairs',async()=>{
 let calls=0;const forbidden=async()=>{calls++;throw Error('social input reached external service');};
 const pipeline=new ClaimPipeline({load:forbidden,save:forbidden},{extract:forbidden},{judge:forbidden});
 const messages=['ㅋㅋㅋ','안녕하세요','하이~','넵'].map((text,i)=>({...a,id:`s${i}`,text})),progress=[];
 const result=await pipeline.run(user,'c',messages,signal,async()=>{},p=>progress.push(p));
 assert.equal(calls,0);assert.equal(result.metadata.filteredMessages,4);assert.equal(result.metadata.claimCount,0);assert.equal(result.metadata.comparedPairs,0);assert.equal(result.items.length,0);
 assert.ok(progress.some(p=>p.stage==='extracting'&&p.completed===4&&p.total===4));
});

test('mixed messages keep factual evidence but social-only claims from cache are removed on reread',async()=>{
 const message={...a,text:'안녕하세요! 금요일에 제출합니다.'};
 const greeting={...claim(message),evidence:'안녕하세요',predicate:'인사하다'},fact={...claim(message),evidence:'금요일에 제출합니다.'};
 const store={load:async()=>({message_id:message.id,claims:[greeting,fact]})};
 const pipeline=new ClaimPipeline(store,{extract:async()=>{throw Error('cache should be retained');}},{});
 const result=await pipeline.prepare(user,'c',[message],signal,async()=>{});
 assert.equal(result.cached,1);assert.equal(result.filteredClaims,1);assert.deepEqual(result.references.map(ref=>ref.claim),[fact]);
 assert.equal(result.references[0].message.text,message.text);
});
test('persist and re-read before JEV; cached rerun skips extraction',async()=>{
 const f=fixture();let result=await f.pipeline.run(user,'c',[a,b],signal,async()=>{});
 assert.deepEqual(f.events,['load:a','extract:a','save:a','load:a','load:b','extract:b','save:b','load:b','judge']);
 assert.equal(result.items.length,1);assert.deepEqual(result.items[0].evidenceMessageIds,['a','b']);
 f.events.length=0;result=await f.pipeline.run(user,'c',[a,b],signal,async()=>{});assert.equal(result.metadata.cachedMessages,2);assert.deepEqual(f.events,['load:a','load:b','judge']);
});
test('storage loss or invalid extraction never reaches classifier',async()=>{
 for(const mode of ['save','read','invalid']){
  const f=fixture();if(mode==='save')f.store.save=async()=>{throw Error('db down');};
  if(mode==='read')f.store.save=async()=>{};
  if(mode==='invalid')f.extractor.extract=async()=>({...value(a),message_id:'foreign'});
  await assert.rejects(f.pipeline.run(user,'c',[a,b],signal,async()=>{}));assert.ok(!f.events.includes('judge'));
 }
});
test('empty claims are cached; unknown is not a contradiction; pair cap fails explicitly',async()=>{
 const f=fixture();f.extractor.extract=async m=>({message_id:m.id,claims:[]});
 assert.equal((await f.pipeline.run(user,'c',[a,b],signal,async()=>{})).metadata.comparedPairs,0);assert.equal(f.saved.size,2);
 const g=fixture();g.judge.judge=async()=>({verdict:'unknown',model:'fake',probabilities:[0,0,1]});
 const r=await g.pipeline.run(user,'c',[a,b],signal,async()=>{});assert.equal(r.items.length,0);assert.equal(r.metadata.unknownPairs,1);
 const old=process.env.CLAIM_MAX_PAIRS;process.env.CLAIM_MAX_PAIRS='1';try{await assert.rejects(g.pipeline.run(user,'c',[a,b,{...a,id:'c'}],signal,async()=>{}),/CLAIM_PAIR_LIMIT/);}finally{if(old===undefined)delete process.env.CLAIM_MAX_PAIRS;else process.env.CLAIM_MAX_PAIRS=old;}
});
test('service routes contradiction exclusively to persisted-claims pipeline',async()=>{
 let status='pending',pipelineCalls=0;
 const repo={state:async(_u,_id,s)=>{status=s;},find:async()=>({}),complete:async()=>{status='completed';}};
 const service=new AnalysesService(repo,{count:async()=>{throw Error('raw path forbidden');}}, {find:async()=>({endDate:'2026-11-01'}),messages:async()=>({items:[a,b],total:2,pageSize:200})}, {run:async()=>{pipelineCalls++;return {items:[],metadata:{pipeline:'claims-v1'}};}});
 await service.run(user,'job','c','contradiction',new AbortController());assert.equal(status,'completed');assert.equal(pipelineCalls,1);
});
test('HTTP adapters check tokenizer budget, evidence and JEV probability consistency',async()=>{
 const previous=global.fetch,old=process.env.JEV_CLAIMS_URL;process.env.JEV_CLAIMS_URL='http://synthetic/v1/claim-pair';
 try{
  const sent=[];global.fetch=async(url,init)=>{sent.push(JSON.parse(init.body));return new Response(JSON.stringify(url.endsWith('/tokenize')?{count:100,max_model_len:8192}:{choices:[{finish_reason:'stop',message:{content:JSON.stringify(value(a))}}]}));};
  assert.equal((await new QwenClaimHttp().extract(a,signal)).claims.length,1);assert.equal(sent.length,2);
  global.fetch=async()=>new Response(JSON.stringify({count:8000,max_model_len:8192}));await assert.rejects(new QwenClaimHttp().extract(a,signal),/AI_CONTEXT_ERROR/);
  global.fetch=async()=>new Response(JSON.stringify({version:'claim-pair-v1',verdict:'contradiction',probabilities:[0.1,0.8,0.1],model:'fake'}));await assert.rejects(new JevClaimHttp().judge({message:a,claim:claim(a)},{message:b,claim:claim(b)},signal),/JEV_INVALID_RESPONSE/);
 }finally{global.fetch=previous;if(old===undefined)delete process.env.JEV_CLAIMS_URL;else process.env.JEV_CLAIMS_URL=old;}
});

function manyClaims(count){
 const messages=Array.from({length:count},(_,i)=>({...a,id:`m${i}`}));
 const store={load:async(_u,_c,m)=>value(m)};
 return {messages,store};
}

test('157 claims retain all 12,246 pairs while DB checks follow elapsed time',async t=>{
 const old=process.env.CLAIM_MAX_PAIRS;process.env.CLAIM_MAX_PAIRS='20000';
 let clock=0,checks=0,judged=0;const progress=[];
 t.mock.method(performance,'now',()=>clock);
 const {messages,store}=manyClaims(157);
 const judge={judge:async()=>{judged++;clock+=80;return {verdict:'compatible',probabilities:[0,1,0],model:'fake'};}};
 try{
  const result=await new ClaimPipeline(store,{},judge).run(user,'c',messages,signal,async()=>{checks++;},p=>progress.push(p));
  assert.equal(judged,12246);assert.equal(result.metadata.comparedPairs,12246);
  assert.equal(result.metadata.decisions.length,12246);
  assert.ok(checks<200,`DB checks: ${checks}`);
  assert.deepEqual(progress[0],{stage:'extracting',completed:0,total:157});
  assert.deepEqual(progress.at(-1),{stage:'comparing',completed:12246,total:12246});
  assert.deepEqual(result.metadata.decisions[0],{leftMessageId:'m0',rightMessageId:'m1',leftClaim:0,rightClaim:1,verdict:'compatible',probabilities:[0,1,0]});
 }finally{if(old===undefined)delete process.env.CLAIM_MAX_PAIRS;else process.env.CLAIM_MAX_PAIRS=old;}
});

test('DB probe failure stops classification at the next interval',async t=>{
 let clock=0,checks=0,judged=0;
 t.mock.method(performance,'now',()=>clock);
 const {messages,store}=manyClaims(5);
 const pipeline=new ClaimPipeline(store,{}, {judge:async()=>{judged++;clock+=5000;return {verdict:'compatible',probabilities:[0,1,0],model:'fake'};}});
 await assert.rejects(pipeline.run(user,'c',messages,signal,async()=>{if(++checks===2)throw Error('deleted');}),/deleted/);
 assert.equal(judged,1);
});

test('abort during an interval stops before the next pair; final probe is mandatory',async t=>{
 t.mock.method(performance,'now',()=>0);
 const {messages,store}=manyClaims(5);const controller=new AbortController();let judged=0;
 const judge={judge:async()=>{judged++;controller.abort();return {verdict:'compatible',probabilities:[0,1,0],model:'fake'};}};
 await assert.rejects(new ClaimPipeline(store,{},judge).run(user,'c',messages,controller.signal,async()=>{}),{name:'AbortError'});
 assert.equal(judged,1);
 let checks=0;
 await assert.rejects(new ClaimPipeline(store,{}, {judge:async()=>({verdict:'compatible',probabilities:[0,1,0],model:'fake'})}).run(user,'c',messages,signal,async()=>{if(++checks===2)throw Error('final check');}),/final check/);
});

test('same-message claims are excluded and result overflow preserves decisions with explicit warning',async()=>{
 const {messages,store}=manyClaims(60);let judged=0;
 const pipeline=new ClaimPipeline(store,{}, {judge:async()=>{judged++;return {verdict:'contradiction',probabilities:[1,0,0],model:'fake'};}});
 const overflow=await pipeline.run(user,'c',messages,signal,async()=>{});
 assert.equal(judged,1770);assert.equal(overflow.items.length,1000);assert.equal(overflow.metadata.truncatedItems,770);
 assert.equal(overflow.metadata.coverage,'partial');assert.equal(overflow.metadata.decisions.length,1770);
 assert.ok(overflow.metadata.warnings.some(warning=>warning.includes('90%')));
 const f=fixture();f.extractor.extract=async m=>({...value(m),claims:[claim(m),claim(m)]});
 f.judge.judge=async()=>({verdict:'compatible',probabilities:[0,1,0],model:'fake'});
 const result=await f.pipeline.run(user,'c',[a,b],signal,async()=>{});
 assert.equal(result.metadata.comparedPairs,4);
 assert.deepEqual(result.metadata.decisions.map(d=>[d.leftClaim,d.rightClaim]),[[0,2],[0,3],[1,2],[1,3]]);
});

test('retrieval reduces generic-topic pairs to a bounded shortlist and reports exclusions',async()=>{
 const {claimCandidates}=require('../dist/analyses/claim-candidates');
 const old=process.env.CLAIM_PAIR_MODE;process.env.CLAIM_PAIR_MODE='retrieval';
 try{
  const refs=Array.from({length:157},(_,i)=>({message:{...a,id:`m${i}`},claim:claim(a)}));
  const selected=claimCandidates(refs);
  assert.equal(selected.possible,12246);assert.ok(selected.pairs.length<=157*12);
  assert.ok(selected.pairs.length<selected.possible/4);
  const f=fixture();const {messages,store}=manyClaims(60);
  f.judge.judge=async()=>({verdict:'compatible',probabilities:[0,1,0],model:'fake'});
  const result=await new ClaimPipeline(store,{},f.judge).run(user,'c',messages,signal,async()=>{});
  assert.equal(result.metadata.coverage,'filtered');assert.ok(result.metadata.skippedPairs>0);
 }finally{process.env.CLAIM_PAIR_MODE=old;}
});

test('retrieval retains explicit negation and same-polarity conflicting quantities, not just opposite polarities',()=>{
 const {claimCandidates}=require('../dist/analyses/claim-candidates');
 const old=process.env.CLAIM_PAIR_MODE;process.env.CLAIM_PAIR_MODE='retrieval';
 try{
  const texts=[['금요일에 제출한다','제출하다','positive'],['금요일에 제출하지 않는다','제출하다','negative'],['예산은 10만원이다','예산이다','positive'],['예산은 20만원이다','예산이다','positive'],['비가 온다','내리다','positive']];
  const refs=texts.map(([text,predicate,polarity],i)=>({message:{...a,id:`m${i}`,text},claim:{evidence:text,subject:null,object:null,predicate,polarity,qualifiers:[]}}));
  const selected=claimCandidates(refs);assert.ok(selected.pairs.some(p=>p.left===0&&p.right===1));assert.ok(selected.pairs.some(p=>p.left===2&&p.right===3));
  assert.ok(!selected.pairs.some(p=>p.left===0&&p.right===4));
 }finally{process.env.CLAIM_PAIR_MODE=old;}
});

test('batch path preserves pair order and groups multiple contradictory claims from one message pair',async()=>{
 const f=fixture();f.extractor.extract=async m=>({...value(m),claims:[claim(m),claim(m)]});
 let batches=0;f.judge.judge=async()=>{throw Error('single forbidden');};
 f.judge.judgeBatch=async pairs=>{batches++;assert.equal(pairs.length,4);return pairs.map(()=>({verdict:'contradiction',probabilities:[0.8,0.1,0.1],model:'fake'}));};
 const result=await f.pipeline.run(user,'c',[a,b],signal,async()=>{});
 assert.equal(batches,1);assert.equal(result.items.length,1);assert.equal(result.metadata.contradictionPairs,4);assert.equal(result.metadata.decisions.length,4);
});

test('batch HTTP requires a matching result for every input and validates each probability vector',async()=>{
 const previous=global.fetch,old=process.env.JEV_CLAIMS_URL;process.env.JEV_CLAIMS_URL='http://synthetic/v1/claim-pair';
 const pairs=Array.from({length:2},()=>({left:{message:a,claim:claim(a)},right:{message:b,claim:claim(b)}}));
 const result={version:'claim-pair-v1',verdict:'compatible',probabilities:[0.1,0.8,0.1],model:'fake'};
 try{
  global.fetch=async(url,init)=>{assert.ok(url.endsWith('/claim-pairs'));assert.equal(JSON.parse(init.body).pairs.length,2);return new Response(JSON.stringify({version:'claim-pairs-v1',results:[result,result]}));};
  assert.equal((await new JevClaimHttp().judgeBatch(pairs,signal)).length,2);
  global.fetch=async()=>new Response(JSON.stringify({version:'claim-pairs-v1',results:[result]}));await assert.rejects(new JevClaimHttp().judgeBatch(pairs,signal),/JEV_INVALID_RESPONSE/);
 }finally{global.fetch=previous;if(old===undefined)delete process.env.JEV_CLAIMS_URL;else process.env.JEV_CLAIMS_URL=old;}
});

test('oversized batch is split without truncating message text',async()=>{
 const previous=global.fetch,old=process.env.JEV_CLAIMS_URL;process.env.JEV_CLAIMS_URL='http://synthetic/v1/claim-pair';let calls=0;
 const text='가'.repeat(40000),pairs=Array.from({length:4},()=>({left:{message:{...a,text},claim:claim(a)},right:{message:{...b,text},claim:claim(b)}}));
 try{
  global.fetch=async(url,init)=>{calls++;assert.ok(url.endsWith('/claim-pair'));const sent=JSON.parse(init.body);assert.equal(sent.left.message.text,text);return new Response(JSON.stringify({version:'claim-pair-v1',verdict:'compatible',probabilities:[0.1,0.8,0.1],model:'fake'}));};
  assert.equal((await new JevClaimHttp().judgeBatch(pairs,signal)).length,4);assert.equal(calls,4);
 }finally{global.fetch=previous;if(old===undefined)delete process.env.JEV_CLAIMS_URL;else process.env.JEV_CLAIMS_URL=old;}
});

test('default direct mode filters social messages before Qwen and never uses claim extraction or SemIF',async()=>{
 const old=process.env.CONTRADICTION_PIPELINE;delete process.env.CONTRADICTION_PIPELINE;
 let completed,seen;
 const repo={state:async()=>{},find:async()=>({}),complete:async(_u,_id,items,metadata)=>{completed={items,metadata};}};
 const messages=[{...a,id:'g',text:'안녕하세요!'},a,b,{...a,id:'l',text:'ㅋㅋㅋ'}];
 const ai={count:async(_type,m)=>{seen=m;return {count:50,limit:1200};},analyze:async()=>({items:[{summary:'제출 여부가 다릅니다.',evidenceMessageIds:['a','b']}],model:'synthetic'})};
 const service=new AnalysesService(repo,ai,{find:async()=>({endDate:a.date}),messages:async()=>({items:messages,total:4,pageSize:200})},{run:async()=>{throw Error('claims path forbidden');}});
 try{
  await service.run(user,'job','c','contradiction',new AbortController());
  assert.deepEqual(seen,[a,b]);assert.equal(completed.items.length,1);assert.equal(completed.metadata.pipeline,'direct-qwen-v1');assert.equal(completed.metadata.filteredMessages,2);assert.equal(completed.metadata.analyzedMessages,2);
  assert.equal(completed.metadata.inputRange.messageCount,4);
 }finally{if(old===undefined)delete process.env.CONTRADICTION_PIPELINE;else process.env.CONTRADICTION_PIPELINE=old;}
});

test('direct mode with all-social input performs no AI calls and retains exclusion count',async()=>{
 const old=process.env.CONTRADICTION_PIPELINE;process.env.CONTRADICTION_PIPELINE='direct';let completed;
 const repo={state:async()=>{},complete:async(_u,_id,items,metadata)=>{completed={items,metadata};}};
 const forbidden=async()=>{throw Error('AI must not be called');};
 const service=new AnalysesService(repo,{count:forbidden,analyze:forbidden},{find:async()=>({endDate:a.date}),messages:async()=>({items:[{...a,text:'ㅋㅋㅋ'}],total:1,pageSize:200})},{run:forbidden});
 try{await service.run(user,'job','c','contradiction',new AbortController());assert.equal(completed.metadata.filteredMessages,1);assert.deepEqual(completed.items,[]);}
 finally{if(old===undefined)delete process.env.CONTRADICTION_PIPELINE;else process.env.CONTRADICTION_PIPELINE=old;}
});

test('direct chunk progress counts original chunks once even if model requests are retried',async()=>{
 const {AnalysisRunner}=require('../dist/analyses/analysis-runner'),{AnalysisError}=require('../dist/analyses/analysis.types');
 let calls=0;const progress=[];
 const ai={count:async()=>({count:10,limit:1200}),analyze:async()=>{if(++calls===1)throw new AnalysisError('AI_INVALID_RESPONSE');return {items:[],model:'synthetic'};}};
 await new AnalysisRunner(ai,0).run('contradiction',[a,b],signal,async()=>{},(completed,total)=>progress.push({completed,total}));
 assert.equal(calls,2);assert.deepEqual(progress,[{completed:0,total:1},{completed:1,total:1}]);
});

test('service exposes live progress only to the owner and clears it after completion',async()=>{
 let status='pending',release,report;const waiting=new Promise(resolve=>{release=resolve;});
 const repo={create:async(_u,id)=>({id,status,metadata:{}}),latest:async()=>null,
  state:async(_u,_id,s)=>{status=s;},find:async()=>({status,metadata:{}}),complete:async()=>{status='completed';}};
 const pipeline={run:async(_u,_c,_m,_s,_before,callback)=>{report=callback;callback({stage:'comparing',completed:4,total:10});await waiting;return {items:[],metadata:{}};}};
 const service=new AnalysesService(repo,{}, {find:async()=>({endDate:a.date}),messages:async()=>({items:[a,b],total:2,pageSize:200})},pipeline);
 const job=await service.create(user,'c','contradiction');
 for(let i=0;!report&&i<20;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual((await service.find(user,job.id)).metadata.progress,{stage:'comparing',completed:4,total:10});
 assert.equal((await service.find({...user,id:'other'},job.id)).metadata.progress,undefined);
 assert.deepEqual((await repo.find()).metadata,{});
 release();for(let i=0;status!=='completed'&&i<20;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await service.find(user,job.id)).metadata.progress,undefined);
});
