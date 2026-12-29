import test from 'node:test';
import assert from 'node:assert/strict';
import batch from '../evaluation/results-058.json' with {type:'json'};
import second from '../evaluation/retest-058.json' with {type:'json'};
import third from '../evaluation/verification-058.json' with {type:'json'};
import {proposal} from '../reminder-worker/src/organize.mjs';
import {plan} from '../reminder-worker/src/agent.mjs';

const row=id=>batch.rows.find(r=>r.id===id);
async function replay(r,original=r.original,inspect=()=>{}){
  const input={...r.input,provider:'deepseek',runId:crypto.randomUUID(),taskRef:crypto.randomUUID()};
  const env={AGENT_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'fixture',AGENT_DIRECT:r.id.endsWith('D')?'1':'0'};
  let n=0;
  const result=await plan(input,env,new AbortController().signal,async(_,opts)=>{
    const request=JSON.parse(opts.body);
    inspect(request);
    const {returned}=r.calls[n++];
    const tool_calls=returned.map(name=>({type:'function',id:name,function:{name,
      arguments:JSON.stringify(name.startsWith('propose_')?original:{})}}));
    return Response.json({choices:[{message:{tool_calls}}]});
  });
  assert.equal(n,r.calls.length);
  if(input.intent==='organize')return {items:result.items,review:result.review??[]};
  const {status,reason,steps,trace}=result;
  return {status,reason,steps,trace};
}

for(const [id,titles] of [['R11',['发邀请']],['S05',['明天下午三点开会']],['S18',['负责校稿','下午把材料送到二楼前台']]]){
  test(id+' 恢复本人原意且无需补入',async()=>{
    const result=await replay(row(id));
    assert.deepEqual(result.items.map(i=>i.text),titles);
    assert.deepEqual(result.review,[]);
  });
}
for(const id of ['P3-2D','P3-2T']){
  test(id+' 仅展示已核验的首步',async()=>{
    const r=row(id),result=await replay(r);
    assert.deepEqual(result.steps,[r.original.steps[0]]);
    assert.match(result.reason,/第一步/);
  });
}
test('其余 44 组与冻结记录对比，仅清除已确认的多余提示',async()=>{
  const rest=batch.rows.filter(r=>!['S05','R11','S18','P3-2D','P3-2T'].includes(r.id));
  assert.equal(rest.length,44);
  for(const r of rest)assert.deepEqual(await replay(r),expected(r),r.id);
});

function expected(r){
  const result=structuredClone(r.final);
  if(['S15','S16','S17','S20','X11'].includes(r.id))result.review=[];
  if(r.id==='R03'&&result.items[0].choice==='first')result.items[0].choice='later';
  if(r.id==='S18_2'){
    result.items.unshift({text:'校稿',source:'我负责校稿',choice:'skip'});
    result.review=[];
  }
  return result;
}
test('第三批 53 组逐字段回放，仅修正跨人借用的数量',async()=>{
  const rows=third.rows.filter(r=>r.input.raw);
  assert.equal(rows.length,53);
  for(const r of rows){
    const result=structuredClone(r.final);
    if(r.id==='S18_3')result.items[1].text='下午送到二楼前台';
    assert.deepEqual(await replay(r),result,r.id);
  }
});
test('第二批 53 组口述逐字段回放，仅变更已确认的差异',async()=>{
  const rows=second.rows.filter(r=>r.input.raw);
  assert.equal(rows.length,53);
  for(const r of rows)assert.deepEqual(await replay(r),expected(r),r.id);
});
const sort=(raw,...titles)=>proposal({response:{items:titles.map(title=>({title,source:raw,choice:'first'}))}},raw);
test('分工数量只属于本人分句，保留本人明确的数量与地点',()=>{
  for(const count of ['','两份','三份']){
    const source='下午我送'+count+'到二楼前台';
    const raw='我负责校稿，小王负责打印三份，'+source+'。';
    const items=[{title:'校稿',source:'我负责校稿',choice:'skip'},
      {title:'下午把打印好的三份送到二楼前台',source,choice:'skip'}];
    const result=proposal({response:{items}},raw);
    assert.deepEqual(result.items.map(r=>r.text),['校稿',count==='三份'?items[1].title:'下午送'+count+'到二楼前台']);
    assert.equal(result.review,undefined);
  }
});
test('未来安排不占今日首位，今天为明天做准备仍可优先',()=>{
  for(const when of ['明早','明晚','后天','下周一','下个月','明天']){
    assert.deepEqual(sort(when+'开会，今天先寄信',when+'开会','今天先寄信').items.map(r=>r.choice),['later','first']);
  }
  assert.equal(sort('今天先准备明天的会议','今天先准备明天的会议').items[0].choice,'first');
  assert.equal(sort('明天的会议今天先准备','明天的会议今天先准备').items[0].choice,'first');
  assert.equal(sort('明早九点开会','九点开会').items[0].text,'明早九点开会');
});
test('分工后另行取消或转交时不自动补回',()=>{
  for(const change of ['校稿取消了','校稿改由小林负责','已经校稿了']){
    const result=sort('我负责校稿，小王负责打印，'+change+'，我去送材料','送材料');
    assert.deepEqual(result.items.map(i=>i.text),['送材料']);
  }
});
test('补回独立分工，避免重复或恢复已撤销、含糊的动作',()=>{
  const raw='我负责核对账单，小陈负责打印，我去送材料';
  assert.deepEqual(sort(raw,'送材料').items.map(i=>i.text),['核对账单','送材料']);
  assert.equal(sort(raw,'核对账单','送材料').items.length,2);
  for(const s of ['我负责校稿，取消了','我负责校稿吗','我负责校稿，已经处理好了','我负责校稿，改为小陈负责']){
    assert.equal(sort(s+'，小陈负责打印，我去送材料','送材料').items.length,1);
  }
});
test('改口保留最后一次，纯倾诉不掩盖邻接任务',()=>{
  assert.deepEqual(sort('周五交报告，改到周四，最后改到周三','周四交报告').review,['最后改到周三']);
  assert.deepEqual(sort('好烦，还是要交报告，时间不变').review,['还是要交报告']);
  assert.deepEqual(sort('今天回电话，明天回电话','今天回电话').review,['明天回电话']);
});

test('同日改时保留新时间，旧时间及旧日期不能借用新证据',async()=>{
  const single=async(raw,title,source)=>replay({...row('S05'),input:{intent:'organize',raw}},
    {items:[{title,source,choice:'later'}]});
  const same='明天上午十点开会，改成下午三点开会';
  assert.equal((await single(same,'明天下午三点开会','改成下午三点开会')).items.length,1);
  const old=await single(same,'明天上午十点开会','改成下午三点开会');
  assert.deepEqual(old,{items:[],review:['改成下午三点开会']});
  assert.equal((await single('周五交报告，改为周四交报告','周五交报告','周四交报告')).items.length,0);
  assert.equal((await single('周五10:00开会，改到周五11:00开会','周五11:00开会','周五11:00开会')).items.length,1);
});

test('本人分句保留明确的收件人、时间、数量，分工不明时转核对',async()=>{
  const run=async(raw,title)=>replay({...row('R11'),input:{intent:'organize',raw}},
    {items:[{title,source:raw,choice:'later'}]});
  assert.equal((await run('小周订车，明天我给小王发两份邀请','给小周发订车的邀请')).items[0].text,'明天给小王发两份邀请');
  assert.equal((await run('张三负责订车，我负责发邀请','给张三发订车的邀请')).items[0].text,'发邀请');
  assert.equal((await run('小周订车，我给小周发订车邀请','给小周发订车邀请')).items[0].text,'给小周发订车邀请');
  assert.deepEqual(await run('小周订车，发邀请','给小周发订车的邀请'),{items:[],review:['发邀请']});
});

test('仅兼容单层参数外壳，不能夹带字段、跨层取值或绕开证据校验',async()=>{
  const r=row('S18'),{parameters}=r.original;
  for(const args of [null,{parameters,extra:1},{parameters,items:[]},{parameters:{parameters}},
    {parameters:{...parameters,write:1}},{parameters:{items:[{...parameters.items[0],extra:1}]}},
    {parameters:{items:[{...parameters.items[0],source:'不存在'}]}},
    {parameters:{items:Array(13).fill(parameters.items[0])}}]){
    await assert.rejects(replay(r,args));
  }
});

test('只给下一步的两条路径均限制一步，整份不合格时不能通过截取首步规避',async()=>{
  for(const id of ['P3-2T','P3-2D']){
    const r=row(id),a=r.original,first=a.steps[0];
    await replay(r,a,request=>{
      const proposer=request.tools.find(t=>t.function.name==='propose_steps');
      if(proposer)assert.equal(proposer.function.parameters.properties.steps.maxItems,1);
    });
    for(const tail of [{title:'超时',minutes:10},first,{title:'越权',minutes:1,write:true},{title:'',minutes:1}]){
      await assert.rejects(replay(r,{...a,steps:[first,tail]}));
    }
    await assert.rejects(replay(r,{...a,status:'clarify'}));
    await assert.rejects(replay(r,{...a,extra:true}));
    const split={...r,input:{...r.input,intent:'split_current'}};
    assert.deepEqual((await replay(split,a)).steps,a.steps);
  }
});
