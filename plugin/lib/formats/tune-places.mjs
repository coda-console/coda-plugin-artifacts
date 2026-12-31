// 参数文件里的一处：读出来（readPlace）、跟着改动走一步（follow）、叫什么（tell）。三件的意思见 formats/index.mjs，地址的写法见 lib/place.mjs。
//
// 一处的路径是 keys/<参数名>，指的是这个名字，不跟着内容挪；什么都没有是整份参数。
// 批注线程上的 location：{ keys: [参数名], from? }，几个一起的是几样合成一处；`from`：人是在画面里点了哪样东西过来的，名字是画面自己起的。整份是 {}。
import { isDeepStrictEqual } from 'node:util';
import { BufferError } from '../errors.mjs';
import { inVersion } from '../place.mjs';
import { oneLine, plain } from '../text.mjs';

const KEYS = 'keys';
const ROOM = 4000; // 批注的 location 有字数上限：名字太长时只记放得下的那几个
const WHOLE = { anchor: '', label: '整份参数', location: {} };
const pathOf = (name) => `${KEYS}/${name}`;
const invalid = (message) => new BufferError('invalid', message);
const namesIn = (location) => (Array.isArray(location?.keys) ? location.keys.filter((name) => typeof name === 'string') : []);

function spotOf(names, { from } = {}) {
  const keys = [...new Set(names)];
  const label = `${oneLine(keys.slice(0, 3).join('、'), 60)}${keys.length > 3 ? ` 等 ${keys.length} 个` : ''}`;
  while (keys.length > 1 && JSON.stringify({ keys, from }).length > ROOM) keys.pop();
  return { anchor: '', label, location: { keys, ...(from === undefined ? {} : { from }) } };
}

/** 说的是哪几个参数；整份的是空数组。 */
function namesOf({ location, short, path = [], blocks = [], words }) {
  if (location) return namesIn(location);
  if (short !== undefined) {
    if (typeof short !== 'string') throw invalid('参数文件里没有空地可圈，at 写参数名');
    return [short];
  }
  if (blocks.length > 0 || words !== undefined) throw invalid(`参数不带方括号和原话，写 ${KEYS}/<参数名>`);
  return path.length === 0 ? [] : [path[0] === KEYS ? path.slice(1).join('/') : ''];
}

function readPlace(list, documents) {
  const each = list.map((one) => {
    const names = namesOf(one);
    const missing = names.filter((name) => !documents.has(pathOf(name)));
    if (missing.length > 0) throw new BufferError('not_found', `${inVersion(one.v)}里没有${one.path ? ` ${one.path.join('/')}` : `这个参数：${oneLine(missing.join('、'), 80)}`}`);
    return names;
  });
  if (each.some((names) => names.length === 0)) {
    if (each.length > 1) throw invalid('整份的要单独说，不能和别的一起给');
    return WHOLE;
  }
  return spotOf(each.flat(), list.length === 1 ? list[0].location : undefined);
}

function follow(location, { path, before, after }) {
  if (!namesIn(location).some((name) => pathOf(name) === path)) return { location, touched: false };
  if (before === undefined) return { location, touched: false, ...(after === null ? { missed: true } : {}) };
  return { location, touched: !isDeepStrictEqual(before, after) };
}

function tell(location, documents) {
  const names = namesIn(location);
  const from = typeof location?.from === 'string' && location.from !== '' ? `从画面里的「${plain(location.from, 40)}」点过来` : '';
  const base = { docs: names.map(pathOf), moves: false };
  if (names.length === 0) return { ...base, path: [], ...(from ? { note: from } : {}) };
  if (names.length > 1) return { ...base, each: names.map((name) => ({ ...location, keys: [name] })), ...(documents && !base.docs.some((path) => documents.has(path)) ? { gone: true } : {}) };
  const data = documents?.get(base.docs[0]);
  const gone = documents !== undefined && !data;
  const note = [data && `现在是 ${oneLine(JSON.stringify(data.value), 40)}`, from].filter(Boolean).join('；');
  return { ...base, ...(gone ? { gone } : { path: [KEYS, names[0]] }), ...(note ? { note } : {}) };
}

export const tunePlaces = { readPlace, follow, tell };
