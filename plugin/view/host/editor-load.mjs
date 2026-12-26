// 按编辑器的入口页（它的 HTML）加载样式表和 <script type="module">，等它们都载入完。
// `entry`：入口页的地址；`html`：它的内容；`onStyle(link)`：样式表插进来之前交给调用方（要不要生效由它定）。
import { said } from './errors.mjs';
import { styled } from './stylesheet.mjs';

export async function loadEditor(entry, html, onStyle = () => {}) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const loaded = [];
  for (const link of parsed.querySelectorAll('link[rel="stylesheet"][href]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.crossOrigin = '';
    style.href = new URL(link.getAttribute('href'), entry).href;
    onStyle(style);
    loaded.push(styled(style));
    document.head.append(style);
  }
  for (const script of parsed.querySelectorAll('script[type="module"][src]')) {
    const module = document.createElement('script');
    module.type = 'module';
    module.crossOrigin = '';
    module.src = new URL(script.getAttribute('src'), entry).href;
    loaded.push(new Promise((done, failed) => {
      module.onload = done;
      module.onerror = () => failed(said(`编辑器脚本载入失败：${module.src}`));
    }));
    document.head.append(module);
  }
  await Promise.all(loaded);
}
