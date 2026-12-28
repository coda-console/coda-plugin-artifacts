// 上次没交上的改动（unsent.mjs）补交得怎么样，说给人听：
// - 补上了：左上名字旁边说一句，几秒就收（借 file 能力里出错的那一格；外壳自己有话要说时让给它）；
// - 太大没保住：同一处说有几处。那一格在窄处只放得下八九个字，要紧的放在最前面；点一下看得到整句；
// - 和现在的内容对不上：没有写，在画布顶上那一栏（#ca-bars）留一条，「看一看」就地展开没存上的那几处原话，「不要了」清掉。
//   不点就一直留着，下次打开还在。要一直挂着，所以内容让到它下面（--ca-unsent-bottom）；换到别的文件时撤掉。
import { unsent as pageUnsent } from './unsent.mjs';

const FLASH_MS = 4000;

const flashOf = ({ restored, lost }) => (lost > 0 ? `${lost} 处没保住：改动太大${restored > 0 ? '；别的补上了' : ''}` : restored > 0 ? '刚写的补上了' : null);

/**
 * `file`：外壳给的 file 能力；`id`：文件编号。回答包了一层的 file 能力。
 */
export function showUnsent({ id, file, signal, unsent = pageUnsent, page = document, flashMs = FLASH_MS }) {
  let flash = null;
  let good = false; // 这句话是好消息：不用出错的颜色
  let shown = null; // 对着哪一份外壳的事实、哪一句话拼的，没变就还是同一个对象
  const watchers = new Set();
  const get = () => {
    const facts = file.get();
    if (!flash || facts.problem) return facts;
    if (shown?.facts !== facts || shown.flash !== flash) shown = { facts, flash, value: { ...facts, problem: { text: flash } } };
    return shown.value;
  };
  const tint = () => page?.documentElement.toggleAttribute('data-ca-restored', good && Boolean(flash) && !file.get().problem);
  const publish = () => {
    tint();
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
  const say = (text, isGood) => {
    flash = text;
    good = isGood;
    if (watchers.size > 0) countDown(); // 外框还没画出来就先不数
    publish();
  };

  const bars = new Map(); // 条目编号 → 那一条
  // 内容让到最下面那一条的下沿；上面「连不上…了」那一条变高变矮时它跟着挪，一起看着。
  // 自己动它的时候当场就让：等观察到了再让，一帧里来回改大小，浏览器会报 ResizeObserver 的错。
  let room = null;
  const makeRoom = () => {
    const bottom = Math.max(0, ...[...bars.values()].map((bar) => Math.round(bar.getBoundingClientRect().bottom)));
    page.documentElement.style.setProperty('--ca-unsent-bottom', `${bottom}px`);
  };
  const watchRoom = (bar) => {
    if (!room) {
      room = new page.defaultView.ResizeObserver(makeRoom);
      room.observe(page.getElementById('ca-gone'));
    }
    room.observe(bar);
    makeRoom();
  };
  const takeDown = (entryId) => {
    const bar = bars.get(entryId);
    if (!bar) return;
    bars.delete(entryId);
    room.unobserve(bar);
    bar.remove();
    makeRoom();
  };
  function showStuck(entry) {
    takeDown(entry.id);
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
      look.textContent = said.hidden ? '看一看' : '合上';
      makeRoom();
    });
    bar.append(text, look, button('drop', '不要了', () => {
      unsent.settle(entry);
      takeDown(entry.id);
    }), said);
    bars.set(entry.id, bar);
    page.getElementById('ca-gone').after(bar); // 挨着「连不上…了」：下面几条一会儿就收的出现时，内容不跟着跳
    watchRoom(bar);
  }

  unsent.listen((result) => {
    if (result.id !== id) return;
    const text = flashOf(result);
    if (text) say(text, result.lost === 0);
    if (result.stuck) showStuck(result.stuck);
  }, signal);
  signal?.addEventListener('abort', () => {
    clearTimeout(timer);
    flash = null;
    tint();
    for (const entryId of [...bars.keys()]) takeDown(entryId);
    room?.disconnect();
    page?.documentElement.style.removeProperty('--ca-unsent-bottom');
  }, { once: true });
  return {
    get,
    subscribe(watcher) {
      watchers.add(watcher);
      if (flash && timer === null) countDown();
      const stop = file.subscribe(() => {
        tint();
        watcher(get());
      });
      return () => {
        watchers.delete(watcher);
        stop();
      };
    },
  };
}
