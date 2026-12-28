// 文档、网页的用例手里拿的是编辑器给的把手，没有「那一下做完了没有」可问；要等这个得看里面的面板本身。开的时候认一下是哪一块，产品代码不为用例开口子。
import assert from 'node:assert/strict';
import { editorSource } from './editor.mjs';

const { ProposalPanel } = await editorSource()('editor-kit/src/proposals');

/** 跑一下 `open`（里头开起来一块面板），回答 `[open 给的东西, 那块面板本身]`。 */
export function opening(open) {
  const { start } = ProposalPanel.prototype;
  const born = [];
  ProposalPanel.prototype.start = function (...given) {
    born.push(this);
    return start.apply(this, given);
  };
  try {
    const given = open();
    assert.equal(born.length, 1, '没认出开的是哪一块面板');
    return [given, born[0]];
  } finally {
    ProposalPanel.prototype.start = start;
  }
}
