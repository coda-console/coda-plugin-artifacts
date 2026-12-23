// 文本状态目录样本（test/fixtures/state-text-full/）的读法：生成脚本和测试用同一份，读出来的整个对得上才算读得一字不差。
import { TEXT_PATH } from '../../plugin/lib/formats/markdown.mjs';

export const SAMPLE_FILE = 'notes.md';

/** 经视图的路由读出版本列表、每一版的全文和哈希、每个版本和它前一条比的两份文档。`svc(method, path, body)` 回答 JSON 体。 */
export async function readText(svc, id) {
  const listed = await svc('POST', `/files/${id}/history`, { session: 's1', scope: 'all' });
  const out = { current: listed.current, versions: listed.versions, each: {}, diffs: {} };
  for (let version = 1; version <= listed.current; version += 1) {
    const one = await svc('GET', `/files/${id}/history/${version}`);
    out.each[version] = { text: one.documents[TEXT_PATH].text, hash: one.hashes[TEXT_PATH] };
    out.diffs[version] = await svc('POST', `/files/${id}/history/diff`, { version, path: TEXT_PATH });
  }
  return out;
}
