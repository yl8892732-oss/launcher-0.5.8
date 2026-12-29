import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {manifest,questions,planning,retest,measure,simulate,budget} from './suite.mjs';

const args=process.argv.slice(2);
const mode=args.join(' ');
if(!['--offline','--check-retest','--serve retest','--serve speech','--serve planning','--serve all'].includes(mode))throw Error('请选择 --offline 或 --serve speech / planning / all');
const offline=mode==='--offline'||mode==='--check-retest';
const cases=mode.endsWith('retest')?retest:offline||args[1]==='all'?[...questions,...planning]:args[1]==='speech'?questions:planning;
const host='127.0.0.1:18758';
let state='等待确认',count=0,calls=0,active;
const dir=new URL('../.cache/evaluation-058/'+(offline?'offline':args[1])+'-'+Date.now()+'/',import.meta.url);
const write=(path,data)=>writeFileSync(new URL(path,dir),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
async function run(key){
  const abort=active=new AbortController();
  state='进行中';
  try{
    mkdirSync(dir,{recursive:true});
    write('manifest.json',{...manifest,mode,started:new Date().toISOString(),ids:cases.map(c=>c.id),limit:budget(cases)});
    console.log(fileURLToPath(dir));
    for(const c of cases){
      if(abort.signal.aborted)break;
      const result=await measure(c,{key,send:offline?simulate:fetch,signal:abort.signal,onCall(){calls++}});
      write(c.id+'.json',result);
      count++;
      if(result.error&&(!result.calls.at(-1)?.http||result.calls.at(-1).http!==200||abort.signal.aborted))break;
    }
    state=count===cases.length&&!abort.signal.aborted?'已完成':'已停止，请检查本机记录';
    write('status.json',{count,calls,state,finished:new Date().toISOString()});
  }catch{state='已停止，无法保存结果';process.exitCode=1}
  finally{key='';active=undefined;console.log(state,count,calls)}
}

if(offline){
  await run('dummy-offline-credential');
  if(state!=='已完成')process.exitCode=1;
}else{
  const page=readFileSync(new URL('entry.html',import.meta.url),'utf8')
    .replaceAll('@group',args[1]==='retest'?'49 组复测 + 16 组扩展 + 10 组重复':args[1]==='all'?'口述 31 组 + 规划 18 组':args[1]==='speech'?'口述转待办':'规划对照')
    .replaceAll('@count',String(cases.length)).replaceAll('@limit',String(budget(cases)))
    .replace('@examples',cases.map(c=>c.id+'　'+(c.body.raw||JSON.stringify(c.body))).join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;'));
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    const reply=(code,body='',type='text/plain')=>{res.writeHead(code,{'Content-Type':type+'; charset=utf-8'});res.end(body)};
    if(req.headers.host!==host)return reply(403);
    if(req.method==='GET'&&req.url==='/')return reply(200,page,'text/html');
    if(req.method==='GET'&&req.url==='/state')return reply(200,JSON.stringify({state,count,calls,busy:!!active}),'application/json');
    if(req.method!=='POST'||req.headers.origin!=='http://'+host)return reply(403);
    if(req.url==='/stop'){active?.abort();return reply(204)}
    if(req.url!=='/run'||state!=='等待确认')return reply(409);
    const key=req.headers.authorization?.match(/^Bearer (sk-[A-Za-z0-9_-]{16,200})$/)?.[1];
    if(!key)return reply(400);
    void run(key).finally(()=>setTimeout(()=>server.close(),60000).unref());
    reply(202);
  });
  server.listen(18758,'127.0.0.1',()=>console.log('http://'+host));
  setTimeout(()=>{active?.abort();server.close()},45*60000).unref();
}
