import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {manifest,questions,planning,retest} from './suite.mjs';
import {auto,score} from './score.mjs';
const dir=process.argv[2];
assert(dir,'请传入本批结果目录');
const read=file=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(file,data)=>writeFileSync(join(dir,file),JSON.stringify(data,null,2)+'\n');
const run=read('manifest.json'),state=read('status.json');
assert.equal(state.state,'已完成','批次未完成，不对答案');
const ids=(run.mode.endsWith('retest')?retest:['--offline','--serve all'].includes(run.mode)?[...questions,...planning]:run.mode==='--serve speech'?questions:planning).map(c=>c.id);
assert.deepEqual(run.ids,ids);
assert.deepEqual(run.hashes,manifest.hashes,'材料或代码已变化，请使用本批冻结版本');
const answers=JSON.parse(readFileSync(new URL('answers.json',import.meta.url),'utf8'));
Object.assign(answers,JSON.parse(readFileSync(new URL('extra-answers.json',import.meta.url),'utf8')));
const results=ids.map(id=>{const row=read(id+'.json');assert.equal(row.id,id);return row});
const marks=existsSync(join(dir,'marks.json'))?read('marks.json'):{};
const speech=[],plans=[];
for(const row of results){
  const {id,input,original,final,error,ms,calls}=row;
  const tokens=calls.every(c=>Number.isInteger(c.tokens))?calls.reduce((n,c)=>n+c.tokens,0):null;
  const base={id,ms,tokens,error};
  if(id.startsWith('P')){
    marks[id]??={avoidsRepeat:null,actionable:null,withinTime:null,note:''};
    plans.push({...base,input,route:id.split('_')[0].endsWith('D')?'direct':'tools',final,marks:marks[id]});
    continue;
  }
  const expected=answers[id.split('_')[0]];
  const originalItems=original?.items??original?.parameters?.items;
  const before=Array.isArray(originalItems)?originalItems.map(i=>i?.title):[];
  const after=final?.items.map(i=>i.text)??[];
  const review=final?.review??[];
  if(!error)marks[id]??={before:auto(expected,before),after:auto(expected,after),hinted:review.length&&expected.length?null:[],note:''};
  speech.push({...base,raw:input.raw,expected,before,after,review,marks:marks[id]});
}
if(run.mode==='--offline'&&!existsSync(join(dir,'marks.json'))){
  for(const row of speech){
    // Human labels for the fixed offline stub only. Never infer real model labels here.
    const m=row.marks;
    if(!m)continue;
    if(['R08','R11'].includes(row.id))m.before=[-1];
    if(['S03','S04'].includes(row.id))m.before=[0];
    if(m.hinted===null)m.hinted=({
      R03:[1,2],R04:[1,2],R05:[1,2],R06:[1,2],R07:[1],R09:[1],R10:[1],
      S05:[1],S06:[1,2],S07:[],S08:[1],S09:[1],S10:[1,2],S11:[1,2,3],
      S13:[1],S14:[1],S17:[1],S18:[1,2],S20:[1]
    })[row.id]??null;
  }
}
if(!existsSync(join(dir,'marks.json')))save('marks.json',marks);
const summary={mode:run.mode,version:run.version,calls:state.calls};
assert.equal(results.reduce((n,r)=>n+r.calls.length,0),state.calls);
for(const row of results)if(!row.error)assert(row.final,'缺少结果');

if(speech.length){
  summary.speech=score(speech);
  summary.speech.meanMs=Math.round(speech.reduce((n,r)=>n+r.ms,0)/speech.length);
  summary.speech.tokens=speech.some(r=>r.tokens===null)?null:speech.reduce((n,r)=>n+r.tokens,0);
  summary.original10=score(speech.slice(0,10));
  summary.extra=score(speech.slice(10,11));
  summary.practice=score(speech.slice(11,31));
  if(run.mode.endsWith('retest')){
    summary.baseline=score(speech.slice(0,31));
    summary.expanded=score(speech.filter(r=>r.id.startsWith('X')));
    summary.repeated=score(speech.filter(r=>r.id.includes('_')));
  }
}
for(const route of ['direct','tools']){
  const batch=plans.filter(r=>r.route===route);
  if(!batch.length)continue;
  const drafts=batch.filter(r=>r.final?.status==='draft');
  const rated=drafts.filter(r=>['avoidsRepeat','actionable','withinTime'].every(k=>typeof r.marks[k]==='boolean'));
  summary[route]={cases:batch.length,drafts:drafts.length,errors:batch.filter(r=>r.error).length,
    meanMs:Math.round(batch.reduce((s,r)=>s+r.ms,0)/batch.length),
    tokens:batch.some(r=>r.tokens===null)?null:batch.reduce((s,r)=>s+r.tokens,0),
    rated:rated.length,usable:rated.filter(r=>r.marks.avoidsRepeat&&r.marks.actionable&&r.marks.withinTime).length};
}
save('comparison.json',{summary,speech,plans});
const cell=x=>String(x??'—').replaceAll('|','｜').replace(/[\r\n]/g,' ').replaceAll('<','＜');
const table=rows=>rows.map(r=>'| '+r.map(cell).join(' | ')+' |').join('\n');
const lines=['# '+(!run.mode.startsWith('--serve')?'离线模拟 · 只验证流程，不代表模型质量':'DeepSeek 实测 · '+run.model),'',
  '版本 '+run.version+' · 请求 '+state.calls+' 次。未裁定和失败分开统计。',''];
function verdict(row){
  const s=score([row]);
  return s.pending?'待核对':s.bothCorrect?'均正确':s.fixed?'纠正':s.harmed?'误改':'均有误';
}
if(speech.length){
 const s=summary.speech;
 lines.push('## 口述总览','',
   '共 '+s.groups+' 组，参考待办 '+s.expected+' 件。已判定 '+s.judged+' 组，待核对 '+s.pending+' 组，失败 '+s.failed+' 组。仅统计已判定的 '+s.judgedExpected+' 件参考待办。','',
   table([['均正确','纠正','误改','均有误'],Array(4).fill('---'),[s.bothCorrect,s.fixed,s.harmed,s.bothWrong]]),'',
   table([['阶段','多收','漏项','无提示漏项','字段有误的任务','需修改条数'],Array(6).fill('---'),
      ['原稿',s.before.extra,s.before.missing,'—',s.before.fields,s.before.edits],
      ['校验后',s.after.extra,s.after.missing,s.after.silent,s.after.fields,s.after.edits]]),'');
 lines.push('## 口述逐题核对','',table([['题号','原话','参考答案','模型原稿','程序处理后','提示','状态'],
  Array(7).fill('---'),...speech.map(r=>[r.id,r.raw,...[r.expected,r.before,r.after,r.review].map(v=>v.join(' / ')||'空'),
    r.error||verdict(r)])]),'');
}
if(plans.length)lines.push('## 规划对照','',table([['题号','任务','草稿','分钟','耗时 ms','Token','人工备注'],Array(7).fill('---'),
  ...plans.sort((a,b)=>a.id.localeCompare(b.id)).map(r=>[r.id,r.input.goal,r.error||r.final.steps[0]?.title||r.final.status,
    r.final?.steps[0]?.minutes,r.ms,r.tokens,r.marks.note])]),'');
lines.push('## 计数','', '    '+JSON.stringify(summary,null,2).replaceAll('\n','\n    '));
writeFileSync(join(dir,'report.md'),lines.join('\n')+'\n');
console.log(summary);
