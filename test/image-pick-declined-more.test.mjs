// 人说过先不下点选：0.3.7 圈一块费时的几份单测原样再跑一遍（support/pick-declined.mjs）。
import { declined } from './support/pick-declined.mjs';

await declined('image-area-follow', 'image-area-mend', 'image-area-steps', 'image-area-random');
