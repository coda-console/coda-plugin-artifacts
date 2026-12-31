// 助手看到的一处（plugin/lib/where.mjs）拆开来看：在不在、写着的原话（长的只有两头，同 place.mjs 的 quoteOf）、从第几行起。
export const said = ({ at, note, gone = false }) => ({ gone, words: /「([^]*)」$/.exec(at)?.[1], line: Number(/(?:^|；)第 (\d+)/.exec(note)?.[1] ?? NaN) || undefined });
