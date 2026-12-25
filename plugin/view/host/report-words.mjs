// 进诊断报告的错误写成什么，只在这里定。调用处把错误对象交过来，不自己挑字段：
// - 自己抛的照写原话：那是我们自己拼的句子。认的是带错误码的 ArtifactError、ServiceError、BufferError，和 said() 打了记号的；
//   模块回答里标了「没料到」（unexpected）的除外。
// - 别的（浏览器、引擎、模块没料到的）只写错误名、错误码和第一处位置：原话常带着正文。和没接住的错误是同一个函数
//   （index.html 里的 brief）。
// 屏幕上照旧用错误自己的 message，不经过这里。
import { BufferError } from '../../lib/errors.mjs';
import { ArtifactError } from './errors.mjs';
import { ServiceError } from './service.mjs';

const isError = (value) => /^\[object (Error|DOMException)\]$/.test(Object.prototype.toString.call(value));
const ours = (value) => value?.ours === true
  || ([ArtifactError, ServiceError, BufferError].some((kind) => value instanceof kind) && typeof value.code === 'string' && value.unexpected !== true);

/** 要留着以后写进报告的：错误对象原样留着；抛出来的不是错误对象的包一层（报告里不写它，屏幕上照旧是那句话）。 */
export const asError = (value) => (isError(value) ? value : new Error(String(value)));

/** `value` 在报告里的话。传字符串是自己写的固定说法，原样。 */
export function forReport(value) {
  if (typeof value === 'string') return value;
  if (ours(value)) return value.message;
  // Worker 的 error 事件：没有错误对象，message 里是抛出时说的那句话。只留名字和位置。
  if (typeof Event === 'function' && value instanceof Event) {
    const name = /^(?:Uncaught )?([A-Za-z]{0,30}Error)\b/.exec(value.message ?? '')?.[1];
    const place = value.filename ? `${value.filename}:${value.lineno}:${value.colno}` : '';
    return ['加载或运行出错', name, place].filter(Boolean).join(' · ');
  }
  return globalThis.__codaArtifacts?.brief?.(value) ?? '（原话不进报告）';
}

/** 整份要交出去的东西（能转成 JSON 的）：里面留着的错误对象换成上面那句话。 */
export const toReport = (report) => JSON.parse(JSON.stringify(report, (_, value) => (isError(value) ? forReport(value) : value)));
