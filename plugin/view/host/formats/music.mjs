// 音乐（.dawproject 工程和单条录音）的格式说明（各成员见 index.mjs）。这一版只看不改。
import { stemOf } from '../../../lib/names.mjs';

const TYPED = ['.dawproject', '.mp3', '.wav', '.m4a'];

/**
 * 编排、位置、拍和秒怎么算，和模块用的是同一份，从这里交给编辑器：编辑器的源码在 vendor/，引不到 lib/。
 * 样子见 runtime/src/capabilities.ts 的 MusicCode。
 */
export async function musicCode() {
  const [{ index }, { levelsOf }, { materialOf }, { hearing, resolve, reveal }, { clockOf, q, TICK }] = await Promise.all([
    import('../../../lib/music/documents.mjs'), import('../../../lib/music/sheet.mjs'),
    import('../../../lib/timeline/plan.mjs'), import('../../../lib/timeline/places.mjs'), import('../../../lib/timeline/q.mjs'),
  ]);
  return Object.freeze({ TICK, q, clockOf, index, levels: levelsOf, materialOf, resolve, reveal, hearing });
}

export const music = Object.freeze({
  name: 'music',
  extensions: TYPED,
  typed: TYPED,
  viewOnly: true,
  editor: { page: './editor-music/index.html', workers: null, global: 'codaMusic' },
  capabilities: ['tracks'],
  icon: 'M9 18V5l11-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM20 16a3 3 0 11-6 0 3 3 0 016 0z',
  words: { file: '音乐', one: '这份音乐' },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '音乐',
  titleOf: () => undefined,
  conflictNotice: () => '音乐在外面换过，已经换成新的',
  async connect({ id, session, link, unsent, reportAs }) {
    const [{ connectTracks }, code] = await Promise.all([import('../capabilities/tracks.mjs'), musicCode()]);
    const tracks = connectTracks({ id, session, link, unsent, report: reportAs('tracks') });
    return { tracks: { ...tracks, capability: { ...tracks.capability, code } } };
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
