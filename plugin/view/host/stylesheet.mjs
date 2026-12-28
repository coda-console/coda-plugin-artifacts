// 编辑器样式表的开关和载入。
import { said } from './errors.mjs';

/**
 * 开关一张样式表。载入了的改样式表对象上的 media：改 `<link>` 的 media 属性，WebKit 会重新处理那个 link，过几百毫秒才生效，
 * 换文件时编辑器就在没有样式时挂上了（滚到某一处、回到上次那一处都落空）。还没载入的没有样式表对象，只能改属性。
 */
export function showStyle(style, on) {
  const media = on ? 'all' : 'not all';
  if (style.sheet) style.sheet.media.mediaText = media;
  else style.media = media;
}

/** 等样式表载入完：编辑器要在有样式时挂上。没取到就抛错；迟迟不来的照旧往下走。 */
export const styled = (style, limit = 10_000) => new Promise((done, failed) => {
  const timer = setTimeout(done, limit);
  const end = (then) => () => {
    clearTimeout(timer);
    then();
  };
  style.addEventListener('load', end(done), { once: true });
  style.addEventListener('error', end(() => failed(said(`编辑器样式载入失败：${style.href}`))), { once: true });
});
