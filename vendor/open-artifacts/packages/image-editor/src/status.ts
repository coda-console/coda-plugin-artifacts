// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 只能看的图：底边上方写着为什么；能转的带一颗「另存一份」，存好了这一页换到新的那份。 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { LayersCapability, LinksCapability } from '@openartifactsai/runtime';

/** 回答「再看一遍」。 */
export function connectStatus(chrome: Chrome, layers: LayersCapability, links: LinksCapability | null): () => void {
  let saving = false;
  let given = '';
  const save = (): void => {
    if (saving) return;
    saving = true;
    draw();
    layers.saveAs()
      .then(({ path }) => links?.open({ kind: 'file', path }))
      .catch((error: unknown) => chrome.hint(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        saving = false;
        draw();
      });
  };
  function draw(): void {
    const why = layers.ready() ? layers.readOnly() : null;
    const now = JSON.stringify([why, saving]);
    if (now === given) return;
    given = now;
    chrome.notice(why && { text: why.message, ...(why.saveAs ? { act: { kind: 'act', id: 'save-as', label: saving ? '正在存…' : '另存一份', text: true, disabled: saving, run: save } } : {}) });
  }
  return draw;
}
