import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import type { ChatMessage } from '../conversations/conversation.types';
import { AnalysisError, type AnalysisItem } from './analysis.types';
import { CLAIM_STORE,CLAIM_EXTRACTOR,CLAIM_JUDGE,validateClaims,type ClaimStore,type ClaimExtractor,type ClaimJudge,type ClaimReference } from './claims';
import type { ClaimProgress } from './claims';
import { claimCandidates } from './claim-candidates';
import { isSocialOnly } from './claim-content';
@Injectable()
export class ClaimPipeline {
  constructor(@Inject(CLAIM_STORE) private readonly store:ClaimStore,@Inject(CLAIM_EXTRACTOR) private readonly extractor:ClaimExtractor,@Inject(CLAIM_JUDGE) private readonly judge:ClaimJudge){}
  async prepare(user:AuthUser,conversationId:string,messages:ChatMessage[],signal:AbortSignal,before:()=>Promise<unknown>,report:(progress:ClaimProgress)=>void=()=>{}){
    const references:ClaimReference[]=[];let cached=0,extracted=0,filteredMessages=0,filteredClaims=0;
    report({stage:'extracting',completed:0,total:messages.length});
    for(const message of messages){
      signal.throwIfAborted();await before();
      if(isSocialOnly(message.text)){
        filteredMessages++;
        report({stage:'extracting',completed:cached+extracted+filteredMessages,total:messages.length});
        continue;
      }
      let value=await this.store.load(user,conversationId,message);
      if(value){cached++;}else{
        value=validateClaims(await this.extractor.extract(message,signal),message);
        signal.throwIfAborted();await this.store.save(user,conversationId,message,value);
        value=await this.store.load(user,conversationId,message);if(!value)throw new AnalysisError('CLAIM_STORAGE_ERROR');extracted++;
      }
      for(const claim of validateClaims(value,message).claims){
        if(isSocialOnly(claim.evidence)){filteredClaims++;continue;}
        references.push({message,claim});
      }
      report({stage:'extracting',completed:cached+extracted+filteredMessages,total:messages.length});
    }
    return {references,cached,extracted,filteredMessages,filteredClaims};
  }
  async run(user:AuthUser,conversationId:string,messages:ChatMessage[],signal:AbortSignal,before:()=>Promise<unknown>,report:(progress:ClaimProgress)=>void=()=>{}){
    // 작업별 검사 간격이다. 로컬 중단/시간 제한은 매 항목에서 즉시 확인한다.
    let nextCheck=-Infinity;
    const check=async()=>{
      signal.throwIfAborted();
      if(performance.now()>=nextCheck){
        await before();
        nextCheck=performance.now()+5000;
      }
      signal.throwIfAborted();
    };
    const {references,cached,extracted,filteredMessages,filteredClaims}=await this.prepare(user,conversationId,messages,signal,check,report);
    const selection=claimCandidates(references),total=selection.pairs.length;
    const batchSize=Number(process.env.CLAIM_BATCH_SIZE??'4');
    if(!Number.isInteger(batchSize)||batchSize<1||batchSize>4)throw new AnalysisError('AI_CONFIG_ERROR');
    const decisions:{leftMessageId:string;rightMessageId:string;leftClaim:number;rightClaim:number;verdict:string;probabilities:number[]}[]=[];
    const grouped=new Map<string,AnalysisItem>();let unknown=0,compared=0,model:string|null=null,omitted=0,contradictions=0;
    report({stage:'comparing',completed:0,total});
    const step=this.judge.judgeBatch?batchSize:1;
    for(let offset=0;offset<total;offset+=step){
      await check();
      const batch=selection.pairs.slice(offset,offset+step);
      const results=this.judge.judgeBatch
        ? await this.judge.judgeBatch(batch.map(pair=>({left:references[pair.left],right:references[pair.right]})),signal)
        : [await this.judge.judge(references[batch[0].left],references[batch[0].right],signal)];
      signal.throwIfAborted();if(results.length!==batch.length)throw new AnalysisError('JEV_INVALID_RESPONSE');
      for(let n=0;n<batch.length;n++){
      const {left:i,right:j}=batch[n],left=references[i],right=references[j],result=results[n];model=result.model;compared++;
      decisions.push({leftMessageId:left.message.id,rightMessageId:right.message.id,leftClaim:i,rightClaim:j,verdict:result.verdict,probabilities:result.probabilities});
      if(result.verdict==='unknown')unknown++;
      if(result.verdict==='contradiction'){
        contradictions++;
        const key=JSON.stringify([left.message.id,right.message.id].sort());
        if(!grouped.has(key)){
          if(grouped.size<1000)grouped.set(key,{title:'명제 간 모순 가능성',summary:`JEV가 두 명제를 모순 후보로 분류했습니다. 원문과 조건을 확인하세요. 근거: “${left.claim.evidence.slice(0,600)}” / “${right.claim.evidence.slice(0,600)}”`,evidenceMessageIds:[left.message.id,right.message.id]});
          else omitted++;
        }
      }
      report({stage:'comparing',completed:compared,total});
      }
    }
    signal.throwIfAborted();await before();signal.throwIfAborted();
    const skipped=selection.possible-total;
    return {items:[...grouped.values()],metadata:{pipeline:'claims-v3',jevModel:model,decisions,scoreKind:'conditional_option_probability',extractedMessages:extracted,cachedMessages:cached,filteredMessages,filteredClaims,claimCount:references.length,comparedPairs:compared,unknownPairs:unknown,
      possiblePairs:selection.possible,skippedPairs:skipped,candidateMode:selection.mode,topK:selection.topK,batchSize:step,contradictionPairs:contradictions,truncatedItems:omitted,
      coverage:skipped?'filtered':omitted?'partial':'complete',warnings:['JEV 분류는 모순 후보이며 정확도를 보장하지 않습니다.',...(compared>=20&&contradictions/compared>=0.9?['모순 분류가 비교 쌍의90% 이상입니다. 모델의 분류 쏠림과 오탐 가능성을 확인해야 합니다. 높은 선택 확률도 정확도를 뜻하지 않습니다.']:[]),...(skipped?[`관련 표현 검색으로 ${selection.possible}쌍 중 ${total}쌍만 비교했습니다. 제외한 ${skipped}쌍에는 모순이 있을 수 있습니다.`]:[]),...(omitted?[`표시 한도1000건을 넘은 모순 분류 ${omitted}쌍은 판정 기록에만 보존했습니다.`]:[]),...(unknown?['판단 불가 명제 쌍이 있습니다.']:[])]}};
  }
}
