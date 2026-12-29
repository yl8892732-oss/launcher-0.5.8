import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {plan} from '../reminder-worker/src/agent.mjs';
import {APP_VERSION} from '../pwa/src/version.ts';
import speech from './speech.json' with {type:'json'};
import plans from './plans.json' with {type:'json'};

export const model='deepseek-flash';
export const questions=Object.entries(speech).map(([id,raw])=>({id,body:{intent:'organize',raw},limit:1}));
export const planning=[];
for(const [i,{goal,title,part,lastDone,pace}] of plans.entries()){
  for(let level=0;level<3;level++){
    const current=level?{id:'step',title,part,lastDone,done:0}:{id:'task',done:0};
    const body={goal,intent:'suggest_next',current,availableMinutes:10,revision:1,...(level===2?{paceHintMinutes:pace}:{})};
    for(const direct of (i+level)%2?[false,true]:[true,false]){
      planning.push({id:'P'+(i+1)+'-'+level+(direct?'D':'T'),body,direct,limit:direct?1:2});
    }
  }
}
import extra from './extra-speech.json' with {type:'json'};
const base=[...questions,...planning];
const repeat=base.filter(c=>['R11','S05','S18','P3-2D','P3-2T'].includes(c.id));
export const retest=[...base,...Object.entries(extra).map(([id,raw])=>({id,body:{intent:'organize',raw},limit:1})),
  ...[2,3].flatMap(n=>repeat.map(c=>({...c,id:c.id+'_'+n})))];
export const budget=cases=>cases.reduce((n,c)=>n+c.limit,0);
export const digest=file=>createHash('sha256').update(readFileSync(new URL(file,import.meta.url))).digest('hex');
export const manifest={version:APP_VERSION,model,node:process.version,parameters:{thinking:'disabled',tool_choice:'required',max_tokens:{organize:2000,suggest_next:1200}},
  hashes:Object.fromEntries(['extra-speech.json','extra-answers.json','speech.json','plans.json','answers.json','suite.mjs','score.mjs','report.mjs','run.mjs','../reminder-worker/src/agent.mjs','../reminder-worker/src/policy.mjs','../reminder-worker/src/organize.mjs'].map(f=>[f,digest(f)]))};

// The real adapter parses and validates the very same response captured here.
export async function measure(c,{key,send,signal,onCall=()=>{}}){
  const r={id:c.id,input:c.body,calls:[]};
  const start=performance.now();
  const transport=async(url,opts)=>{
    if(url!=='https://api.deepseek.com/chat/completions'||r.calls.length>=c.limit)throw Error();
    const request=JSON.parse(opts.body);
    if(request.model!==model)throw Error();
    const call={tools:request.tools.map(t=>t.function.name)};
    r.calls.push(call);
    onCall();
    const response=await send(url,opts);
    call.http=response.status;
    if(response.ok){
      const data=await response.clone().json();
      call.tokens=data.usage?.total_tokens??null;
      call.model=data.model;
      const calls=data.choices?.[0]?.message?.tool_calls??[];
      call.returned=calls.map(t=>t.function?.name);
      const draft=calls.find(t=>['propose_tasks','propose_steps'].includes(t.function?.name));
      if(draft){
        try{r.original=JSON.parse(draft.function.arguments)}
        catch{r.malformed=true}
      }
    }
    return response;
  };
  try{
    const data=await plan({...c.body,provider:'deepseek',runId:crypto.randomUUID(),taskRef:crypto.randomUUID()},
      {AGENT_PROVIDER:'deepseek',DEEPSEEK_API_KEY:key,DEEPSEEK_MODEL:model,AGENT_DIRECT:c.direct?'1':'0'},
      AbortSignal.any([signal,AbortSignal.timeout(30000)]),transport);
    r.final=c.body.intent==='organize'?{items:data.items,review:data.review??[]}:
      {status:data.status,reason:data.reason,steps:data.steps,trace:data.trace};
  }catch(e){
    r.error=signal.aborted?'stopped':e.name==='TimeoutError'?'timeout':
      typeof e.code==='string'&&/^[a-z_]{1,40}$/.test(e.code)?e.code:'request_or_format_error';
  }
  r.ms=Math.round(performance.now()-start);
  const text=JSON.stringify(r);
  if(text.includes(key)||/sk-[\w-]{16,}/.test(text))throw Error('Sensitive result blocked');
  return r;
}

// Offline fixtures are deliberately imperfect. No model or answer file feeds this stub.
export async function simulate(_,opts){
  const {messages,tools}=JSON.parse(opts.body);
  const user=JSON.parse(messages[1].content);
  const calls=tools.map(({function:{name}})=>{
    let args={};
    if(name==='propose_tasks'){
      const raw=user.raw;
      let items=[];
      if(raw.startsWith('先给小林'))items=[{title:'给小林回电话',source:'给小林回电话'},{title:'买牛奶',source:'买牛奶'}];
      else if(raw.startsWith('先发邮件'))items=[{title:'发邮件',source:'发邮件'}];
      else if(raw.startsWith('明天取快递'))items=[{title:'明天取快递',source:'明天取快递'}];
      else if(raw.includes('明天还要买面包'))items=[{title:'买面包',source:'买面包'}];
      else if(raw.startsWith('小周订车，我发邀请'))items=[{title:'给小周发邀请',source:'我发邀请'}];
      else if(raw.includes('取快递'))items=[{title:'取快递',source:'取快递'}];
      args={items:items.map(i=>({...i,choice:'skip'}))};
    }
    if(name==='propose_steps')args={status:'draft',reason:'离线联调',steps:[{title:'模拟动作',minutes:5}]};
    return {type:'function',id:name,function:{name,arguments:JSON.stringify(args)}};
  });
  return Response.json({model:'offline-stub',choices:[{message:{tool_calls:calls}}]});
}
