import test from 'node:test';
import assert from 'node:assert/strict';
import {questions,planning,budget,measure,simulate} from '../evaluation/suite.mjs';
import {score,auto} from '../evaluation/score.mjs';
import answers from '../evaluation/answers.json' with {type:'json'};
import old from './fixtures/local-agent-zh.json' with {type:'json'};

test('题号与原有样例稳定，规划控制输入和请求预算',()=>{
  assert.deepEqual(questions.slice(0,10).map(c=>c.body.raw),old.map(s=>s.input));
  assert.deepEqual(questions.map(c=>c.id),Object.keys(answers));
  assert.equal(budget(questions),31);
  assert.equal(budget(planning),27);
  assert.equal(planning.length,18);
  for(let i=0;i<planning.length;i+=2)assert.deepEqual(planning[i].body,planning[i+1].body);
});
test('同一份模型响应提取原稿与校验结果，不发送答案',async()=>{
  let count=0;
  const r=await measure(questions[7],{key:'fixture-key',signal:AbortSignal.timeout(2000),send:async(url,opts)=>{
    count++;
    const request=JSON.parse(opts.body);
    assert.deepEqual(JSON.parse(request.messages[1].content),{raw:questions[7].body.raw});
    return simulate(url,opts);
  }});
  assert.equal(count,1);
  assert.equal(r.original.items[0].title,'买面包');
  assert.equal(r.final.items[0].text,'明天买面包');
  assert(!JSON.stringify(r).includes('fixture-key'));
});
test('无效证据保留原稿，拒绝当成空清单成功',async()=>{
  const result=await measure(questions[0],{key:'fixture-key',signal:AbortSignal.timeout(2000),send:async()=>Response.json({
    choices:[{message:{tool_calls:[{id:'call',type:'function',function:{name:'propose_tasks',arguments:JSON.stringify({
      items:[{title:'买菜',source:'不在原文',choice:'later'}]})}}]}}]})});
  assert.ok(result.error);
  assert.equal(result.original.items[0].source,'不在原文');
  assert.equal(result.final,undefined);
});
test('四格计数区分字段错误、额外、漏项、静默漏项、待审与失败',()=>{
  const row=(before,after,hinted=[])=>({expected:['明天买菜'],before,after,review:['明天买菜'],marks:{before,after,hinted}});
  const s=score([row([1],[1]),row([-1],[1]),row([1],[]),row([0],[],[1]),row([null],[1]),{expected:[],error:'timeout'}]);
  assert.deepEqual([s.bothCorrect,s.fixed,s.harmed,s.bothWrong,s.failed,s.pending],[1,1,1,1,1,1]);
  assert.deepEqual([s.after.missing,s.after.silent,s.before.extra,s.before.fields],[2,1,1,1]);
  assert.throws(()=>score([row([1,1],[1])]));
  assert.deepEqual(auto(['买菜'],['买菜','买菜']),[1,null]);
});

test('复测分组、编号和付费请求上限固定',async()=>{
  const {retest}=await import('../evaluation/suite.mjs');
  assert.equal(retest.length,75);
  assert.equal(new Set(retest.map(c=>c.id)).size,75);
  assert.equal(budget(retest),86);
  for(const c of retest.slice(-10)){
    const first=retest.find(x=>x.id===c.id.split('_')[0]);
    assert.deepEqual(c.body,first.body);
    assert.equal(c.direct,first.direct);
  }
});
