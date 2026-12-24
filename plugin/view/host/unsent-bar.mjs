// 上次没交上的改动（unsent.mjs）补交得怎么样，说给人听：
// - 补上了：左上名字旁边说一句，几秒就收（借 file 能力里出错的那一格；外壳自己有话要说时让给它）；
// - 太大没保住：同一处说有几处；
// - 和现在的内容对不上：没有写，在画布顶上那一栏（#ca-bars）留一条，「看一看」就地展开没存上的那几处原话，「不要了」清掉。
//   不点就一直留着，下次打开还在。
import { unsent as pageUnsent } from './unsent.mjs';

const FLASH_MS = 4000;

const flashOf = ({ restored, lost }) => [restored > 0 ? '刚才没存上的，补上了' : null, lost > 0 ? `刚才有 ${lost} 处改动太大，没保住` : null].filter(Boolean).join('；');

/**
 * `file`：外壳给的 file 能力；`id`：文件编号。回答包了一层的 file 能力。
 */
export function showUnsent({ id, file, signal, unsent = pageUnsent, page = document, flashMs = FLASH_MS }) {
  let flash = null;
  let shown = null; // 对着哪一份外壳的事实、哪一句话拼的，没变就还是同一个对象
  const watchers = new Set();
  const get = () => {
    const facts = file.get();
    if (!flash || facts.problem) return facts;
    if (shown?.facts !== facts || shown.flash !== flash) shown = { facts, flash, value: { ...facts, problem: { text: flash } } };
    return shown.value;
  };
  const publish = () => {
    for (const watcher of [...watchers]) watcher(get());
  };
  let timer = null;
  const countDown = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      flash = null;
      publish();
    }, flashMs);
  };
  const say = (text) => {
    flash = text;
    if (watchers.size > 0) countDown(); // 外框还没画出来就先不数
    publish();
  };

  const bars = new Map(); // 条目编号 → 那一条
  function showStuck(entry) {
    bars.get(entry.id)?.remove();
    const { count, words, why } = entry.stuck;
    const bar = page.createElement('div');
    bar.id = 'ca-unsent';
    const text = page.createElement('span');
    text.className = 'ca-unsent-text';
    text.textContent = why ? `有${count > 1 ? ` ${count} ` : '一'}处没存上的改动，写不进去：${why}` : `有${count > 1 ? ` ${count} ` : '一'}处没存上的改动，和现在的内容对不上`;
    const said = page.createElement('pre');
    said.className = 'ca-unsent-words';
    said.textContent = words.length > 0 ? words.join('\n\n') : '改的是位置、样式，或者删掉了什么，没有写下的字。';
    said.hidden = true;
    const button = (action, label, run) => {
      const one = page.createElement('button');
      one.type = 'button';
      one.dataset.action = action;
      one.textContent = label;
      one.addEventListener('click', run);
      return one;
    };
    const look = button('look', '看一看', () => {
      said.hidden = !said.hidden;
      look.textContent = said.hidden ? '看一看' : '收起';
    });
    bar.append(text, look, button('drop', '不要了', () => {
      unsent.settle(entry);
      bars.delete(entry.id);
      bar.remove();
    }), said);
    bars.set(entry.id, bar);
    page.getElementById('ca-bars').append(bar);
  }

  unsent.listen((result) => {
    if (result.id !== id) return;
    const text = flashOf(result);
    if (text) say(text);
    if (result.stuck) showStuck(result.stuck);
  }, signal);
  signal?.addEventListener('abort', () => clearTimeout(timer), { once: true });
  return {
    get,
    subscribe(watcher) {
      watchers.add(watcher);
      if (flash && timer === null) countDown();
      const stop = file.subscribe(() => watcher(get()));
      return () => {
        watchers.delete(watcher);
        stop();
      };
    },
  };
}
