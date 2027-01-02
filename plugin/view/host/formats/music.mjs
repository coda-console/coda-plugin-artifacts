// 音乐（.dawproject 工程和单条录音）的格式说明（各成员见 index.mjs）。工程能剪、挪、调音量和静音；单条录音只听只说。
import { stemOf } from '../../../lib/names.mjs';
import { lanes } from './draw.mjs';

const TYPED = ['.dawproject', '.mp3', '.wav', '.m4a'];

// 面板上音乐自己的话（各项的用处见 markdown.mjs）。
const PANEL_WORDS = Object.freeze({
  gone: '要动的那条轨已经不在了',
  unreadable: (list) => `有几步收不了：${list.map(({ reason }) => reason).join('；')}`,
  unfit: ([{ reason }, ...more]) => `${reason}${more.length > 0 ? `。另外还有 ${more.length} 步也收不了` : ''}`,
  notReady: '现在还不能写进工程',
  lagging: '工程的同步没跟上，请稍后再点一次',
  stale: '工程刚变了，效果已经重算，再听一遍',
  offline: '不确定写进去没有',
  locked: '要动的那条轨改不了，这次什么都没写',
  refused: '工程没收下这次改动，什么都没写',
  recomputed: '工程变了，效果已按现在的重算',
  unsaved: '还有没存好的改动',
  unread: '采纳之前的样子还没读到，正在重试',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
  cut: '这个方案里剪掉了',
  unfetched: '方案照的那一版还没读到，正在重试',
});

/**
 * 批注的位置和编辑器手里那一串的换算：整首是空串，别的就是位置那一段 JSON 本身（样子见 lib/timeline/README.md「一处」，
 * 另带 `hear` 说的时候怎么听着的、`words` 当时叫什么，两样都不参与是不是同一处）。
 */
export const musicAnchors = Object.freeze({
  shown: (location) => (typeof location?.src === 'string' ? JSON.stringify(location) : ''),
  stored: (anchor) => (anchor === '' ? { whole: true } : JSON.parse(anchor)),
});

/**
 * 编排、位置、拍和秒怎么算，和模块用的是同一份，从这里交给编辑器：编辑器的源码在 vendor/，引不到 lib/。
 * 样子见 runtime/src/capabilities.ts 的 MusicCode。`file` 是文件名：方案里的整行地址照它认。
 */
export async function musicCode(file = '') {
  const [{ versionsOf, settleOn }, { dialItems }, { index }, { isSingle, timesOf }, { asksOn }, { levelsOf }, { newGrid }, { materialOf }, { hearing, resolve, under }, { clockOf, q, TICK }, { musicPlaces, placeKey, revealed }, { MAX_FIELD }, { compared, versionOf }] = await Promise.all([
    import('../../../lib/music/asked.mjs'), import('../../../lib/music/dials.mjs'), import('../../../lib/music/documents.mjs'), import('../../../lib/music/edit.mjs'), import('../../../lib/music/useful.mjs'), import('../../../lib/music/sheet.mjs'), import('../../../lib/music/grid.mjs'),
    import('../../../lib/timeline/plan.mjs'), import('../../../lib/timeline/places.mjs'), import('../../../lib/timeline/q.mjs'),
    import('../../../lib/formats/music-places.mjs'), import('../../../lib/places.mjs'), import('../../../lib/music/compare.mjs'),
  ]);
  const follow = (place, before, after) => musicPlaces.follow(place, { path: 'timeline', before: before.get('timeline') ?? null, after: after.get('timeline') ?? null, documents: { before, after } }).location;
  return Object.freeze({ TICK, q, clockOf, index, grid: newGrid, levels: levelsOf, timesOf, materialOf, resolve, under, placeKey, most: MAX_FIELD, reveal: revealed, hearing, follow, compared: (was, now) => compared(versionOf(was), versionOf(now)),
    asked: Object.freeze({ versions: versionsOf, settle: (given) => settleOn({ file, ...given }) }), dialItems, single: isSingle, asksOn });
}

/** 接上一份音乐。`given`：测试换掉两样能力的连接、Worker 和钟。 */
export async function connectMusic({ id, path, session, link, comments, history, reportAs }, given = {}) {
  const [{ connectTracks }, { connectProposals }, { placedComments }, { musicKit }, { PANEL_APPLY, sameEffect }, code] = await Promise.all([
    import('../capabilities/tracks.mjs'), import('../capabilities/proposals.mjs'), import('../capabilities/text-comments.mjs'), import('../../../lib/proposal/kits/music.mjs'), import('../../../lib/music/asked.mjs'), musicCode(path),
  ]);
  const tracks = connectTracks({ id, session, link, report: reportAs('tracks'), ...given.tracks });
  const { stack } = tracks;
  // 回到旧版本也算一步里的事：带着这一页那一栈的名字，做成了重问下一步撤什么。
  history.more = { stack };
  const placed = placedComments(comments.capability, musicAnchors);
  const format = { kit: musicKit, apply: PANEL_APPLY, isGone: (message) => message.startsWith('没有轨 '), words: PANEL_WORDS };
  const proposals = connectProposals({ id, session, link, format, comments: placed, more: { stack }, ...given.proposals });
  /** 做成了：下一步撤什么跟着变。 */
  const counted = (run) => async (...args) => {
    const answer = await run(...args);
    tracks.again();
    return answer;
  };
  // 轨在前：改动先进画面，面板才听说有了新的一版。
  return {
    tracks: { ...tracks, capability: { ...tracks.capability, code, words: PANEL_WORDS } },
    // 步的编号、次序号跟着别人的改动变：是不是同一回事照做了什么比，不逐份文档比。
    proposals: { ...proposals, capability: { ...proposals.capability, commit: counted(proposals.capability.commit), asSeen: async (...seen) => sameEffect(...seen) } },
    history: { ...history, capability: { ...history.capability, restore: counted(history.capability.restore) }, take: undefined, close: undefined }, // 这两样的事件和关闭
    comments: { ...comments, capability: placed, take: undefined, close: undefined }, // 仍由原来那一份管
  };
}

export const music = Object.freeze({
  name: 'music',
  extensions: TYPED,
  typed: TYPED,
  editor: { page: './editor-music/index.html', workers: null, global: 'codaMusic' },
  capabilities: ['tracks', 'comments', 'history', 'proposals', 'focus'],
  icon: 'M9 18V5l11-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM20 16a3 3 0 11-6 0 3 3 0 016 0z',
  words: { file: '音乐', one: '这份音乐' },
  home: { label: '音乐', look: 'rows', untitled: true, art: lanes },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '音乐',
  titleOf: () => undefined,
  conflictNotice: () => '音乐在外面换过，已经换成新的',
  connect: (context) => connectMusic(context),
  inspect: ({ path, documents }) => ({ music: { name: path, tracks: documents.filter((doc) => doc.path.startsWith('tracks/')).length } }),
  rendered: {
    id: 'music-rendered', label: '画面', empty: '还没有打开音乐',
    look({ music: opened }) {
      if (!opened) return null;
      const box = document.querySelector('#root canvas')?.getBoundingClientRect();
      const ok = Boolean(box && box.width > 0 && box.height > 0);
      return { ok, detail: `${opened.name}：打开时 ${opened.tracks} 条轨，${ok ? `画在 ${Math.round(box.width)}×${Math.round(box.height)} 里` : '画布没有出来'}` };
    },
  },
});
