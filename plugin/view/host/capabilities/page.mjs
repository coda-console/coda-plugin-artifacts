// 整页打开的网页（OA 契约之外，我们加的）：一份 .html 在隔离框里跑，不管长相。外壳给一块地方，拿到一个对象（attach 的回答）。
//
// 画面上该是哪一份，只有三种说法，先说的压过后说的：在看的旧版本（look）、在试的（trial）、文件现在的（事件流里来，不用外壳管）。
// 采纳、撤销、助手改了文件，都是「文件现在的」变了。换过去只有一条路（turn）：
// - 先算能不能就地换（lib/html/patch.mjs）：能，框里当场换，滚到哪、点开了什么都在；网页自己改过那几处、对不上时框里一处都不换。
// - 换不了就整页重来：先在后面起新的一个，好了再换到前面，回到原来滚到的几处；新的起不来，旧的留着（上次卡住过、这里跑不了的除外）。
// - 在试的那一份不在文件里，模块不给跑，所以试不了整页重来：换不了就还是文件现在的样子，说「试不了」（state 的 trial 是 cannot）。
//
// 网页自己记住的东西（kept.mjs）在这里进出框：起框时带上，框里改了的交出去，别处改了的告诉它。存不存只在 `took` 一处定：
// - 在给人看旧版本的框，写了不存；它的变量里已经是旧版本的了，回到现在一律整页重来，不当场换（strayed）。试面板的照常存。
// - 在起的框写的先攒着，换到前面才算；没起来就丢掉。
// - 清掉了、整份换了：在跑的框手里是旧的，不再听它的，整页重来。停着的、等人点「仍要运行」的不放它跑。
//
// 起跑和白板的网页卡片用同一套（lib/oa/page-frame.mjs，记录在模块的 frames.mjs）；指纹连文件编号一起算，内容一变就重新能跑。
// 跑不起来、停掉以后画静态样子（lib/oa/page-still.mjs，用到才载入）。
import { BAND_SCRIPT } from '../../../lib/oa/page-band.mjs';
import { FEW_SCRIPT } from '../../../lib/oa/page-few.mjs';
import { MAX_ITEMS, MAX_STATE, changesBetween, withChanges } from '../../../lib/html/kept.mjs';
import { patchOf } from '../../../lib/html/patch.mjs';
import { createStarter, giftFor, guardWriting, newRun, pageClock, readInside, runFrame, wholeKey } from '../../../lib/oa/page-frame.mjs';
import { fromEvent, fromSnapshot } from '../../../lib/text/sync.mjs';
import { ArtifactError } from '../errors.mjs';
import { createLink } from '../link.mjs';
import { call } from '../service.mjs';
import { LEAVING } from '../unsent.mjs';
import { connectFrames, openLink } from './frames.mjs';
import { createTuneAsker } from './page-tune.mjs';
import { createAsker } from './why.mjs';

/** 框里答不答得出「换上了没有」最多等这么久，毫秒。 */
export const PATCH_MS = 2000;
/** 问「样子由谁决定」一共最多等这么久，毫秒：等画面停在一份上、答话、答晚了重问都算。 */
export const WHY_MS = 10_000;
/** 调整面板问画面上的东西，等画面换到该有的那一份最多这么久。 */
const TUNE_MS = 3000;
/** 这几句是人在碰网页：键盘跟着过去不算抢（还要外面看得见的对得上，见 frame/writing.ts）。 */
const TOUCHED = new Set(['down', 'pressed', 'pointed', 'mark']);
/** 头一次起跑最多等这么久，毫秒：先问到网页记住了什么。 */
export const KEPT_MS = 1000;
/** 新的一个还没到前面时，它说的话先攒着，最多这么多句。 */
const WAITING = 500;
/** 一个框里形状不对的话，最多在控制台上记这么多句。 */
const ODD = 20;
/** 这几种一来，原来那一个不再留着：留着的话画面是旧的，而新的再等也不会来。 */
const FINAL = new Set(['held', 'update', 'no']);

/** 真的页面：框、静态样子放在 `place` 里，占满它。 */
export function pageBody(place) {
  const box = document.createElement('div');
  box.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden';
  place.append(box);
  const FILL = 'position:absolute;inset:0;display:block;width:100%;height:100%;border:0';
  return {
    /** 起一个框，先藏着；`show()` 才看得见、点得到。 */
    frame({ url, title, n, spots, kept, state, on, hand }) {
      const node = document.createElement('iframe');
      node.style.cssText = `${FILL};visibility:hidden`;
      node.title = title;
      node.name = giftFor({ n, spots, kept, room: MAX_ITEMS, state });
      node.setAttribute('sandbox', 'allow-scripts');
      node.referrerPolicy = 'no-referrer';
      node.inert = true;
      node.src = url;
      box.append(node);
      const run = runFrame(node, { n, on, state: () => state, hand: () => hand });
      return {
        spots: run.spots,
        tellKept: run.tellKept,
        tellState: run.tellState,
        show() {
          node.style.visibility = '';
          node.inert = false;
          if (box.contains(document.activeElement)) node.focus(); // 正用着原来那一个的键盘
        },
        close() {
          run.close();
          node.remove();
        },
      };
    },
    /** 画静态样子；画好了答出有几个外部文件没加载。 */
    still({ text, open, link }) {
      const node = document.createElement('div');
      node.style.cssText = FILL;
      box.prepend(node);
      let watcher = null;
      let unwire = () => {};
      let closed = false;
      const drawn = import('../../../lib/oa/page-still.mjs').then(({ drawStill, readPage, wireStill }) => {
        if (closed) return 0;
        const page = readPage(text);
        unwire = wireStill(node, open, link);
        watcher = new ResizeObserver(() => drawStill(node, page, { width: node.clientWidth, height: node.clientHeight }));
        watcher.observe(node);
        return page.outside;
      });
      return {
        drawn,
        close() {
          closed = true;
          watcher?.disconnect();
          unwire();
          node.remove();
        },
      };
    },
    /** 人在外框的输入框里写着时守着键盘（editor-kit/src/frame/writing.ts）。 */
    guard: (on) => guardWriting(box, on),
    remove: () => box.remove(),
  };
}

/**
 * `id`：文件编号；`path`：整份文字所在的文档路径；`signal`：这份文件卸下就停；`link`：认纪元的那一处。其余是测试换的：`frames` 起跑的能力，`body` 页面，`patch` 算就地换哪几处，`read` 读旧版本，`clock`，`asker` 问样子的那一块，`tuneAsker` 调整面板问的那一块；`kept` 是网页记住的东西（kept.mjs 回答的 page），不给就只在内存里。
 * 回答 { capability, take(event), close() }：take 收 db.mjs 的 report。`capability`：
 * - attach：见下；
 * - file()：文件现在的 { text, version? }，没有在跑的框时也有（文件没了是最后那一份）；onFile(听的)：它变了，回答怎么不听。
 */
export function connectPage({
  id, signal, link = createLink(), path = 'text/body', frames = connectFrames({ id, signal }), body = pageBody, patch = patchOf, clock = pageClock, open = openLink, asker = createAsker, tuneAsker = createTuneAsker, kept = null,
  read = async (version) => (await call(`files/files/${id}/history/${version}`, undefined, { signal })).documents[path]?.text,
}) {
  let now = null; // 文件现在的
  let current = null; // 同上，带第几版：{ text, version? }
  const listeners = new Set();
  let bound = null;

  /**
   * 放进 `place`，占满它；同时只能放一处。
   * - `changed(state)`：现在什么样变了（见 state）；
   * - `shown({ text, version?, trial })`：画面换成了另一份（当场换的、整页重来的都算），编号跟着这一份的文字走；
   * - `heard(message, shown)`：框里的手说的，原样（editor-kit/src/frame/inside-talk.ts 的 InsideSays；「换上了没有」这里自己用掉，不转）。
   *   形状不对、长得离谱的到不了这里：网页要是拿到了口子，能照样子编一句；
   *   问一句答一句的 `ring`、`reveal`：框撤下、换掉时还没答的，由这里补一句没有，不会一直等着；
   * - `linked(href)`：人点了不是网址的链接（旁边的文件、`mailto:`），原样；去哪开由外壳定；
   * - `failed(error)`：链接打不开。
   */
  function attach(place, { title = '网页', changed = () => {}, shown = () => {}, heard = () => {}, linked = () => {}, failed = () => {} } = {}) {
    if (bound) throw new Error('这份网页已经放在一处了');
    const page = body(place);
    const sets = new Map(); // 名字 → 一直算数的那句怎么说
    let front = null; // 看得见的那一个
    let back = null; // 在起的那一个
    let old = null; // 在看的旧版本 { version, text }
    let trial = null; // 在试的
    let cannot = null; // 对着眼前这一份底稿试不了的那一份；底稿一换就重新试
    let off = null; // 停着：{ reason, text }
    let still = null; // { text, outside, close }
    let spots = null; // 原来那一个撤下时滚到哪
    let count = 0;
    let looks = 0;
    let last = '';
    let ended = false;
    const stirs = []; // 等画面换到该有的那一份的
    const stir = () => { for (const go of stirs.splice(0)) go(); };

    const file = () => old ?? { text: now };
    const about = (one) => ({ text: one.text, ...(one.version === undefined ? {} : { version: one.version }), trial: one.trial });

    /**
     * how：'starting' 在起；'running' 在跑（在换另一份时也是，看 behind）；'held' 上次卡住了，先没跑；'update' Coda 太旧；'no' 这里跑不了（访客、好友）；'offline' 后台没回应，自己会再试；
     *   'unsaved' 和文件里的对不上，自己会再问；'empty' 没有动静；'stopped' 停了，`reason` 是 asked（外壳叫停的）、navigated、flooded、silent、keyboard（人写着字时反复抢键盘）。
     * running：看得见一个在跑的（how 不是 'running' 时，是新的换不上来、留着的那一份）；behind：画面还不是该有的那一份；silent：框不回话；
     * missing：几个文件没载入；trial：'none' 没在试、'on' 在试、'cannot' 这一份试不了。
     */
    const state = () => {
      const how = off ? 'stopped' : back?.how ?? (front ? 'running' : 'starting');
      return {
        how, ...(off ? { reason: off.reason } : {}), running: front !== null, behind: now !== null && (front?.text !== goal() || front.unsure || stale(front)), silent: front?.silent === true,
        missing: front ? front.missing : still?.outside ?? 0, trial: trial === null || old ? 'none' : trial === cannot ? 'cannot' : 'on',
      };
    };
    const say = () => {
      const next = JSON.stringify(state());
      if (ended || next === last) return;
      last = next;
      changed(state());
    };
    /** 看旧版本时写过东西的，不能当场换回现在。 */
    const stale = (one) => one.strayed && old === null;
    const goal = () => (old === null && trial !== null && trial !== cannot ? trial : file().text);

    /* ---- 和框里的手说话 ---- */

    const make = (what, one) => (typeof what === 'function' ? what(about(one)) : what);
    /** 一直算数的几句对 `one` 再说一遍；`all` 为假时只说变了的。 */
    function repeat(one, all) {
      for (const [name, what] of sets) {
        const message = make(what, one);
        const said = JSON.stringify(message);
        if (!all && one.sent.get(name) === said) continue;
        tell(one, name, message, said);
      }
    }
    function tell(one, name, message, said = JSON.stringify(message)) {
      one.sent.set(name, said);
      speak(one, message, said);
    }
    /** 说到里面几个字的，先送描它们的那一段；要开始指了，先送拖着圈一片的那一段。一个框各一回。 */
    function speak(one, message, said = JSON.stringify(message)) {
      if (one.say && !one.few && said?.includes('"few":[')) {
        one.few = true;
        one.say({ kind: 'add', name: 'few', code: FEW_SCRIPT });
      }
      if (one.say && !one.band && message?.kind === 'point' && message.on) {
        one.band = true;
        one.say({ kind: 'add', name: 'band', code: BAND_SCRIPT });
      }
      one.say?.(message);
    }
    function take(one, said) {
      const message = readInside(said);
      if (!message) {
        one.odd += 1;
        if (one.odd <= ODD) console.warn('网页说的一句不合形状，没有理它：', typeof said?.kind === 'string' ? said.kind.slice(0, 40) : typeof said); // 测试台靠这一句认出丢掉的话
        return;
      }
      if (message.kind === 'patched') return answered(one, message);
      if (message.kind === 'added' && (message.name === 'few' || message.name === 'band')) return;
      if (message.kind === 'tune' || (message.kind === 'added' && message.name === 'tune')) return one.tune?.hear(message);
      if (message.kind === 'added' || message.kind === 'why') return one.why?.hear(message);
      if (one === front) {
        if (TOUCHED.has(message.kind)) keyboard.pressed();
        const asked = one.asks.findIndex(({ kind, id }) => kind === message.kind && id === message.id); // 走圈的按问的先后答，滚过去的认编号
        if (asked >= 0) one.asks.splice(asked, 1);
        heard(message, about(one));
      }
      else if (one === back && one.waiting.length < WAITING) one.waiting.push(message);
    }

    /* ---- 起一个，换到前面 ---- */

    function drop(one) {
      clock.clearTimeout(one.asked?.timer);
      one.asked = null;
      if (front === one) front = null;
      if (back === one) back = null;
      starter.drop(one.id);
      one.frame?.close();
      one.frame = null;
      one.why?.close();
      one.tune?.close();
      one.why = one.tune = null;
      for (const none of one.asks.splice(0)) heard(none, about(one));
    }
    async function begin() {
      const { text, version } = file();
      const mine = { id: `page${++count}`, text, base: text, version, trial: false, how: null, frame: null, say: null, sent: new Map(), waiting: [], missing: 0, silent: false, asked: null, asks: [], turns: 0, told: 0, unsure: false, why: null, tune: null, few: false, band: false, odd: 0, held: null, wrote: { items: new Map(), state: undefined }, strayed: false };
      back = mine;
      await Promise.all([whereabouts(), known]);
      if (back === mine) starter.want(mine.id, wholeKey(id, text), () => (version === undefined ? {} : { version }));
    }
    /* ---- 网页自己记住的东西 ---- */

    const known = kept && Promise.race([kept.ready, new Promise((done) => { clock.setTimeout(done, KEPT_MS); })]);
    /** 框里是旧版本。正在当场换的照换之前的算：框答「换上了」以前交来的，都是换之前写的（boot.ts 先说完才把话交给手）。 */
    const past = (one) => one.version !== undefined;
    /** 框里改了：`changes` 是 localStorage 的几项，`state` 是 boardEmbed 的那一份。 */
    function took(one, { changes = [], state } = {}) {
      one.held.items = withChanges(one.held.items, changes);
      if (one.strayed) return;
      if (past(one)) {
        one.strayed = true;
        return;
      }
      if (one !== front) {
        for (const [name, value] of changes) one.wrote.items.set(name, value);
        if (state !== undefined) one.wrote.state = state;
        return;
      }
      if (changes.length > 0) kept.change(changes);
      if (state !== undefined) kept.state(state);
    }
    /** 换到前面了：起的时候写的这才算数，这中间别处改的告诉它。 */
    function settle(one) {
      const { items, state } = one.wrote;
      one.wrote = { items: new Map(), state: undefined };
      kept.change([...items]);
      if (state !== undefined) kept.state(state);
      align();
    }
    /** 看得见的那一个手里的，和现在的对一遍，不一样的告诉它。 */
    function align() {
      const want = kept?.now();
      if (!want || !front?.held || front.strayed) return;
      const changes = changesBetween(front.held.items, want.items);
      if (changes.length > 0) {
        front.held.items = want.items;
        front.frame.tellKept({ set: changes.filter(([, value]) => value !== null), drop: changes.filter(([, value]) => value === null).map(([name]) => name) });
      }
      front.frame.tellState();
    }
    /** 清掉了，或整份换了：手里是旧的都不再听，整页重来。还没起框的那一个起的时候才拿，不用管。 */
    function renew() {
      for (const one of [front, back]) if (one?.frame) one.strayed = true;
      if (off || now === null) return;
      if (back?.frame) drop(back);
      if (!back) void begin();
      draw();
    }
    const unhear = kept?.on((what) => (what === 'renew' ? renew() : align()));
    /** 人要走开：框里攒着的问出来，都交上。 */
    const handOver = () => {
      if (!kept) return;
      kept.flush();
      void front?.frame.spots().then(() => kept.flush());
    };
    const hidden = () => void (document.visibilityState === 'hidden' && handOver());

    /** 记下看得见的那一个滚到哪。空的是它正忙、没答上来：留着上一次问到的，别把人送回顶上。 */
    async function whereabouts() {
      const at = front ? await front.frame.spots() : [];
      if (at.length > 0) spots = at;
    }
    const starter = createStarter({
      host: async () => frames, clock, run: newRun(),
      tell(which, said) {
        const mine = back;
        if (ended || mine?.id !== which) return;
        mine.frame?.close(); // 上一个地址没动静的
        Object.assign(mine, { frame: null, say: null, sent: new Map(), waiting: [], missing: 0, how: said && said.how !== 'go' ? said.how : null });
        mine.told += 1;
        if (said?.how === 'go') void arrive(mine, said);
        else if (mine.how && FINAL.has(mine.how) && front) drop(front);
        turn(); // 载入的那一阵文件又变了、它却没起来：别再拿原来那一份去问
      },
    });
    /** 要地址可能等了很久，人还在旧的上面滚：起之前再问一遍滚到哪。问的时候又有了新说法（不要了、当它没动静），这个地址作废。 */
    async function arrive(mine, said) {
      const { told } = mine;
      if (front) await whereabouts();
      if (!ended && back === mine && mine.told === told) raise(mine, said);
    }
    function raise(mine, { url, n }) {
      const has = kept && (kept.now() ?? { items: new Map(), state: null });
      if (has) mine.held = { items: has.items };
      mine.frame = page.frame({
        url, title, n, ...(spots ? { spots } : {}),
        ...(has ? {
          kept: [...has.items],
          state: {
            get value() { return (kept.now() ?? has).state ?? undefined; },
            max: MAX_STATE,
            save(text) {
              if (text.length > MAX_STATE) return false;
              took(mine, { state: text });
              return true;
            },
            isOwn: () => mine !== front || mine.strayed, // 在起的、不再听的，不告诉它
            flush() {},
          },
        } : {}),
        hand: {
          open(say) {
            mine.say = say;
            repeat(mine, true);
            return () => { mine.say = null; };
          },
          hear: (message) => take(mine, message),
        },
        on: {
          up() {
            starter.loaded(mine.id);
            if (back !== mine) return;
            const was = front;
            Object.assign(mine, { how: null });
            [front, back, spots, cannot] = [mine, null, null, null];
            mine.frame.show();
            if (was) drop(was);
            if (kept) settle(mine);
            draw();
            shown(about(mine));
            for (const message of mine.waiting.splice(0)) if (front === mine) heard(message, about(mine));
            turn();
          },
          quiet() {
            if (back !== mine) return;
            mine.how = 'empty';
            draw();
          },
          empty() {
            if (back !== mine) return;
            if (mine.text === file().text && mine.version === file().version) return starter.empty(mine.id);
            drop(mine); // 要来地址以后文件又变了
            turn();
          },
          missing(n) {
            mine.missing = n;
            say();
          },
          silent(yes) {
            mine.silent = yes;
            say();
          },
          stop(reason) {
            if (mine === front && back) { // 新的一个已经在起了，不连累它
              drop(mine);
              return draw();
            }
            if (mine === back && mine.text !== file().text) { // 停的是旧的一份，现在的还没跑过
              drop(mine);
              return turn();
            }
            off = { reason, text: file().text };
            turn();
          },
          kept(said) {
            if (!kept || (mine !== front && mine !== back)) return;
            if (!said.over) return took(mine, { changes: [...said.drop.map((name) => [name, null]), ...said.set] });
            if (past(mine)) mine.strayed = true;
            else if (!mine.strayed && mine === front) kept.full();
          },
          open: visit,
          link: linked,
        },
      });
    }
    const visit = (url) => void Promise.resolve(open(url)).catch(failed);

    /** 没有看得见的框、又知道为什么时画静态样子；别的时候收掉。 */
    function draw() {
      const { text } = now === null ? { text: null } : file();
      const wanted = !front && (off || back?.how) ? text : null;
      if (still && still.text !== wanted) {
        still.close();
        still = null;
      }
      if (wanted !== null && !still) {
        const mine = { text, outside: 0, ...page.still({ text, open: visit, link: linked }) };
        still = mine;
        mine.drawn.then((outside) => {
          mine.outside = outside;
          say();
        }, () => {});
      }
      say();
      stir(); // 换了什么最后都到这里
    }

    /* ---- 当场换 ---- */

    function answered(one, { id: which, ok }) {
      if (one !== front || one.asked?.id !== which) return;
      const { text, version, trial: tried, timer } = one.asked;
      clock.clearTimeout(timer);
      one.asked = null;
      if (ok) {
        Object.assign(one, { text, version, trial: tried, unsure: false });
        repeat(one, false);
        shown(about(one));
      } else {
        if (ok === null && version !== undefined) one.strayed = true; // 说不准是不是已经成了旧版本：它写的不要
        // 没换上，框里是没试过的样子；没答的说不准，也先这么说，下一次照没换过的再来。
        Object.assign(one, { text: one.base, trial: false, unsure: ok === null });
        refuse(text);
      }
      turn();
    }
    /** `text` 当场换不上：是在试的就记下试不了，是文件里的就整页重来。 */
    function refuse(text) {
      if (text !== file().text) cannot = text;
      else if (!back) void begin();
    }
    function send(changes, text) {
      const one = front;
      const asked = { id: ++count, text, version: file().version, trial: text !== file().text };
      const wait = () => {
        const due = clock.now() + PATCH_MS;
        asked.timer = clock.setTimeout(() => {
          if (clock.now() - due > PATCH_MS / 4) return wait(); // 整个页面刚才停着，它的话还在路上
          answered(one, { id: asked.id, ok: null });
        }, PATCH_MS);
      };
      one.asked = asked;
      one.turns += 1;
      wait();
      if (one.say) one.say({ kind: 'patch', id: asked.id, changes });
      else answered(one, { id: asked.id, ok: false });
    }

    /** 让画面往该有的那一份走一步；每次有什么变了都叫它，已经在路上的等它自己回来。 */
    function turn() {
      if (ended || now === null) return;
      if (trial === now) trial = null; // 采纳了
      const { text, version } = file();
      if (off && (off.reason === 'asked' || off.text === text)) {
        for (const one of [front, back]) if (one) drop(one);
        return draw();
      }
      off = null;
      if (back) {
        if ((back.text !== text || back.version !== version) && !back.frame) { // 还没要到地址，不用等它。文字一样、版本不同也换：要地址时按哪一份核对不一样
          drop(back);
          void begin();
        }
      } else if (!front) void begin();
      else if (!front.asked) {
        const want = goal();
        if (stale(front)) void begin();
        else if (front.unsure || front.text !== want) {
          const changes = patch(front.base, want);
          if (changes) send(changes, want);
          else {
            refuse(want);
            if (!back) return turn(); // 试不了：回到文件现在的样子
          }
        } else {
          front.version = version;
          front.trial = want !== text;
          if (want === text && front.base !== want) {
            front.base = want;
            cannot = null;
            front.say?.({ kind: 'settle' });
            return turn();
          }
        }
      }
      draw();
    }

    /** 等看得见的那一个画着 `wanted()`、没有在路上的，拿调整面板问的那一块去问。 */
    async function tuning(wanted, ask) {
      let late = false;
      let expire;
      // 问出去以后里层页面一直不答的，到点也算。
      const overdue = new Promise((done) => { expire = done; });
      const timer = clock.setTimeout(() => {
        late = true;
        expire(null);
        stir();
      }, TUNE_MS);
      try {
        for (;;) {
          const one = front;
          if (ended || late || off) return null;
          if (one?.say && !back && !one.asked && !one.unsure && one.text === wanted()) {
            const { text } = one;
            const found = await Promise.race([ask((one.tune ??= tuneAsker({ say: (message) => one.say?.(message) }))), overdue]);
            return one === front && one.text === text ? found : null;
          }
          await new Promise((done) => { stirs.push(done); });
        }
      } catch (error) {
        console.warn(`说不出调整面板要问的：${error.message}`);
        return null;
      } finally {
        clock.clearTimeout(timer);
      }
    }

    const leave = () => {
      handOver();
      starter.leave();
    };
    globalThis.window?.addEventListener(LEAVING, leave);
    globalThis.window?.addEventListener('pagehide', handOver);
    globalThis.document?.addEventListener('visibilitychange', hidden);
    const mine = {
      state,
      /** 画面上现在是哪一份 { text, version?, trial }；没有在跑的是 null。 */
      shown: () => (front ? about(front) : null),
      /** 重来一次：停着的接着跑，上次卡住了的「仍要运行」，在跑的整页重新载入。 */
      again() {
        off = null;
        cannot = null;
        if (back?.how === 'held') return starter.force(back.id);
        if (back) drop(back);
        if (now !== null) void begin();
        draw();
      },
      /** 停下，直到 again；文件变了也不自己跑。 */
      stop() {
        off = { reason: 'asked', text: null };
        turn();
      },
      /** 试着看看 `text`（整份文字）；null 是不试了。采纳写进文件以后不用另说。 */
      trial(text) {
        trial = text;
        cannot = null;
        turn();
      },
      /** 眼前这个框当场换得成 `text` 吗：只算，不换。换不成的（动了脚本这类）试了会先回到文件的样子，外壳先问一声。 */
      fits: (text) => front !== null && (front.text === text || patch(front.base, text) !== null),
      /** 看第 `version` 版；null 回到现在。回答换过去了没有（后来又要看别的是 false）；没有那一版会抛错。 */
      async look(version) {
        const mine = ++looks;
        const text = version === null ? null : await read(version);
        if (ended || mine !== looks) return false;
        if (version !== null && typeof text !== 'string') throw new ArtifactError('not_found', '那一版没有这份网页');
        old = version === null ? null : { version, text };
        turn();
        return true;
      },
      /** 在看的旧版本 { version, text }；在看现在的是 null。画面可能还没换过去。 */
      old: () => old && { ...old },
      /**
       * 一样东西现在的样子由谁决定：{ version?, words, facts, unread }（runtime 的 PageWhy）。`at(文字)` 回答它在那份文字画出来的网页里的哪一处，说不出来是 null。
       * 只对画面停在文件的那一份上时问，答话也只认那一份：问着的时候整页重来、当场换过、试过别的，旧答案一律不要，等停下来重问。
       * 没有在跑的、找不到、送不进去、等了 WHY_MS 是 null；不报错。
       */
      async why(at, props) {
        let late = false;
        let timer;
        const limit = new Promise((done) => {
          timer = clock.setTimeout(() => {
            late = true;
            stir();
            done(null);
          }, WHY_MS);
        });
        const still = (one) => one !== null && one === front && back === null && one.asked === null && one.say !== null && !one.trial && !one.unsure && one.text === file().text && one.version === file().version;
        const numbered = () => (old ?? current).version; // 画面停在该有的那一份上时，它是第几版
        const answer = async () => {
          while (!ended && !late) {
            const one = front;
            if (!still(one)) {
              if (off) return null; // 停着，不会自己跑起来
              await new Promise((done) => { stirs.push(done); });
              continue;
            }
            const { text, turns } = one;
            const version = numbered();
            const place = at(text);
            if (place === null) return null;
            one.why ??= asker({ say: (message) => one.say?.(message) });
            const got = await one.why.ask(text, place, props);
            if (still(one) && one.text === text && numbered() === version && one.turns === turns) return got && { ...(version === undefined ? {} : { version }), ...got };
          }
          return null;
        };
        try {
          return await Promise.race([answer(), limit]);
        } catch (error) {
          console.warn(`说不出这一处的样子由谁决定：${error.message}`);
          return null;
        } finally {
          clock.clearTimeout(timer);
        }
      },
      /**
       * 从 `from` 换到 `to` 里的随便哪一份（都是整份文字），动到的是画面上现在看得见的哪几样：编号，照 `from` 数的。
       * 等画面换到该有的那一份才问；没有在跑的、问着的时候画面又换了、等了 TUNE_MS 是 null。不报错。
       */
      touched: (from, to) => tuning(goal, (asker) => asker.touched(from, to)),
      /** 画着 `text` 时页面有什么毛病（runtime 的 PageFlaws）；画的不是它就等一等，说不出来是 null。不报错。 */
      flaws: (text) => tuning(() => text, (asker) => asker.flaws()),
      hand: {
        /** 一直算数的一句（InsideHears 里的 marks、select、follow、skin、listen、point 这些）：现在就说，整页重来以后再说一遍。
         *  `what` 是那句话，或 (shown) => 那句话：编号跟着文字走的给函数，画面换了一份就重算，变了才说。null 是以后不用再说。 */
        set(name, what) {
          if (what === null) return void sets.delete(name);
          sets.set(name, what);
          for (const one of [front, back]) {
            if (one?.say) tell(one, name, make(what, one));
          }
        },
        /** 只说一次，对看得见的那一个；没有是 false。 */
        say(message) {
          if (message.kind === 'patch' || message.kind === 'settle') throw new Error('换内容用 trial、look，不直接对框里说');
          if (!front?.say) return false;
          // 没答就撤下时替它说的那一句，先记下：框当场就答
          if (message.kind === 'ring') front.asks.push({ kind: 'ring', at: null, up: message.up, more: false });
          if (message.kind === 'reveal') front.asks.push({ kind: 'revealed', id: message.id, ok: false });
          speak(front, message);
          return true;
        },
      },
      detach() {
        if (ended) return;
        ended = true;
        stir();
        for (const one of [front, back]) {
          clock.clearTimeout(one?.asked?.timer);
          one?.frame?.close();
          one?.why?.close();
          one?.tune?.close();
        }
        still?.close();
        keyboard.close();
        starter.end();
        page.remove();
        globalThis.window?.removeEventListener(LEAVING, leave);
        globalThis.window?.removeEventListener('pagehide', handOver);
        globalThis.document?.removeEventListener('visibilitychange', hidden);
        unhear?.();
        bound = null;
      },
    };
    const keyboard = page.guard({
      tell: (on) => mine.hand.set('writing', { kind: 'writing', on }),
      stop() {
        off = { reason: 'keyboard', text: file().text };
        turn();
      },
    });
    bound = { turn, detach: mine.detach };
    turn();
    say();
    return mine;
  }

  function hear(event) {
    const next = event.type === 'snapshot' ? fromSnapshot(event, path) : fromEvent(event, path);
    if (!next || next.text === null) return; // 文件没了：画面留着
    const same = next.text === now;
    now = next.text;
    current = { text: now, ...(next.version === undefined ? {} : { version: next.version }) };
    if (same) return;
    bound?.turn();
    for (const listener of [...listeners]) listener(current);
  }

  return {
    capability: {
      attach,
      file: () => current,
      onFile(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    take: (event) => link.take(event).forEach(hear),
    close: () => bound?.detach(),
  };
}
