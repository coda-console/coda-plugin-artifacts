// 从一份网页换到另一份动到哪几样（lib/html/touched.mjs）：这里核对问的是哪几条选择器；选中了谁要真的画面，在 scripts/html-steps-tune.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { touched } from '../plugin/lib/html/touched.mjs';

const page = (css, body = '<main class="list"><p class="card">甲</p><p class="card">乙</p></main>') => `<!DOCTYPE html><html><head><style>${css}</style></head><body>${body}</body></html>`;
const asks = (from, ...to) => touched(from, to);
const n = (text, tag) => [...text.slice(0, text.indexOf(tag)).matchAll(/<[a-z]/g)].length;

test('改了哪条声明，就问它选中了谁；别的声明不问，只换了先后的不问', () => {
  assert.deepEqual(asks(page('.card{color:red;margin:0}.list{gap:1px}'), page('.card{color:blue;margin:0}.list{gap:1px}')), [{ s: '.card' }]);
  assert.deepEqual(asks(page('.card{color:red;margin:0}'), page('.card{margin:0;color:red}')), []);
  assert.deepEqual(asks(page('.card{color:red}'), page('.card{color:red;margin:3px}')), [{ s: '.card' }], '多出来的');
  assert.deepEqual(asks(page('.card{color:red}.list{gap:1px}'), page('.card{color:red}')), [{ s: '.list' }], '去掉的');
  assert.deepEqual(asks(page('.card{color:red}'), page('.list{color:red}')), [{ s: '.card' }, { s: '.list' }], '换了选择器，两边都算');
  assert.deepEqual(asks(page('.card{color:red}.list{gap:1px}'), page('.card{color:blue}.list{gap:1px}'), page('.card{color:red}.list{gap:2px}'), page('.card{color:pink}.list{gap:1px}')), [{ s: '.card' }, { s: '.list' }], '几份一起问，一样的只问一回');
  assert.deepEqual(asks(page('.card{color:red}'), page('.card{color:red}')), []);
});

test('悬停、伪元素算在元素身上；套着写的展开；媒体条件带上', () => {
  assert.deepEqual(asks(page('.card:hover, .list > :focus-visible,.a::before{color:red}'), page('.card:hover, .list > :focus-visible,.a::before{color:blue}')), [{ s: '.card,.list > *,.a' }]);
  assert.deepEqual(asks(page('::selection{color:red}'), page('::selection{color:blue}')), []);
  assert.deepEqual(asks(page('.a,.b{&:hover{gap:1px}> p{gap:1px}}'), page('.a,.b{&:hover{gap:2px}> p{gap:3px}}')), [{ s: ':is(.a,.b)' }, { s: ':is(.a,.b) > p' }]);
  assert.deepEqual(asks(page('@media (max-width:600px){@supports (gap:1px){.card{gap:1px}}}'), page('@media (max-width:600px){@supports (gap:1px){.card{gap:2px}}}')), [{ s: '.card', m: ['(max-width:600px)'] }]);
});

test('改的是变量：问用到它的，一层套一层的也算，限在它管的那一片里；没人用才问它自己', () => {
  const css = (gap) => `.list{--g:${gap};--pad:calc(var(--g) * 2)}.card{padding:var(--pad)}.other{margin:var( --g , 3px)}.none{color:red}`;
  assert.deepEqual(asks(page(css('1px')), page(css('2px'))), [{ s: '.card', in: ['.list'] }, { s: '.other', in: ['.list'] }]);
  assert.deepEqual(asks(page(':root{--x:1px}'), page(':root{--x:2px}')), [{ s: ':root' }]);
  const body = (w) => `<p style="--w:${w};color:red"><b style="width:var(--w)">甲</b></p>`;
  const [a, b] = ['1px', '2px'].map((w) => page('', body(w)));
  assert.deepEqual(asks(a, b), [{ s: `[data-coda-n="${n(a, '<b ')}"]`, in: [`[data-coda-n="${n(a, '<p')}"]`] }]);
});

test('动画里改了一帧：问用它的；改了字、属性：就是那个元素', () => {
  const css = (o) => `@keyframes spin{from{opacity:${o}}}.a{animation:spin 2s}.b{animation-name:other}.c{animation-name:x, spin}`;
  assert.deepEqual(asks(page(css(0)), page(css(1))), [{ s: '.a' }, { s: '.c' }]);
  const [a, b] = [page('', '<p title="甲">一</p><p>二</p>'), page('', '<p title="乙">一</p><p>三</p>')];
  assert.deepEqual(asks(a, b).map(({ s }) => s).sort(), [2, 3].map((k) => `[data-coda-n="${n(a, '<body') + k - 1}"]`).sort());
});

test('换不了现成画面的（多了一样），说得出原来的哪几样变了', () => {
  const [a, b] = [page('', '<ul><li>一</li></ul><p>二</p>'), page('', '<ul><li>一</li><li>新的</li></ul><p>三</p>')];
  assert.deepEqual(asks(a, b), [{ s: `[data-coda-n="${n(a, '<p>')}"]` }]);
});
