// 真的图片适配器走成品格式那一套随机（test/support/derived-rounds.mjs，核对的几条写在那里）：真的 PNG、JPG，真的解码、合成、存回去，在本进程里算（image-real.mjs）。
// IMAGE_SEEDS=从-到 换一段种子跑；换过的不查每种情形碰没碰到。IMAGE_MET=1 打出每种碰到几次。
import assert from 'node:assert/strict';
import { readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileDir } from '../plugin/lib/files.mjs';
import { round } from './support/derived-rounds.mjs';
import { realPicture } from './support/image-real.mjs';
import { random } from './support/random.mjs';

const [from, to] = (process.env.IMAGE_SEEDS ?? '1-80').split('-').map(Number);
const met = new Map();
let landings = 0;
for (let seed = from; seed <= to; seed += 1) {
  test(`真的图片，随机：几条都成立，种子 ${seed}`, async () => {
    const one = await round(seed, { picture: realPicture });
    landings += one.landings;
    for (const [what, times] of one.met) met.set(what, (met.get(what) ?? 0) + times);
  });
}
test('真的图片，随机：这些种子真的写进过文件，每种情形都碰到过', () => {
  assert.ok(landings > (to - from) / 2);
  if (process.env.IMAGE_MET) console.log(Object.fromEntries([...met].sort()));
  if (process.env.IMAGE_SEEDS) return;
  const stops = ['appendFile', 'copyFile', 'open', 'rename', 'rm', 'writeFile'].map((name) => `${name} 之前进程没了`), swaps = ['appendFile', 'open', 'rename', 'writeFile'].map((name) => `${name} 之前外面换图`);
  const wanted = [
    ...stops, ...swaps, 'person', 'agent', 'restore', 'replace', 'same', 'vanish', 'odd', 'leave', 'tear', 'damage', 'crash', 'spoil', 'broken', '撤销重做', '恢复到换图以前', '外面换回我们写过的', '换图时手上有没写进去的',
    '照后来换上的底图写回', '出图途中换了底，也收下了', '写回的就是外面原样的字节', '盘上是打得开、画不了的', '底图画不了',
  ];
  assert.deepEqual(wanted.filter((what) => !met.has(what)), [], '有的情形一次也没碰到，等于没测');
});

// 随机里碰到的，产品还没改：不能写时复制的磁盘上，头一张原图要到第一次改之前才留底；这时文件正好不在，留底那一下的系统原文（带本机路径）直接给了人。
// 什么都没写进去，也没丢；只是话不对。改好以后把 todo 去掉。
test('原图还没留底、文件又不在了：不收这一笔，说人话', { todo: '留底时的系统错误没换成人话' }, async () => {
  const kind = realPicture(1), env = await kind.env({ first: kind.photo('首'), clones: false });
  try {
    env.start();
    await env.open();
    await rename(env.file, `${env.file}.away`);
    await env.check();
    await assert.rejects(kind.act(env, { do: 'hide', layer: 'photo', hidden: true }), (error) => {
      assert.ok(!error.message.includes(env.checkout), '话里带着本机路径');
      assert.notEqual(error.code, 'ENOENT');
      return true;
    });
    assert.equal((await env.history()).head, 1);
  } finally {
    await env.buffer.close();
    env.unregister();
  }
});

// 上面全靠笨办法说得准：它得和产品一样，换了样子又得认得出来。
test('笨办法：改一笔写一次，每次都和产品写出来的一样；写出来的变了，就不是改之前那份了', async () => {
  let [changed, same] = [0, 0];
  for (let seed = 1; seed <= 16; seed += 1) {
    const dice = random(seed), kind = realPicture(seed), env = await kind.env({ first: kind.photo(`首 ${seed}`) });
    try {
      env.start();
      await env.open();
      let [was, bytes, serial] = [await env.documents(), await env.disk(), 0];
      const kept = async () => (await readdir(join(fileDir(env.state, env.id), 'matter'))).filter((name) => !name.endsWith('.part'));
      for (let i = 0; i < 12; i += 1) {
        const actor = dice.int(4) ? 'person' : 'agent';
        const one = await kind.edit({ dice, chance: (p) => dice.next() < p, count: () => (serial += 1), env, kept, actor });
        await one.send({ writeId: `w${serial += 1}`, actor });
        await env.buffer.flush(env.id);
        const [now, disk] = [await env.documents(), await env.disk()];
        assert.ok(await kind.shows(now, disk), `种子 ${seed} 第 ${i} 笔（${one.what}）：和产品画的不一样`);
        if (!disk.equals(bytes)) {
          changed += 1;
          same += await kind.shows(was, disk);
        }
        [was, bytes] = [now, disk];
      }
    } finally {
      await env.buffer.close();
      env.unregister();
    }
  }
  assert.ok(changed > 50, `只变了 ${changed} 次`);
  assert.ok(same * 20 < changed, `${changed} 次变了的，${same} 次认不出`); // 有的真看不出：几个点大的小图换个地方，差得比存 JPG 还小
});
