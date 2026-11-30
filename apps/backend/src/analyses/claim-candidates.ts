import { AnalysisError } from './analysis.types';
import type { ClaimReference } from './claims';

export interface ClaimPair { left:number; right:number }
const normalized=(text:string|null)=> (text??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const stop=new Set(['하다','있다','없다','되다','이다','아니다','것이다']);
function features(ref:ClaimReference){
  const out=new Set<string>();
  const subject=normalized(ref.claim.subject);
  // 주체/날짜만 같다는 이유로 관련 후보를 만들지 않는다. 극성은 필터 조건이 아니다.
  for(const [field,text] of [['p',ref.claim.predicate],['o',ref.claim.object]] as const){
    const word=normalized(text);if(word.length>=2&&!stop.has(word))out.add(`${field}:${word}`);
  }
  for(const token of `${ref.claim.predicate} ${ref.claim.object??''} ${ref.claim.evidence}`.match(/[\p{L}\p{N}]+/gu)??[]){
    const word=normalized(token);if(stop.has(word)||word.length<2||(subject.length>=2&&word.startsWith(subject)))continue;
    for(let i=0;i<word.length-1&&out.size<64;i++){
      const gram=word.slice(i,i+2);if(!stop.has(gram)&&!['한다','니다','된다','했다'].includes(gram))out.add(`g:${gram}`);
    }
    if(out.size>=64)break;
  }
  return out;
}
export function claimCandidates(refs:ClaimReference[]){
  const mode=process.env.CLAIM_PAIR_MODE??'retrieval';
  const topK=Number(process.env.CLAIM_TOP_K??'12');
  if(!['retrieval','exhaustive'].includes(mode)||!Number.isInteger(topK)||topK<1||topK>50)throw new AnalysisError('AI_CONFIG_ERROR');
  const counts=new Map<string,number>();for(const ref of refs)counts.set(ref.message.id,(counts.get(ref.message.id)??0)+1);
  const possible=(refs.length**2-[...counts.values()].reduce((sum,n)=>sum+n*n,0))/2;
  const limit=Number(process.env.CLAIM_MAX_PAIRS??'2000');
  if(!Number.isInteger(limit)||limit<1||limit>100000)throw new AnalysisError('AI_CONFIG_ERROR');
  const pairs=new Map<string,ClaimPair>();
  const add=(i:number,j:number)=>{const left=Math.min(i,j),right=Math.max(i,j);pairs.set(`${left}:${right}`,{left,right});if(pairs.size>limit)throw new AnalysisError('CLAIM_PAIR_LIMIT');};
  if(mode==='exhaustive'){
    if(possible>limit)throw new AnalysisError('CLAIM_PAIR_LIMIT');
    for(let i=0;i<refs.length;i++)for(let j=i+1;j<refs.length;j++)if(refs[i].message.id!==refs[j].message.id)add(i,j);
  }else{
    const tokens=refs.map(features),index=new Map<string,number[]>();
    tokens.forEach((set,i)=>{for(const token of set){const list=index.get(token)??[];list.push(i);index.set(token,list);}});
    tokens.forEach((set,i)=>{
      const scores=new Map<number,number>();
      for(const token of set){
        const list=index.get(token)!;
        // 빈번한 표현도 전체 교차곱을 만들지 않고 주변 최대64명제만 조회한다.
        let lo=0,hi=list.length;while(lo<hi){const mid=(lo+hi)>>>1;if(list[mid]<i)lo=mid+1;else hi=mid;}
        for(let p=Math.max(0,lo-32);p<Math.min(list.length,lo+33);p++){
          const j=list[p];if(i===j||refs[i].message.id===refs[j].message.id)continue;
          const weight=(token.startsWith('g:')?1:3)*Math.log(1+refs.length/list.length);
          scores.set(j,(scores.get(j)??0)+weight);
        }
      }
      const ranked=[...scores].map(([j,score])=>({j,score:score/Math.sqrt(Math.max(1,set.size*tokens[j].size))}))
        .sort((a,b)=>b.score-a.score||Math.abs(a.j-i)-Math.abs(b.j-i)||a.j-b.j);
      for(const {j} of ranked.slice(0,topK))add(i,j);
    });
  }
  return {pairs:[...pairs.values()].sort((a,b)=>a.left-b.left||a.right-b.right),possible,mode,topK};
}
