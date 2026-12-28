// 测试台里先替模块收着的三样：每一句的 `asks`，「它读到了」的时刻，指出来的一处算哪一条的。模块自己会存、会答以后，这一份整个删掉。
/** `sent`：页面交来的创建请求，照原样。`take` 在模块答完以后叫，回来的是给页面的回答。 */
export function asksStandIn() {
  const [said, read, asked, sent] = [new Map(), new Map(), new Map(), []];
  const dress = (value) => {
    if (Array.isArray(value)) return value.map(dress);
    if (value === null || typeof value !== 'object') return value;
    const out = Object.fromEntries(Object.entries(value).map(([key, one]) => [key, dress(one)]));
    if (typeof out.item === 'string' && 'startedAt' in out) return { ...out, readAt: read.get(out.item) ?? null };
    if (asked.has(out.id) && out.mark) return { ...out, mark: { ...out.mark, item: asked.get(out.id) } };
    if (said.has(out.id) && out.author) return { ...out, asks: said.get(out.id) };
    return out;
  };
  return {
    sent,
    /** 助手拿编号读了这一条。 */
    readBy: (item) => void read.set(item, new Date().toISOString()),
    /** 助手为 `item` 开了这一条来问。 */
    askedFor: (thread, item) => void asked.set(thread, item),
    take(path, body, answer) {
      if (path.endsWith('/comments/create')) {
        sent.push(body);
        if (answer.thread && body.asks) said.set(answer.thread.messages[0].id, body.asks);
      }
      if (path.endsWith('/comments/edit') && answer.thread) body.asks ? said.set(body.message, body.asks) : said.delete(body.message);
      return dress(answer);
    },
  };
}
