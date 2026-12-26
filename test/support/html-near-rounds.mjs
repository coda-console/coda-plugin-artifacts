// 网页里一排长得像的几张卡片：删掉一张、插一张（编号顺着往后排）、对调两张、改几个字、恢复旧版本，由助手整份重写或外面直接改文件来做。
// 每一步之后核对：批注（存下的）和写了一半的话，指着的还是原来那一张，或者明说没了（「可能是」只记数，不算错）。
// 哪一张是哪一张看账：每张有一个别处没有的名字，一直不变。
// 多跑：node test/support/html-near-rounds.mjs <起始种子> <秒数> [等待缩短几倍]
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pageTools } from '../../plugin/view/host/capabilities/page-comments.mjs';
import { TEXT_KIND } from '../../plugin/lib/protocols.mjs';
import { baselineEnv } from './baseline.mjs';
import { rng, roundsCli, runRounds } from './rounds.mjs';
import { tagsOf } from './html-stress-page.mjs';

const FILE = 'a.html';
const NAMES = ['个人版', '学生版', '团队版', '企业版', '旗舰版', '试用版', '教育版', '家庭版'];
const card = ({ name, price }, n) => `<section class="plan" id="plan-${n + 1}">\n<h3 class="name-${n + 1}">${name}</h3>\n<p>每月 ${price} 元，随时能退，适合刚开始用的人。</p>\n<button>立即购买</button>\n</section>\n`;
const render = (cards) => `<!doctype html>\n<meta charset="utf-8">\n<title>价格</title>\n<h1>选一个合适的</h1>\n${cards.map(card).join('')}<footer>有问题找客服。</footer>\n`;
const TAGS = 4; // 一张里几个开始标签
const FIRST = tagsOf(render([])).length - 1; // 第一张之前有几个
/** 第几个开始标签 → [哪一张, 里面的第几样]；不在卡片里的是 null。 */
const placeOf = (cards, n) => (n >= FIRST && n < FIRST + cards.length * TAGS ? [cards[Math.floor((n - FIRST) / TAGS)].name, (n - FIRST) % TAGS] : null);

export async function round(t, seed) {
  const { random, chance, pick } = rng(seed);
  const [log, problems, tags] = [[], [], new Set()];
  const env = await baselineEnv(t, { open: false });
  const at = join(env.workspace, FILE);
  let cards = NAMES.slice(0, 3 + random(3)).map((name, n) => ({ name, price: 10 + 10 * n }));
  await writeFile(at, render(cards));
  const { id } = await env.buffer.open({ session: 's1', path: FILE });
  const version = async () => (await env.buffer.snapshot(id)).version;
  const book = new Map([[await version(), cards]]);
  const marks = []; // { name, part, anchor（写了一半的） | id（存下的） }
  for (let k = 0; k < 3; k += 1) {
    const one = random(cards.length);
    const part = random(TAGS);
    const n = FIRST + one * TAGS + part;
    const text = render(cards);
    const anchor = pageTools.anchor(text, { n, tag: tagsOf(text)[n].tag, wide: 390, size: [300, 40] });
    const mark = { name: cards[one].name, part };
    if (k === 0) mark.anchor = anchor;
    else mark.id = (await env.comments.create(id, { anchor: '', label: '卡片', location: JSON.parse(anchor), text: `说的是${mark.name}` })).id;
    marks.push(mark);
    log.push(`${k === 0 ? '写了一半的' : '批注'}在「${mark.name}」第 ${part} 样`);
  }
  for (let step = 0; step < 4 && problems.length === 0; step += 1) {
    const before = render(cards);
    let next = cards;
    const how = pick(['删', '删', '插', '插', '对调', '改字', '恢复', '恢复']);
    const free = NAMES.filter((name) => ![...book.values()].flat().some((one) => one.name === name));
    if (how === '删' && cards.length > 1) next = cards.toSpliced(random(cards.length), 1);
    if (how === '插' && free.length > 0) next = cards.toSpliced(random(cards.length + 1), 0, { name: free[0], price: 10 + random(90) });
    if (how === '对调' && cards.length > 1) next = ((k) => cards.toSpliced(k, 2, cards[k + 1], cards[k]))(random(cards.length - 1));
    if (how === '改字') next = ((k) => cards.with(k, { ...cards[k], price: 100 + random(900) }))(random(cards.length));
    const to = pick([...book.keys()]);
    if (how === '恢复') next = book.get(to);
    if (render(next) === before) continue;
    const by = how === '恢复' ? '助手' : pick(['助手', '外面']);
    log.push(`${by}${how}：${next.map(({ name }) => name).join('、')}`);
    if (how === '恢复') await env.call('restore', { file: FILE, version: to, current: await version() });
    else if (by === '助手') {
      const { hash } = await env.mock.invoke(TEXT_KIND, 'read', { file: FILE }, 's1');
      await env.mock.invoke(TEXT_KIND, 'write', { file: FILE, content: render(next), hash }, 's1');
    } else {
      await env.buffer.flush(id); // 别的程序看不到还没落盘的字：照磁盘上那份改
      await writeFile(`${at}.new`, render(next));
      await rename(`${at}.new`, at);
      await env.buffer.snapshot(id, { checkDisk: true });
    }
    cards = next;
    book.set(await version(), cards);
    const text = render(cards);
    const { threads } = await env.comments.list(id);
    for (const mark of marks) {
      if (mark.anchor) mark.anchor = pageTools.follow(mark.anchor, before, text);
      const { sure, at: place } = pageTools.target(text, mark.anchor ?? JSON.stringify(threads.find((one) => one.id === mark.id).location));
      const hit = place && placeOf(cards, place.n);
      if (place && (hit?.[0] !== mark.name || hit[1] !== mark.part)) {
        if (sure === 'guess') tags.add(`${how}：可能是（指错了）`);
        else problems.push(`${mark.anchor ? '写了一半的' : '批注'}在「${mark.name}」第 ${mark.part} 样，${sure === 'exact' ? '准的' : '多半是'}：${hit ? `「${hit[0]}」第 ${hit[1]} 样` : '卡片外面'}`);
      } else tags.add(`${how}：${place ? '对' : cards.some(({ name }) => name === mark.name) ? '还在，说没了' : '没了，说没了'}`);
    }
  }
  return { problems, log, tags: [...tags] };
}

export const rounds = (seed, more, done) => runRounds(round, seed, more, done);

await roundsCli(import.meta.url, round);
