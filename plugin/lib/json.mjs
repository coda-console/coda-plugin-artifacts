// 读存着的 JSON。引擎的解析报错会带一截原文（正文、批注），那句话会一路拼进给人看的和进诊断的句子里，所以在解析处就去掉，只留出错的位置。
export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    const at = /\bposition (\d+)/.exec(error.message)?.[1];
    throw new SyntaxError(`解析出错${at ? `（第 ${at} 个字符附近）` : ''}`);
  }
}
