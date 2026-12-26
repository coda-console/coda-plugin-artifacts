// 长得像的几张卡片：删一张、插一张（编号顺延）、对调、改字、恢复之后，批注还指着原来那一张，或者明说没了（见 support/html-near-rounds.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { rounds } from './support/html-near-rounds.mjs';
import { quicken } from './support/rounds.mjs';

const { HTML_STRESS_ROUNDS = 20, HTML_STRESS_SEED = 1 } = process.env;

test(`随机 ${HTML_STRESS_ROUNDS} 轮：长得像的隔壁`, { timeout: 120_000 + HTML_STRESS_ROUNDS * 1000 }, async () => {
  quicken(30);
  const { rounds: count, failed } = await rounds(Number(HTML_STRESS_SEED), (done) => done < HTML_STRESS_ROUNDS);
  assert.deepEqual(failed.slice(0, 5).map(({ seed, log, problems }) => ({ seed, log, problems })), [], `${count} 轮里 ${failed.length} 轮指到了别的上`);
});
