// 公用的可调面板（editor-kit/src/dials）装上记数：叫到哪一样记一笔，做的还是它自己。给 editorSource 当替身用。
const PACKAGES = new URL('../../vendor/open-artifacts/packages/', import.meta.url);
const counted = (name) => `globalThis[Symbol.for('ca-dials')].push(${name});`;
const real = (file) => JSON.stringify(new URL(`${file}.ts?real`, PACKAGES).href);

/** 叫到的，按先后。 */
export const dialsSeen = globalThis[Symbol.for('ca-dials')] ??= [];
/** 顶替的几个模块。`connect`：接到外框上的那一半也换掉（要页面），只把面板开出来。 */
export const countedDials = ({ connect = false } = {}) => ({
  'editor-kit/src/dials/panels': `import { createPanels as real } from ${real('editor-kit/src/dials/panels')};
    export * from ${real('editor-kit/src/dials/panels')};
    export function createPanels(...given) {
      ${counted("'接上'")}
      const panels = real(...given);
      return { ...panels, open(...at) {
        ${counted("'打开'")}
        const panel = panels.open(...at);
        return panel && { ...panel, set(...to) { ${counted("'拨'")} panel.set(...to); }, adopt() { ${counted("'采纳'")} panel.adopt(); }, reset() { ${counted("'还原'")} panel.reset(); } };
      } };
    }`,
  ...(connect ? {
    'editor-kit/src/dials/connect': `export function connectDials({ panels: make }) {
      ${counted("'接外框'")}
      const panels = make(() => {}, () => {});
      return { panels, about: () => null, open() {}, stop: panels.stop };
    }`,
  } : {}),
});
