// Keep automatic pace selection and offline guidance on the same vocabulary.
export function category(title:string){
  if(/阅读|读书|看书|读论文|看论文|读一篇/.test(title))return '阅读';
  if(/复现|单元测试|集成测试|代码|编程|开发|调试|修复|环境配置|配置环境|GPU|PyTorch/i.test(title))return '编程';
  if(/背单词|背诵|记单词/.test(title))return '记忆';
  if(/写|论文|报告|方案|文档|简历|文章/.test(title))return '写作';
  return '其他';
}
