// 文档的随机测试：人打字、助手写入、外部改文件、断线重连、丢回答、撤销重做、选冲突、写批注、恢复版本随机排在一起，静下来之后核对
// 三处的字一样、谁的字都有交代、撤销只退自己的、批注还指着原来那段、冲突选得完也不写进文件。场地和各条规则在 support/markdown-world.mjs。
//
// 平时跑固定的几十轮；大批量跑：MARKDOWN_SEEDS=1001-3000 MARKDOWN_STEPS=60 node --test test/markdown-random.test.mjs（可以分几份同时跑）。
// 出错时已经缩到最短，信息里有种子和经过。掺着面板采纳的另跑一组，种子用 MARKDOWN_ADOPT_SEEDS 换；采纳的回答会丢的再一组，
// 用 MARKDOWN_UNSURE_SEEDS 换；专门往人打的字中间插字的一组用 MARKDOWN_INSIDE_SEEDS。
import test from 'node:test';
import assert from 'node:assert/strict';
import { textHunks } from '../plugin/lib/text/diff.mjs';
import { check, ownership } from './support/markdown-world.mjs';

const range = (text) => text.split('-').map(Number);
const [from, to] = range(process.env.MARKDOWN_SEEDS ?? '1-60');
const steps = Number(process.env.MARKDOWN_STEPS ?? 60);

test(`随机 ${from}–${to}，每轮 ${steps} 步`, async (t) => {
  const total = { marks: 0, threads: 0, conflicts: 0, twinned: 0, guessed: 0, untouched: 0, lost: 0, removed: 0, presses: 0 };
  for (let seed = from; seed <= to; seed += 1) {
    const ran = await check(seed, steps);
    for (const key of Object.keys(total)) total[key] += ran[key];
  }
  t.diagnostic(`打进去 ${total.marks} 处字，${total.threads} 条批注，${total.conflicts} 处字进过冲突；没人碰过的引文核对了 ${total.untouched} 次，别处整份换过之后脱锚 ${total.lost} 条、认到一字不差的另一句上 ${total.twinned} 次、标着「可能是」指到了别处 ${total.guessed} 次；只有别处去掉过的字 ${total.removed} 处；按钮和按键对过 ${total.presses} 下`);
  assert.ok(total.guessed <= 2 + total.untouched / 50, `猜错的多了：${total.guessed} / ${total.untouched}`);
  assert.ok(total.marks > 0 && (to - from < 20 || (total.threads > 0 && total.conflicts > 0)), '各种情形都走到了');
});

const [first, last] = range(process.env.MARKDOWN_ADOPT_SEEDS ?? '1-30');

test(`随机 ${first}–${last}，掺着面板采纳`, async (t) => {
  const total = { adopted: 0, landed: 0, presses: 0 };
  for (let seed = first; seed <= last; seed += 1) {
    const ran = await check(seed, steps, { adopt: true });
    for (const key of Object.keys(total)) total[key] += ran[key];
  }
  t.diagnostic(`采纳写成 ${total.adopted} 次，当作人的一步套进编辑器 ${total.landed} 次；按钮和按键对过 ${total.presses} 下`);
  assert.ok((total.landed > 0 && total.presses > 0) || last - first < 10, '采纳走到了');
});

const [begin, end] = range(process.env.MARKDOWN_UNSURE_SEEDS ?? '1-30');

test(`随机 ${begin}–${end}，采纳的回答有时丢了`, async (t) => {
  const total = { adopted: 0, filled: 0, voided: 0, presses: 0 };
  for (let seed = begin; seed <= end; seed += 1) {
    const ran = await check(seed, steps, { adopt: true, unsure: true });
    for (const key of Object.keys(total)) total[key] += ran[key];
  }
  t.diagnostic(`采纳写成 ${total.adopted} 次；回答丢了的里面补上撤销那一步 ${total.filled} 次、作废 ${total.voided} 次；按钮和按键对过 ${total.presses} 下`);
  assert.ok((total.filled > 0 && total.voided > 0 && total.presses > 0) || end - begin < 10, '两种收场都走到了');
});

const [lowest, highest] = range(process.env.MARKDOWN_INSIDE_SEEDS ?? '1-30');

test(`随机 ${lowest}–${highest}，别处往人打的字中间插字（掺着面板采纳）`, async (t) => {
  const total = { guarded: 0, presses: 0 };
  for (let seed = lowest; seed <= highest; seed += 1) {
    const ran = await check(seed, steps, { inside: true, adopt: seed % 2 === 0 });
    for (const key of Object.keys(total)) total[key] += ran[key];
  }
  t.diagnostic(`撤销、重做时核对过写过字的行 ${total.guarded} 行次；按钮和按键对过 ${total.presses} 下`);
  assert.ok((total.guarded > 0 && total.presses > 0) || highest - lowest < 10, '写进人打的字里走到了');
});

// 出过错的种子：采纳那一步按字退回时改动过还等着重做的几步（全撤掉再全重做对不上）、别处的插入按字比时劈开了成对的括号
// （撤销剩半截），断线没存上的锚没再存（27757）、删到只剩一行的文件换行写法变了（22558）、整份恢复后批注指到另一句一样的话上（5573、
// 24907）、别处改写人的一行时撤销抽走几个字（21022、225），以及场地里连着打字打到文件外头、打进表情中间，
// 采纳前后都有的字被当成撤销退掉了（750757）、一个换行也不剩时采纳写错了换行（1300290）、按字重做少放回一个换行（8140942）、按字退时把紧挨着等着重做的回车也算冻住了（8141879）、
// 改了一处又加一行的采纳按字退过之后重做放不回（9400034、9700070、9700355）。
test('随机采纳的回归种子', async () => {
  await check(1700242, 60); // 不掺采纳：一样的话说不准是哪句时，批注退而挂到了改过几个字的另一句上
  for (const seed of [30, 114, 220, 225, 1040, 1278, 1645, 1671, 2586, 3338, 3840, 4486, 4645, 4874, 5027, 5573, 21022, 21058, 22558, 24907, 25109, 27757, 28146, 750757, 1300290, 8140942, 8141879, 9400034, 9700070, 9700355]) await check(seed, 60, { adopt: true });
  for (const seed of [342, 733907, 801472]) await check(seed, 60); // 整份恢复：引文那行认错、认不出；助手换掉引文前面那个字，锚认到另一句上
  await check(9200180, 60); // 重连时拿早先问的批注列表当成了最新的：页面标着那处，存着的锚却认不出来
  await check(8100505, 60); // 外部把引文连同旁边的字整段换过，还没核对就发出：批注引了人没选过的字
});

// 回答丢了的那一组出过错的：挪位置时放回的占位步子没记着、记的那几段落在正文外头、按字退回时改动过还等着重做的几步，
// 以及账本没把迟到的那次采纳去掉的字记上、换过先后的字被当成撤销退掉了（1303288）；锚换了之后没人再核对（1302552）。
test('随机采纳回答丢了的回归种子', async () => {
  for (const seed of [48, 114, 218, 244, 311, 375, 381, 413, 547, 581, 797, 847, 869, 1018, 1132, 1308, 1614, 1954, 6805, 1302552, 1303288]) await check(seed, 60, { adopt: true, unsure: true });
});

// 又采纳、又往人打的字中间插字的：恢复旧版本带回来一模一样的一份时，按字退到了另一份上（1074、1117、1484）；
// 场地把采纳写的字也当成要护着的（1283、3418）；按字退过之后重做放不回（9400152）。
test('随机采纳又插字的回归种子', async () => {
  for (const seed of [1074, 1117, 1283, 1484, 3418, 9400152]) await check(seed, 60, { adopt: true, inside: true });
});

test('场地自己的账：采纳写的字按位置认，人在别处打的一模一样的字还算人的，别处往里写要护着', () => {
  let text = '一「四十」\n二「」\n';
  const { note, owners, guarded } = ownership(text.length);
  const step = (next, by) => {
    note({ mine: true, ...by, hunks: textHunks(text, next), before: text, after: next });
    text = next;
  };
  const whose = (row) => owners().split('').slice(text.indexOf(row) + 2).join('').slice(0, 3);
  step('一「甲乙丙」\n二「」\n', { applied: true });
  step('一「甲乙丙」\n二「甲乙丙」\n');
  assert.deepEqual([whose('一'), whose('二')], ['qqq', 'hhh']);
  step('一「甲乙丙」\n二「」\n');
  // 采纳那一份正撤着（它的字不在正文里），人那一份撤回来：不归采纳。
  step('一「四十」\n二「」\n', { undoing: true });
  step('一「四十」\n二「甲乙丙」\n', { undoing: true });
  assert.equal(whose('二'), 'hhh');
  step('一「甲乙丙」\n二「甲乙丙」\n', { undoing: true });
  assert.deepEqual([whose('一'), whose('二')], ['qqq', 'hhh']);
  // 采纳那一份撤掉、重做回来，还是采纳的。
  step('一「四十」\n二「甲乙丙」\n', { undoing: true });
  step('一「甲乙丙」\n二「甲乙丙」\n', { undoing: true });
  assert.deepEqual([whose('一'), whose('二')], ['qqq', 'hhh']);
  step('一「甲乙丙」\n二「甲«e1»乙丙」\n', { mine: false });
  assert.deepEqual([...guarded], ['甲«e1»乙丙']);
});
