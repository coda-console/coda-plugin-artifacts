// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 只能看的图：底边上方写着为什么；能转的带一颗「另存一份」，存好了这一页换到新的那份。抠过的 JPG 也在这儿说。 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { LayersCapability, LinksCapability } from '@openartifactsai/runtime';

/** `flat`：现在这张是抠过的 JPG，外面是白的。回答「再看一遍」。 */
export function connectStatus(chrome: Chrome, layers: LayersCapability, links: LinksCapability | null, flat: () => boolean): () => void {
  let saving = false;
  let given = '';
  const save = (): void => {
    if (saving) return;
    const copy = flat();
    saving = true;
    draw();
    layers.saveAs()
      .then(({ path }) => {
        if (copy) chrome.hint('另存好了，原来那份没动');
        links?.open({ kind: 'made', path });
      })
      .catch((error: unknown) => chrome.hint(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        saving = false;
        draw();
      });
  };
  function draw(): void {
    const why = layers.ready() ? layers.readOnly() : null;
    const cut = !why && flat();
    const now = JSON.stringify([why, saving, cut]);
    if (now === given) return;
    given = now;
    if (cut) return chrome.notice({ text: 'JPG 的外面是白的，要透明就另存成 PNG', act: { kind: 'act', id: 'as-png', label: saving ? '正在存…' : '另存', text: true, disabled: saving, run: save } });
    chrome.notice(why && { text: why.message, ...(why.saveAs ? { act: { kind: 'act', id: 'save-as', label: saving ? '正在存…' : '另存一份', text: true, disabled: saving, run: save } } : {}) });
  }
  return draw;
}
