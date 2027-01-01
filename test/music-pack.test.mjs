// zip：认得三种写法（大小写在后面、zip64、压过的）。往外跑的、解开离谱的、目录读不出的、条目叠着的整包拒掉；只坏一条的只拒那一条。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { bytesOf, chunksOf, entriesOf, PACK_LIMITS, PackError } from '../plugin/lib/music/pack.mjs';
import { room, zip } from './fixtures/music/make.mjs';

const here = room();
after(() => here.done());

const LONG = Buffer.from('声音'.repeat(5000));
const FILES = [{ name: 'project.xml', data: '<Project/>' }, { name: 'audio/甲.wav', data: LONG }, { name: 'empty', data: '', method: 0 }, { name: 'plain.bin', data: 'abc', method: 0 }];
const read = async (source, entries, name) => {
  const parts = [];
  for await (const chunk of chunksOf(source, entries.get(name))) parts.push(chunk);
  return Buffer.concat(parts);
};
const readsAll = async (bytes, files = FILES) => {
  const source = here.put(bytes);
  const entries = entriesOf(source);
  for (const file of files) {
    assert.ok(Buffer.from(file.data).equals(await read(source, entries, file.name)), file.name);
    assert.ok(Buffer.from(file.data).equals(bytesOf(source, entries.get(file.name), 1 << 20)), file.name);
  }
  return entries;
};
const refused = async (bytes, what, limits) => {
  const source = here.put(bytes);
  await assert.rejects(async () => {
    const entries = entriesOf(source, limits);
    for (const name of entries.keys()) {
      await read(source, entries, name);
      bytesOf(source, entries.get(name), 1 << 24);
    }
  }, (error) => error instanceof PackError && what.test(error.message), String(what));
};

test('存着的、压过的、大小写在数据后面的、zip64 那套写法，都读得对', async () => {
  await readsAll(zip(FILES));
  await readsAll(zip(FILES.map((file) => ({ ...file, descriptor: true }))));
  await readsAll(zip(FILES, { zip64: true }));
  await readsAll(zip(FILES.map((file) => ({ ...file, descriptor: true })), { zip64: true, comment: '说明' }));
  await readsAll(zip(FILES, { order: [3, 2, 1, 0] }));
  // 本地头的附加段和目录里的长短可以不一样。
  await readsAll(zip(FILES.map((file) => ({ ...file, localExtra: Buffer.alloc(9) }))));
});

test('数据那一段的位置记下了，照原样抄得出来', () => {
  const bytes = zip(FILES.map((file) => ({ ...file, descriptor: true })));
  const entry = entriesOf(here.put(bytes)).get('plain.bin');
  assert.equal(bytes.subarray(entry.data, entry.data + entry.packed).toString(), 'abc');
  assert.equal(bytes.readUInt32LE(entry.header), 0x04034b50);
});

const tool = (name) => spawnSync(name, ['-v'], { stdio: 'ignore' }).error === undefined;

test('造出来的包系统的 unzip 验得过', { skip: !tool('unzip') && '没有 unzip' }, () => {
  for (const options of [{}, { zip64: true }]) {
    for (const descriptor of [false, true]) {
      const { path } = here.put(zip(FILES.map((file) => ({ ...file, descriptor })), options));
      const tested = spawnSync('unzip', ['-tqq', path], { encoding: 'utf8' });
      assert.equal(tested.status, 0, `${JSON.stringify(options)} ${descriptor}\n${tested.stdout}${tested.stderr}`);
    }
  }
});

test('系统的 zip 打的包读得对', { skip: !tool('zip') && '没有 zip' }, async () => {
  const dir = join(here.dir, 'system');
  mkdirSync(join(dir, 'audio'), { recursive: true });
  writeFileSync(join(dir, 'project.xml'), '<Project/>');
  writeFileSync(join(dir, 'audio/甲.wav'), LONG);
  for (const [out, flags] of [['stored.zip', ['-q', '-r', '-0']], ['deflated.zip', ['-q', '-r']], ['forced.zip', ['-q', '-r', '-fz']]]) {
    const made = spawnSync('zip', [...flags, out, 'project.xml', 'audio'], { cwd: dir });
    if (made.status !== 0) continue;
    const source = here.source(join(dir, out), readFileSync(join(dir, out)));
    const entries = entriesOf(source);
    assert.ok(LONG.equals(await read(source, entries, 'audio/甲.wav')), out);
  }
});

test('条目名往外跑的、链接，整个包不收', async () => {
  for (const name of ['../x', 'a/../../x', '/etc/passwd', 'C:/x', 'a\\b', './x', 'a\u0000b', '']) {
    await refused(zip([{ name, data: 'x' }]), /条目名/);
  }
  await refused(zip([{ name: 'link', data: '/etc/passwd', mode: 0o120777 }]), /链接/);
  await readsAll(zip([{ name: 'ok', data: 'x', mode: 0o100644 }]), [{ name: 'ok', data: 'x' }]);
});

test('解开远大于压着的、写的大小是假的，不解', async () => {
  const limits = { ...PACK_LIMITS, grace: 1 << 20, swell: 20 };
  await refused(zip([{ name: 'bomb', data: Buffer.alloc(8 << 20) }]), /大得离谱/, limits);
  await refused(zip([{ name: 'a', data: 'x' }, { name: 'b', data: 'y' }]), /大得离谱/, { ...PACK_LIMITS, unpacked: 1 });
  // 目录里写得小，实际解出来大：一超就停。
  await refused(zip([{ name: 'liar', data: Buffer.alloc(1 << 20), size: 10 }]), /比写的大|解不开/);
  await refused(zip([{ name: 'short', data: 'abc', size: 30 }]), /对不上/);
  await refused(zip([{ name: 'a', data: 'x' }, { name: 'b', data: 'y' }]), /超过 1 个/, { ...PACK_LIMITS, entries: 1 });
});

test('条目叠在一起、重名整包不收；加了密、认不得的压法、校验不对的那一条读不出来', async () => {
  const two = zip([{ name: 'a', data: 'x' }, { name: 'b', data: 'y' }]);
  const overlap = Buffer.from(two);
  // 第二条目录指回第一个条目的头，名字也改成它的。
  const second = overlap.lastIndexOf(Buffer.from('PK\u0001\u0002'));
  overlap.writeUInt32LE(0, second + 42);
  overlap.write('a', second + 46);
  await refused(overlap, /同名|叠在一起/);
  // 第二个条目藏在第一个的数据里：别的都对得上，只是叠着。
  const inner = zip([{ name: 'b', data: 'y', method: 0 }]).subarray(0, 32);
  const nested = zip([{ name: 'a', data: inner, method: 0 }, { name: 'b', data: 'y', method: 0 }]);
  nested.writeUInt32LE(31, nested.lastIndexOf(Buffer.from('PK\u0001\u0002')) + 42);
  await refused(nested, /叠在一起/);
  const shared = Buffer.from(two);
  shared.writeUInt32LE(0, second + 42);
  await refused(shared, /叠在一起/);
  await refused(zip([{ name: 'a', data: 'x' }, { name: 'a', data: 'y' }]), /同名/);
  await refused(zip([{ name: 'a', data: 'x', flags: 0x801 }]), /密/);
  await refused(zip([{ name: 'a', data: 'x', method: 12 }]), /压法/);
  await refused(zip([{ name: 'a', data: 'x', crc: 1 }]), /校验/);
  await refused(zip([{ name: 'a', data: 'x', method: 0, crc: 1 }]), /校验/);
  // 整个解的和流着解的两条路各核各的。
  const wrong = here.put(zip([{ name: 'a', data: 'x', crc: 1 }]));
  const entry = entriesOf(wrong).get('a');
  assert.throws(() => bytesOf(wrong, entry, 10), /校验/);
  await assert.rejects(read(wrong, new Map([['a', entry]]), 'a'), /校验/);
  await refused(zip([{ name: 'a', data: 'xx', packed: Buffer.from([7, 7, 7]) }]), /解不开/);
  await refused(zip([{ name: 'a', data: 'x', localName: 'b' }]), /条目头和目录对不上/);
});

test('只跟一条有关的毛病：目录照读、别的条目照读，坏的那条说得出是哪一种', async () => {
  const bad = {
    locked: { data: 'abc', flags: 0x801 },
    method: { data: 'abc', method: 12 },
    size: { data: 'abc', method: 0, size: 9 },
    crc: { data: 'abc', crc: 1 },
    stream: { data: 'abc', packed: Buffer.from([7, 7, 7]) },
    header: { data: 'abc', localName: 'other-and-longer' },
  };
  const good = { name: 'good', data: LONG };
  // 本地头里的名字比目录里的长、短，都只算这一条。
  const signature = zip([{ name: 'bad', data: 'abc' }, good]);
  signature.writeUInt32LE(0, 0);
  // 本地头里的附加段写得比整个文件还长：数据从哪开始说不清，也只算这一条。
  const reach = zip([{ name: 'bad', data: 'abc' }, good]);
  reach.writeUInt16LE(60_000, 28);
  const packs = [['header', reach], ...Object.entries(bad).map(([kind, one]) => [kind, zip([{ name: 'bad', ...one }, good])]), ['header', signature], ['header', zip([{ name: 'bad', data: 'abc', localName: '' }, good])]];
  for (const [kind, bytes] of packs) {
    const source = here.put(bytes);
    const entries = entriesOf(source);
    assert.ok(LONG.equals(await read(source, entries, 'good')), kind);
    const its = (error) => error instanceof PackError && error.kind === kind && error.message.includes('bad');
    assert.throws(() => bytesOf(source, entries.get('bad'), 100), its, `整个解：${kind}`);
    await assert.rejects(read(source, entries, 'bad'), its, `流着解：${kind}`);
  }
  // 说不清是哪一条的不带 kind：叠着的、目录写坏的。
  const stray = zip([{ name: 'a', data: 'x' }]);
  stray.writeUInt32LE(stray.length, stray.lastIndexOf(Buffer.from('PK\u0001\u0002')) + 42);
  assert.throws(() => entriesOf(here.put(stray)), (error) => error instanceof PackError && error.kind === undefined && /超出了范围/.test(error.message));
});

test('不是 zip、在半截断了、前面接了别的东西', async () => {
  const bytes = zip(FILES);
  await refused(Buffer.alloc(0), /不是 zip/);
  await refused(Buffer.from('这不是压缩包'.repeat(10)), /不是 zip/);
  for (const length of [4, 30, bytes.length >> 1, bytes.length - 1]) await refused(bytes.subarray(0, length), /zip|压缩包/);
  await refused(Buffer.concat([Buffer.from('junk'), bytes]), /位置对不上/);
  await refused(zip(FILES, { before: Buffer.from('junk') }).subarray(1), /zip|压缩包/);
});

test('目录说解开很小、压着的却很大：不读进来', () => {
  const source = { size: 1e9, read: (at, length) => { if (length > 100) throw new Error(`读了 ${length} 字节`); return Buffer.alloc(length); } };
  assert.throws(() => bytesOf(source, { name: 'project.xml', method: 8, crc: 0, size: 5, packed: 5e8, data: 0 }, 100), PackError);
});
