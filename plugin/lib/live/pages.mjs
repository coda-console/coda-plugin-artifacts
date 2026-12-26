// 转发口自己答的几页。页面里只放固定的话和核过的数字，请求里带来的字不拼进正文。

const escaped = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** 一页一句话。`refresh`：{ seconds, url? }，过一会儿自己再打开。 */
export function page(sentence, refresh) {
  const meta = refresh ? `<meta http-equiv="refresh" content="${refresh.seconds}${refresh.url ? `;url=${escaped(refresh.url)}` : ''}">` : '';
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${meta}`
    + `<title>画面</title><body style="font:17px/1.6 system-ui;margin:2em;color-scheme:light dark">${sentence}</body>`;
}

export const waitingPage = (port, url) => page(`要接本机端口 ${port} 上的画面，请在参数页点「允许」，点了之后这一页自己接着打开。`, { seconds: 2, url });
export const elsewherePage = (url) => page('参数页现在接的不是这个画面。要接这一个，重新打开助手给的链接。', { seconds: 2, url });
export const deniedPage = () => page('这个端口没有被允许。要接就重新打开链接。');
export const nothingPage = () => page('现在没有接画面。打开助手给的链接。');
export const downPage = (port) => page(`本机端口 ${port} 上没有程序在听，起来之后这一页自己打开。`, { seconds: 2 });
export const unknownPage = () => page('链接不对：没有这份参数文件。请让助手重新给链接。');
export const badPortPage = () => page('链接不对：port 要换成开发服务器的端口号（不能是这个转发口自己）。');
