import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptedWords, tuneWords } from '../vendor/open-artifacts/packages/editor-kit/src/collab/tune-words.ts';

const of = (control, value) => tuneWords({ id: 'x', ...control }, value);

test('采纳后那一行：每种控件都写成「名字：值」', () => {
  const slider = { kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0.5 };
  assert.deepEqual([0.2, 0.5, 0.9].map((value) => of({ ...slider, ends: ['精简', '展开'] }, value)), ['详略：偏精简', '详略：居中', '详略：偏展开']);
  assert.equal(of({ ...slider, label: '跟着弯', ends: ['都摆正', '跟着弯'] }, 0), '跟着弯：都摆正');
  assert.equal(of({ ...slider, label: '间距', max: 96, unit: 'px' }, 48.00000001), '间距：48 px');
  assert.equal(of({ ...slider, label: '几倍' }, 2), '几倍：2');
  const pad = { kind: 'pad', label: '感觉', x: { ends: ['随和', '正式'] }, y: { ends: ['安静', '活泼'] }, value: { x: 0.5, y: 0.5 } };
  assert.equal(of(pad, { x: 1, y: 0 }), '感觉：偏正式、偏安静');
  assert.equal(of(pad, { x: 0.5, y: 0.5 }), '感觉：居中');
  const choice = { kind: 'choice', label: '语气', options: [{ value: 'a', label: '平实' }], value: 'a' };
  assert.equal(of(choice, 'a'), '语气：平实');
  assert.equal(of(choice, '没有这一项'), '');
  assert.equal(of({ kind: 'toggle', label: '保留“调整原因”一节', value: true }, false), '保留“调整原因”一节：关');
  assert.equal(of({ kind: 'toggle', label: '连线', value: false }, true), '连线：开');
  assert.equal(of({ kind: 'stepper', label: '几栏', min: 1, max: 4, value: 2 }, 3), '几栏：3');
  const color = { kind: 'color', label: '底色', swatches: [{ value: 'blue', label: '蓝' }, { value: 'keep', label: '原样', asIs: true }], value: 'keep' };
  assert.deepEqual(['blue', 'keep', '#fff'].map((value) => of(color, value)), ['底色：蓝', '底色：原样', '']);
  const text = { kind: 'text', label: '标题', maxLength: 200, value: '' };
  assert.equal(of(text, ''), '标题：（空）');
  assert.equal(of(text, '两\n行'), '标题：两 行');
  assert.equal(of(text, '👨‍👩‍👧'.repeat(20)), `标题：${'👨‍👩‍👧'.repeat(12)}…`);
  assert.equal(of({ kind: 'seed', label: '布局', value: 1 }, 3), '');
});

test('采纳后那一行：说得出值的前三项，没给的按控件现在的值', () => {
  const controls = [
    { id: 's', kind: 'seed', label: '布局', value: 1 },
    { id: 'a', kind: 'toggle', label: '甲', value: true },
    { id: 'b', kind: 'stepper', label: '乙', min: 0, max: 9, value: 4 },
    { id: 'c', kind: 'toggle', label: '丙', value: false },
    { id: 'd', kind: 'toggle', label: '丁', value: false },
  ];
  assert.equal(adoptedWords(controls, { a: false }), '甲：关 · 乙：4 · 丙：关');
  assert.equal(adoptedWords([], {}), '');
});
