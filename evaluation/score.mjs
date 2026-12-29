import assert from 'node:assert/strict';

// Each produced title maps to at most one expected task. Negative numbers mark field errors.
function side(expected,items,marks){
  assert.equal(items.length,marks.length);
  const matched=new Set();
  let extra=0,fields=0;
  for(const value of marks){
    assert(Number.isInteger(value)&&Math.abs(value)<=expected.length,'非法参考编号');
    if(!value){extra++;continue}
    const id=Math.abs(value);
    assert(!matched.has(id),'一项答案只能匹配一次，重复项标 0');
    matched.add(id);
    if(value<0)fields++;
  }
  const missing=expected.map((_,i)=>i+1).filter(i=>!matched.has(i));
  return {extra,fields,missing,edits:extra+fields+missing.length,correct:!extra&&!fields&&!missing.length};
}
export function auto(expected,items){
  const used=new Set();
  return items.map(t=>{
    const index=expected.findIndex((s,i)=>s===t&&!used.has(i));
    if(index<0)return null;
    used.add(index);
    return index+1;
  });
}
export function score(entries){
  const stats={groups:entries.length,expected:0,failed:0,pending:0,judged:0,judgedExpected:0,
    bothCorrect:0,fixed:0,harmed:0,bothWrong:0,
    before:{extra:0,missing:0,fields:0,edits:0},after:{extra:0,missing:0,fields:0,edits:0,silent:0}};
  for(const row of entries){
    const {expected,before,after,review,marks}=row;
    stats.expected+=expected.length;
    if(row.error){stats.failed++;continue}
    if(!marks||[...marks.before,...marks.after].includes(null)||marks.hinted===null){stats.pending++;continue}
    const a=side(expected,before,marks.before),b=side(expected,after,marks.after);
    const hinted=new Set(marks.hinted);
    assert(hinted.size===marks.hinted.length&&(!hinted.size||review.length)&&[...hinted].every(i=>b.missing.includes(i)),'提示只能对应实际漏项');
    stats.judged++;
    stats.judgedExpected+=expected.length;
    stats[a.correct?(b.correct?'bothCorrect':'harmed'):(b.correct?'fixed':'bothWrong')]++;
    for(const [target,x] of [[stats.before,a],[stats.after,b]]){
      target.extra+=x.extra;target.missing+=x.missing.length;target.fields+=x.fields;target.edits+=x.edits;
    }
    stats.after.silent+=b.missing.length-hinted.size;
  }
  return stats;
}
