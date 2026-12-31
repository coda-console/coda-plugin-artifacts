// 助手看到的一处（plugin/lib/where.mjs）拆开来看：在不在、写着的原话（长的只有两头，同 place.mjs 的 quoteOf）、从第几行起。
export const said = ({ at, note, gone = false }) => ({ gone, words: /「([^]*)」$/.exec(at)?.[1], line: Number(/(?:^|；)第 (\d+)/.exec(note)?.[1] ?? NaN) || undefined });
/** 白板上选着哪几样（focus 的 selected）：编号；说不出第几版的只写在 note 里。 */
export const idsIn = (selected) => selected?.places.map(({ at, note }) => /elements\/([^/「；]+)/.exec(at ?? note)?.[1]);
/** 选着的头一处的原话。 */
export const wordsIn = (selected) => /「([^]*)」$/.exec(selected?.places[0].at ?? selected?.places[0].note)?.[1];
