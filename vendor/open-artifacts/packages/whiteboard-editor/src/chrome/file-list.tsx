// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「文件」那一层：上面一行搜名字；没打字时是开着的别的几份，接着和左上同一份「最近改过的」，打了字换成搜到的。这一块高度定住，里面自己滚。 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';
import type { FileFacts, FileRow } from '@openartifactsai/editor-kit/chrome';
import { fileFacts } from '@openartifactsai/editor-kit/chrome/facts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { FormatIcon } from '../ui/FormatIcon.tsx';

/** 一次搜的结果；`files` 是 null：没问到。 */
type Found = { query: string; files: FileRow[] | null };

const WAIT_MS = 150; // 停手这么久才搜，和首页一样

const near = ({ handy, recent }: FileFacts): FileRow[] => handy ?? recent;

const note = { padding: '6px 10px 10px', color: 'var(--cc-dim)' } as const;

export function FileList({ touch, onPick }: { touch: boolean; onPick(file: FileRow): void }) {
  const [facts] = useState(() => fileFacts());
  const [recent, setRecent] = useState(() => near(facts.get()));
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found>();
  const [again, setAgain] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  /** 结果还没到就按了回车：到了放第一个。 */
  const entered = useRef('');
  const asked = query.trim();

  useEffect(() => {
    const off = facts.subscribe((next) => setRecent(near(next)));
    return () => {
      off();
      facts.stop();
    };
  }, [facts]);

  useEffect(() => {
    if (asked === '') {
      setFound(undefined);
      return;
    }
    // 字变了、这一块收掉了，晚到的回答就不要了。
    let live = true;
    const got = (files: FileRow[] | null): void => {
      if (!live) return;
      setFound({ query: asked, files });
      if (entered.current !== asked) return;
      entered.current = '';
      const first = files?.[0];
      if (first) onPick(first);
    };
    const timer = setTimeout(() => {
      const search = facts.get().search;
      if (search) search(asked).then(got, () => got(null));
      else got(null);
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked, again, facts, onPick]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      list.current?.querySelector<HTMLButtonElement>('button')?.focus();
    } else if (event.key === 'Enter' && asked !== '') {
      event.preventDefault();
      if (found?.query !== asked) entered.current = asked;
      else if (found.files?.[0]) onPick(found.files[0]);
    }
  };

  const change = (value: string): void => {
    entered.current = '';
    setQuery(value);
    if (list.current) list.current.scrollTop = 0;
  };

  // 头一个回答到以前照旧摆最近的几个，不闪一下空白。
  const searching = asked !== '' && found !== undefined;
  const rows = searching ? found.files ?? [] : recent;
  /** 摆着的不是现在这个词搜到的：先不接手，点、↓ 都落不到上面，按回车照样等新的。 */
  const behind = asked !== '' && found?.query !== asked;
  const field = { value: query, onKeyDown, role: 'searchbox', placeholder: '搜名字', 'aria-label': '搜名字', autoComplete: 'off', maxLength: 200 } as const;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 264, maxWidth: '100%' }}>
      {/* 和「图片和贴纸」里搜贴纸那一行一个样子：手指和鼠标各照各的。 */}
      {touch ? (
        <input {...field} className="wb-tools-field" type="search" onChange={(event) => change(event.target.value)} />
      ) : (
        <label className="flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-[8px] bg-chrome-hover px-2 text-chrome-muted focus-within:ring-2 focus-within:ring-chrome-accent">
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <input {...field} className="min-w-0 flex-1 bg-transparent text-[14px] text-chrome-fg outline-none placeholder:text-chrome-muted" onChange={(event) => change(event.target.value)} />
        </label>
      )}
      <div ref={list} inert={behind} style={{ display: 'flex', flexDirection: 'column', gap: 2, height: 'calc(var(--cc-h) * 6 + 36px)', overflowY: 'auto', overscrollBehavior: 'contain' }}>
        {searching ? null : <h5 className="cc-section" style={{ borderTop: 0, flex: 'none' }}>最近的文件</h5>}
        {!searching && recent.length === 0 ? <div style={note}>打开过的文件会列在这里，也可以搜名字</div> : null}
        {searching && found.files === null ? (
          <div role="status" style={note}>
            列不出文件 <button type="button" className="cc-b cc-t" data-goto="" onClick={() => setAgain((n) => n + 1)}>再试一次</button>
          </div>
        ) : null}
        {searching && found.files?.length === 0 ? <div role="status" style={{ ...note, overflowWrap: 'anywhere' }}>没有找到「{found.query}」</div> : null}
        {rows.map((one) => (
          <button type="button" key={one.path} className="cc-b cc-t cc-recent" style={{ flex: 'none' }} data-goto="" data-path={one.path} title={one.path} onClick={() => onPick(one)}>
            <span style={{ display: 'flex', flex: 'none', color: 'var(--cc-dim)' }}><FormatIcon d={one.icon} size={18} /></span>
            <span className="cc-text" style={{ minWidth: 0 }}>{one.name}</span>
            <small style={{ flex: 'none', maxWidth: '40%' }}>{one.path.split('/').slice(0, -1).join('/')}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
