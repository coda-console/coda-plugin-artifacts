// 调整提问在视图里同步读写，模块按文件和会话保留一份。换文件仍可读本页缓存，重载则从模块取。
import { call } from './service.mjs';

export function connectTuneDraft({ id, session, signal, failed }) {
  const route = 'boards/tune-draft';
  const scope = { id, session };
  const key = `ca-tune-draft:${JSON.stringify([session, id])}`;
  const listeners = new Set();
  const cached = () => {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  };
  let draft = cached() ?? { text: null, revision: 0 };

  const keep = (next) => {
    draft = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // 内存里的字仍然在。
    }
  };
  const send = (value) => {
    // 小请求可以在视图重载途中送到模块。已经开始的草稿写入不随旧文件挂载中止。
    const keepalive = value.text === null || value.text.length <= 8000;
    return call(route, { ...scope, ...value }, { keepalive }).catch((error) => {
      if (!signal.aborted && draft === value) failed(`调整草稿没存上：${error.message}`);
    });
  };
  void call(route, scope, { signal }).then((saved) => {
    if (signal.aborted) return;
    if (saved.revision < draft.revision) {
      void send(draft);
    } else if (saved.revision > draft.revision) {
      keep(saved);
      for (const listener of listeners) listener();
    }
  }).catch((error) => {
    if (!signal.aborted) failed(`调整草稿没读到：${error.message}`);
  });

  return {
    read: () => draft.text,
    write(text) {
      if (text === draft.text || (signal.aborted && (cached()?.revision ?? 0) > draft.revision)) return;
      const revision = Math.max(draft.revision + 0.001, performance.timeOrigin + performance.now());
      const value = { text, revision };
      keep(value);
      void send(value);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
