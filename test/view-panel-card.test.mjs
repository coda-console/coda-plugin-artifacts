// 放着方案面板的批注卡片摆在哪（编辑器的 comment-layout.ts）：避开面板要动的那一片，窄屏停在底部。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { panelCardSize, placePanelCard } from '../vendor/open-artifacts/packages/editor-kit/src/collab/comment-layout.ts';

const inside = (at, card, view) => at.left >= 8 && at.top >= (view.top ?? 8) && at.left + card.width <= view.width - 8 && at.top + card.height <= view.height - 8;
const covers = (at, card, area) => at.left < area.right && at.left + card.width > area.left && at.top < area.bottom && at.top + card.height > area.top;

test('宽屏：原来的位置没挡住就不动，挡住了就挪到旁边，够不着才少挡一点', () => {
  const view = { width: 1200, height: 580, top: 56 };
  const card = { width: 330, height: 360 };
  const away = { left: 100, top: 100, right: 300, bottom: 300 };
  assert.deepEqual(placePanelCard(card, view, { left: 640, top: 120 }, away), { left: 640, top: 120 });
  assert.deepEqual(placePanelCard(card, view, { left: 640, top: 120 }, null), { left: 640, top: 120 });
  const middle = { left: 360, top: 150, right: 840, bottom: 330 };
  const moved = placePanelCard(card, view, { left: 640, top: 120 }, middle);
  assert.ok(inside(moved, card, view) && !covers(moved, card, middle), JSON.stringify(moved));
  // 铺满了整块：躲不开，但仍在画面里。
  assert.ok(inside(placePanelCard(card, view, { left: 640, top: 0 }, { left: 0, top: 0, right: 1200, bottom: 580 }), card, view));
  assert.equal(placePanelCard(card, view, { left: 640, top: 0 }, null).top, 56);
});

test('窄屏：横贯底部，最多占六成；变高时往上长，底边不动', () => {
  const view = { width: 390, height: 700, top: 56 };
  const { width, maxHeight } = panelCardSize(view);
  assert.equal(width, 374);
  assert.ok(maxHeight <= view.height * 0.6);
  for (const height of [300, 320, maxHeight]) assert.deepEqual(placePanelCard({ width, height }, view, { left: 200, top: 10 }, { left: 0, top: 0, right: 390, bottom: 300 }), { left: 8, top: view.height - 8 - height });
});
