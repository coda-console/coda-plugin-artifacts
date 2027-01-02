// 音乐词表里的全部编号，「给我几颗旋钮」在内。
import { musicFormat } from '../../plugin/lib/formats/music.mjs';

export const ASKED = ['dials', ...musicFormat.asks.all.map(({ id }) => id)];
