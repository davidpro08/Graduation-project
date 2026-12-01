/** 문장 전체가 사교 표현일 때만 제외한다. 원문은 수정하지 않는다. */
export function isSocialOnly(text:string):boolean {
  const cleaned=text.normalize('NFC').toLowerCase().replace(/[\p{P}\p{S}\s]/gu,'');
  if(/^(?:ㅎㅇ|ㅂㅇ|ㅂㅂ|ㄱㅅ|ㄳ|ㅅㄱ|ㅇㅋ|ㅇㅇ|ㅋ|ㅎ|ㅠ|ㅜ)+$/.test(cleaned))return true;
  const compact=cleaned.replace(/ㅎㅇ/gu,'하이').replace(/[ㅋㅎㅠㅜᄏ휴ᅮ]+/gu,'');
  if(!compact)return true;
  return /^(?:(?:안녕(?:하세요|하십니까|하세용|하세여|하셔요|하셈)?|안뇽|하이|헬로우?|hello|hi|반가워(?:요)?|반갑습니다|방가방가|방가|좋은아침(?:이에요|입니다)?|굿모닝|어서오세요|잘지내(?:요|세요)?|오랜만이(?:야|에요)|잘자(?:요)?|굿나잇|바이|안녕히(?:가세요|계세요|주무세요)|수고하(?:세요|셨습니다|셨어요)|수고했(?:어|어요)|고생하(?:세요|셨습니다|셨어요)|감사(?:합니다|해요)|고마워(?:요)?|땡큐|thankyou|thanks|네|넵|넹|예|옙|응|웅|ㅇㅇ|ㅇㅋ|오케이|ok|okay|알겠(?:어|어요|습니다)|맞아(?:요)?|그렇군(?:요)?|와|오|아|아하|헐|대박|굿))+$/.test(compact);
}
