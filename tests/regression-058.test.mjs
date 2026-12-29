// Reconstructed from the examples in the feedback, not the missing classroom file.
import test from 'node:test';
import assert from 'node:assert/strict';
import {proposal} from '../reminder-worker/src/organize.mjs';
import {category} from '../pwa/src/memory.ts';
import {suggestions} from '../pwa/src/guidance.ts';
const replay=(raw,...titles)=>proposal({response:{items:titles.map(title=>({source:title,title}))}},raw);

for(const end of ['已经买好牛奶了','牛奶已经买好了','已经买了牛奶了']){
  test('独立完成句不吞掉前项 · '+end,()=>{
    const raw='明天取快递，'+end+'。';
    assert.deepEqual(replay(raw,'明天取快递','牛奶').items.map(r=>r.text),['明天取快递']);
    assert.deepEqual(replay(raw).review,['明天取快递']);
  });
}
for(const end of ['已经取过了','已经取了','已经取完快递了']){
  test('同一件事已完成 · '+end,()=>{
    assert.deepEqual(replay('取快递，'+end,'取快递'),{items:[]});
  });
}
test('完成指代不清时保留核对入口',()=>{
  assert.deepEqual(replay('我负责取快递，已经处理好了','取快递'),{items:[],review:['我负责取快递']});
  assert.deepEqual(replay('取快递，已经处理好了','取快递'),{items:[],review:['取快递']});
});
for(const [title,group,action] of [
  ['阅读论文','阅读',/读.*段/],['编写单元测试','编程',/测试/],['复现一篇 3DGS 论文','编程',/项目/],
  ['写论文','写作',/文档/],['整理代码','编程',/项目/]
]){
  test('节奏与快捷建议使用同一分类 · '+title,()=>{
    assert.equal(category(title),group);
    assert.match(suggestions(title,'','')[0].steps[0],action);
    if(group!=='写作')assert.doesNotMatch(suggestions(title,'','',30)[1].steps[0],/写下一个小标题|粗稿/);
    assert.equal(suggestions(title,'验证 GPU','')[0].steps[0],'验证 GPU');
  });
}

test('取消另一件事不吞掉安排，单独取消仍生效',()=>{
  assert.deepEqual(replay('明天开会，取消了晚上的聚餐','明天开会','聚餐').items.map(r=>r.text),['明天开会']);
  assert.deepEqual(replay('明天开会，取消了','明天开会'),{items:[]});
  assert.deepEqual(replay('后天交报告，取消了明天的会议').review,['后天交报告']);
});
test('无标点分工与不同日期分开匹配',()=>{
  assert.deepEqual(replay('小周订车我发邀请','订车','发邀请').items.map(r=>r.text),['发邀请']);
  assert.deepEqual(replay('我负责校稿小王负责打印','校稿','打印').items.map(r=>r.text),['校稿']);
  assert.deepEqual(replay('明天买菜然后后天取快递','买菜','取快递').items.map(r=>r.text),['明天买菜','后天取快递']);
  assert.deepEqual(replay('今天取件，明天再取件','取件').review,['今天取件','明天再取件']);
});
