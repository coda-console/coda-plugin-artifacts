// 人说过先不下点选：0.3.7 圈一块的几份单测原样再跑一遍，一个字不差（support/pick-declined.mjs）。费时的几份在 image-pick-declined-more。
import { declined } from './support/pick-declined.mjs';

await declined('image-area', 'image-area-about', 'image-area-draw', 'image-area-in', 'image-area-keep', 'image-area-page', 'image-area-page-hand');
