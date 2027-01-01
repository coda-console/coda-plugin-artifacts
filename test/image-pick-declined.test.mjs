// 人说过先不下点选：0.3.7 圈一块里真的点过画面的两份单测原样再跑一遍，一个字不差（support/pick-declined.mjs）。别的几份不点画面，或者自带认的，走不到这道门。
import { declined } from './support/pick-declined.mjs';

await declined({ 'image-area-page-hand': 80, 'image-area-random': 60 });
