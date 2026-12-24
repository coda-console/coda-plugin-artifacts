// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 版本：右边的列表和顶上那一条是 editor-kit 的，措辞和白板一样；这里画某一版的文字，和它跟现在差在哪。
 * 看旧版时盖住正文，真的那份一个字不动，也打不了字。
 */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { HistoryController } from '@openartifactsai/editor-kit';
import { HistoryAside, VersionBanner, useLaterChanges } from '@openartifactsai/editor-kit/react';
import type { ComparedLine, TextTools } from '@openartifactsai/runtime';
import { ConfirmDialog, isComposingKey } from '@openartifactsai/ui';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { COMPARE } from './choices.ts';
import { look } from './editor.ts';
import { folded } from './folded.ts';
import { createPreview } from './preview.ts';
import { sourceSheet } from './sheet.ts';

export interface VersionsProps {
  history: HistoryController<string>;
  tools: TextTools | null;
  /** 现在画的是预览还是源码：旧版也照这个画。 */
  mode: 'edit' | 'preview';
  /** 正文现在的字；`onText` 在它变了之后叫。 */
  text(): string;
  onText(watcher: () => void): () => void;
  /** 打开旧版时正文读到哪一行：停在差不多的地方。 */
  reading(): number;
  openLink(url: string): void;
}

/** 某一版的文字，只读。 */
function Text({ text, mode, tools, reading, openLink }: { text: string } & Pick<VersionsProps, 'mode' | 'tools' | 'reading' | 'openLink'>): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef<number | null>(null);
  useLayoutEffect(() => {
    const parent = ref.current!;
    at.current ??= reading();
    if (mode === 'preview') {
      const preview = createPreview(parent, tools, openLink);
      preview.draw(text);
      preview.read(at.current);
      return () => {
        at.current = preview.reading();
        preview.element.remove();
      };
    }
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: text, extensions: [look, EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ 'aria-label': '这一版的内容', tabindex: '0' })] }),
    });
    const sheet = sourceSheet(view);
    sheet.read(at.current);
    return () => {
      at.current = sheet.reading();
      view.destroy();
    };
  }, [text, mode, tools]);
  return <div ref={ref} className="md-old-text" />;
}

const SIGN = { same: '', old: '−', new: '+' } as const;
const SAID = { same: '', old: '这一版：', new: '现在：' } as const;

function Row({ row: { kind, text, marks } }: { row: ComparedLine }): ReactNode {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of marks ?? []) {
    parts.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>);
    at = to;
  }
  parts.push(text.slice(at));
  return (
    <div className={`md-row ${kind}`}>
      <span className="md-sign" aria-hidden="true">{SIGN[kind]}</span>
      <span className="md-row-text">
        {kind === 'same' ? null : <span className="sr-only">{SAID[kind]}</span>}
        {parts}
      </span>
    </div>
  );
}

function Folded({ rows }: { rows: readonly ComparedLine[] }): ReactNode {
  const [open, setOpen] = useState(false);
  if (open) return <Rows rows={rows} />;
  return <button type="button" className="md-fold" onClick={() => setOpen(true)}>{rows.length} 行没变</button>;
}

const CHUNK = 200;
/** 行很多时分块交给浏览器，看不见的先不排版。 */
function Rows({ rows }: { rows: readonly ComparedLine[] }): ReactNode {
  return Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, n) => (
    <div key={n} className="md-rows">
      {rows.slice(n * CHUNK, (n + 1) * CHUNK).map((row, k) => <Row key={k} row={row} />)}
    </div>
  ));
}

function Compared({ before, tools, text, onText }: { before: string; tools: TextTools } & Pick<VersionsProps, 'text' | 'onText'>): ReactNode {
  const [now, setNow] = useState(text);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onText(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setNow(text()), 300);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [text, onText]);
  const parts = useMemo(() => {
    const rows = tools.compare(before, now);
    return rows.every((row) => row.kind === 'same') ? null : folded(rows, 3);
  }, [tools, before, now]);
  if (!parts) return <p className="md-old-note">{COMPARE.same}</p>;
  return (
    <div className="md-compare" tabIndex={0} role="region" aria-label="和现在比">
      <p className="md-legend"><span className="old">− {COMPARE.old}</span><span className="new">+ {COMPARE.new}</span></p>
      {parts.map((part, n) => ('rows' in part ? <Rows key={n} rows={part.rows} /> : <Folded key={`${n}:${part.folded.length}`} rows={part.folded} />))}
    </div>
  );
}

function OldVersion({ history, tools, mode, text, onText, reading, openLink }: VersionsProps): ReactNode {
  const { previewing, preview, loading, error, canRestore } = history.store();
  const [comparing, setComparing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const later = useLaterChanges(history.capability(), previewing);
  useEffect(() => {
    if (previewing === null) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || confirm || event.defaultPrevented || isComposingKey(event)) return;
      event.preventDefault();
      void history.preview(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewing, confirm, history]);
  if (previewing === null) return null;
  const n = previewing;
  return (
    <div className="md-old" role="region" aria-label={`版本 ${n}，只读`}>
      <VersionBanner className="md-old-bar" n={n} later={later} onBack={() => void history.preview(null)} {...(canRestore ? { onRestore: () => setConfirm(true) } : {})} />
      {tools ? (
        <div className="md-old-modes" role="group" aria-label="看什么">
          {[false, true].map((on) => (
            <button key={String(on)} type="button" aria-pressed={comparing === on} onClick={() => setComparing(on)}>{on ? COMPARE.compare : COMPARE.content}</button>
          ))}
        </div>
      ) : null}
      {error ? <p className="md-old-note">无法读取此版本 {error}</p>
        : preview === null ? <p className="md-old-note" role="status">{loading ? '正在加载版本' : ''}</p>
        : comparing && tools ? <Compared before={preview} tools={tools} text={text} onText={onText} />
        : preview === '' ? <p className="md-old-note">此版本的文档为空。</p>
        : <Text text={preview} mode={mode} tools={tools} reading={reading} openLink={openLink} />}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`恢复版本 ${n}？`}
        description="整份文档将恢复到此版本，当前版本保留在历史中。"
        confirmLabel="恢复"
        onConfirm={() => {
          setConfirm(false);
          void history.restore(n);
        }}
      />
    </div>
  );
}

export function Versions(props: VersionsProps): ReactNode {
  return (
    <>
      <OldVersion {...props} />
      <HistoryAside history={props.history} viewerId="owner" className="md-versions" formatPath={() => '正文'} />
    </>
  );
}
