// 传输测试：只在诊断面板点「传输测试」时载入、跑（shell.mjs 动态 import），自动诊断和正常启动都不跑。
// 量平台把插件服务的回答交给页面的时序（docs/coda-issues/7-mac-stream-large-write-tail-held.md）：几种情况同时向模块的 transport 服务
// （lib/transport.mjs）发请求，每种最多等 LIMIT_MS，记下回答头到达的时间、前 TRACE_CHUNKS 块各自的到达时间和累计字节数、整个载荷到齐的时间；
// 没到齐就记「40 秒内没到齐」和停住时的字节数。时间都从这一项发出请求算起（毫秒）。
// 「到齐」：流是载荷那一行（{"type":"payload"}）整行收到了；一次答完的 JSON 要 2xx、正文读完、长度对得上、解析得出载荷。到齐就断开，不再等。
// 回答不是 2xx、或 JSON 载荷不完整：照样记下状态码、已收字节和时序，标成失败（failed），不算到齐。
import { forReport } from './report-words.mjs';
import { SERVICE } from './service.mjs';

export const LIMIT_MS = 40_000;
const TRACE_CHUNKS = 30;
const KB = 1024;

/**
 * 几种情况。b 和 d 只差大块后面那个冲刷块（ping）：b 跟、d 不跟，事件流现在的写法是 b；d 用来定冲刷块要不要留。
 * - a：开头就是一块大的（约 96 KB），之后每 10 秒一个心跳：区分「靠下一块放出」（10 秒）和「平台计时器」（别的时间，如 30 秒）。
 * - b：开头一个小 ping，1 秒后一块大的（约 96 KB），随后按事件流同样的调度补一个冲刷块，之后什么都不发。
 * - c：一次答完的 JSON GET，正文约 200 KB，压不小。
 * - d：开头一个小 ping，1 秒后一块大的（约 96 KB），不跟冲刷块，之后什么都不发。
 * - control：开头一块小的（约 1 KB），之后什么都不发。
 */
export const CASES = [
  { id: 'a', label: 'a. 开头一块大的（96 KB），心跳 10 秒', path: `transport/stream?first=${96 * KB}&heartbeat=10000` },
  { id: 'b', label: 'b. 开头小 ping，1 秒后一块大的（96 KB），紧跟冲刷块', path: `transport/stream?first=0&big=${96 * KB}&after=1000&flush=1` },
  { id: 'c', label: 'c. 一次答完的 JSON GET（200 KB）', path: `transport/json?bytes=${200 * KB}`, json: 200 * KB },
  { id: 'd', label: 'd. 开头小 ping，1 秒后一块大的（96 KB），不跟冲刷块', path: `transport/stream?first=0&big=${96 * KB}&after=1000` },
  { id: 'control', label: '对照：开头一块小的（1 KB）', path: `transport/stream?first=${KB}` },
];

/** JSON 正文里的 data；解析不了是 undefined。 */
const dataOf = (text) => {
  try {
    return JSON.parse(text).data;
  } catch {
    return undefined;
  }
};

/** 跑一种情况，回答它的记录。 */
async function runCase(one, { limitMs, now }) {
  const record = { id: one.id, label: one.label, path: one.path, headersMs: null, status: null, chunks: [], count: 0, bytes: 0, payloadMs: null, endedMs: null, error: null, failed: false };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error(`${limitMs / 1000} 秒内没到齐`)), limitMs);
  const start = now();
  const since = () => Math.round(now() - start);
  try {
    const response = await fetch(SERVICE + one.path, { signal: abort.signal });
    record.headersMs = since();
    record.status = response.status;
    if (!response.ok) {
      record.failed = true;
      record.error = `HTTP ${response.status}`;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        record.endedMs = since();
        break;
      }
      record.count += 1;
      record.bytes += value.byteLength;
      if (record.chunks.length < TRACE_CHUNKS) record.chunks.push({ ms: since(), bytes: record.bytes });
      if (one.json || !response.ok) {
        if (one.json) text += decoder.decode(value, { stream: true });
        continue;
      }
      const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
      rest = lines.pop();
      if (lines.some((line) => line.startsWith('{"type":"payload"'))) {
        record.payloadMs = since();
        break;
      }
    }
    if (response.ok && one.json) {
      if (record.bytes === one.json && typeof dataOf(text + decoder.decode()) === 'string') record.payloadMs = record.endedMs;
      else {
        record.failed = true;
        record.error = `JSON 载荷不完整：收到 ${record.bytes} 字节，应为 ${one.json}`;
      }
    }
  } catch (error) {
    if (!record.failed) record.error = abort.signal.aborted ? `${limitMs / 1000} 秒内没到齐` : forReport(error);
  } finally {
    clearTimeout(timer);
    abort.abort(); // 到齐了：断开，模块停掉这条流
  }
  return record;
}

/** 几种情况同时跑，回答 { limitMs, cases }。`now` 只给测试用。 */
export async function runTransport({ limitMs = LIMIT_MS, now = () => performance.now() } = {}) {
  return { limitMs, cases: await Promise.all(CASES.map((one) => runCase(one, { limitMs, now }))) };
}

const size = (bytes) => (bytes >= KB ? `${(bytes / KB).toFixed(1)} KB` : `${bytes} 字节`);

/** 结果 → 面板和报告里的条目（每种一条，只量不判定，都是记录；回答失败（非 2xx、载荷不完整）的标成不通过）。 */
export function transportChecks({ limitMs, cases }) {
  return cases.map((one) => {
    const head = one.payloadMs !== null ? `载荷 ${one.payloadMs} 毫秒到齐`
      : one.failed ? `失败，不算到齐：${one.error}；收到 ${size(one.bytes)}`
        : `${limitMs / 1000} 秒内没到齐：停在 ${size(one.bytes)}${one.error && !one.error.includes('没到齐') ? `（${one.error}）` : ''}`;
    return {
      id: `transport-${one.id}`,
      label: one.label,
      status: one.failed ? 'fail' : 'info',
      detail: [
        `${head}；回答头 ${one.headersMs ?? '没到'}${one.headersMs === null ? '' : ' 毫秒'}（HTTP ${one.status ?? '无'}）；共 ${one.count} 块，${size(one.bytes)}`,
        `各块（到达毫秒：累计字节）：${one.chunks.map((chunk) => `${chunk.ms}：${chunk.bytes}`).join('，') || '没有'}`,
      ].join('\n'),
    };
  });
}
