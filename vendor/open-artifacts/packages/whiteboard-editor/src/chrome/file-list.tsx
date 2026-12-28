// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「文件」那一层：和左上「最近改过的」同一份清单、同样的行。 */
import { useEffect, useState } from 'react';
import { fileFacts } from '@openartifactsai/editor-kit/chrome/facts';

export function FileList({ onPick }: { onPick(path: string, name: string): void }) {
  const [facts] = useState(() => fileFacts());
  const [recent, setRecent] = useState(() => facts.get().recent);
  useEffect(() => {
    const off = facts.subscribe((next) => setRecent(next.recent));
    return () => {
      off();
      facts.stop();
    };
  }, [facts]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, width: 264, maxWidth: '100%' }}>
      <h5 className="cc-section" style={{ borderTop: 0 }}>最近改过的</h5>
      {recent.length === 0 ? <div style={{ padding: '6px 10px 10px', color: 'var(--cc-dim)' }}>打开过的文件会列在这里</div> : null}
      {recent.map((one) => (
        <button type="button" key={one.path} className="cc-b cc-t cc-recent" data-goto="" data-path={one.path} title={one.path} onClick={() => onPick(one.path, one.name)}>
          <span className="cc-text" style={{ minWidth: 0 }}>{one.name}</span>
          <small style={{ flex: 'none', maxWidth: '40%' }}>{one.path.split('/').slice(0, -1).join('/')}</small>
        </button>
      ))}
    </div>
  );
}
