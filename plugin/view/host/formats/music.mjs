// 音乐（.dawproject 工程和单条录音）的格式说明（各成员见 index.mjs）。工程能剪、挪、调音量和静音；单条录音只听只说。
import { stemOf } from '../../../lib/names.mjs';
import { lanes } from './draw.mjs';

const TYPED = ['.dawproject', '.mp3', '.wav', '.m4a'];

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
 * 样子见 runtime/src/capabilities.ts 的 MusicCode。
 */
export async function musicCode() {
  const [{ index }, { timesOf }, { levelsOf }, { newGrid }, { materialOf }, { hearing, resolve, under }, { clockOf, q, TICK }, { musicPlaces, placeKey, revealed }, { MAX_FIELD }, { compared, versionOf }] = await Promise.all([
    import('../../../lib/music/documents.mjs'), import('../../../lib/music/edit.mjs'), import('../../../lib/music/sheet.mjs'), import('../../../lib/music/grid.mjs'),
    import('../../../lib/timeline/plan.mjs'), import('../../../lib/timeline/places.mjs'), import('../../../lib/timeline/q.mjs'),
    import('../../../lib/formats/music-places.mjs'), import('../../../lib/places.mjs'), import('../../../lib/music/compare.mjs'),
  ]);
  const follow = (place, before, after) => musicPlaces.follow(place, { path: 'timeline', before: before.get('timeline') ?? null, after: after.get('timeline') ?? null, documents: { before, after } }).location;
  return Object.freeze({ TICK, q, clockOf, index, grid: newGrid, levels: levelsOf, timesOf, materialOf, resolve, under, placeKey, most: MAX_FIELD, reveal: revealed, hearing, follow, compared: (was, now) => compared(versionOf(was), versionOf(now)) });
}

export const music = Object.freeze({
  name: 'music',
  extensions: TYPED,
  typed: TYPED,
  editor: { page: './editor-music/index.html', workers: null, global: 'codaMusic' },
  capabilities: ['tracks', 'comments', 'history', 'focus'],
  icon: 'M9 18V5l11-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM20 16a3 3 0 11-6 0 3 3 0 016 0z',
  words: { file: '音乐', one: '这份音乐' },
  home: { label: '音乐', look: 'rows', untitled: true, art: lanes },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '音乐',
  titleOf: () => undefined,
  conflictNotice: () => '音乐在外面换过，已经换成新的',
  async connect({ id, session, link, comments, history, reportAs }) {
    const [{ connectTracks }, { placedComments }, code] = await Promise.all([import('../capabilities/tracks.mjs'), import('../capabilities/text-comments.mjs'), musicCode()]);
    const tracks = connectTracks({ id, session, link, report: reportAs('tracks') });
    return {
      tracks: { ...tracks, capability: { ...tracks.capability, code } },
      history: { ...history, take: undefined, close: undefined }, // 这两样的事件和关闭
      comments: { ...comments, capability: placedComments(comments.capability, musicAnchors), take: undefined, close: undefined }, // 仍由原来那一份管
    };
  },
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
