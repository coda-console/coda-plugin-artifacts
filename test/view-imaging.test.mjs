// 诊断面板里「算图能不能用」这一行（view/host/probes.mjs 的 imagingCheck）：只给人打开的面板问，自动存的那份不问、不让模块起进程。
import assert from 'node:assert/strict';
import test from 'node:test';

const window = { coda: { platform: 'mac' }, isSecureContext: false, sessionStorage: { setItem() {}, removeItem() {} } };
Object.assign(globalThis, {
  __codaArtifacts: { errors: [], workers: [], csp: [], shims: {}, sync: null, steps: [], boot: null },
  window,
  location: { href: 'coda-view://view/view/index.html' }, self: { origin: 'null' }, document: { baseURI: 'coda-view://view/view/index.html' },
});

const { imagingCheck, panelChecks, runChecks } = await import('../plugin/view/host/probes.mjs');

async function withFetch(answer, run) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push(String(url));
    return answer(url, init);
  };
  try {
    return { got: await run(), asked };
  } finally {
    globalThis.fetch = real;
  }
}

const imaging = (asked) => asked.filter((url) => url.includes('imaging'));

test('问模块一次；能用记通过', async () => {
  const { got, asked } = await withFetch(async () => Response.json({ ok: true, detail: '能用（共 3 毫秒）' }), imagingCheck);
  assert.deepEqual(asked, ['coda-view://service/imaging/check']);
  assert.deepEqual(got, { id: 'imaging', label: '算图能不能用', status: 'pass', detail: '能用（共 3 毫秒）' });
});

test('不能用算不通过：图片打不开、也改不了', async () => {
  const { got } = await withFetch(async () => Response.json({ ok: false, detail: '不能用：库没装上（jpeg-js）' }), imagingCheck);
  assert.equal(got.status, 'fail');
  assert.equal(got.detail, '不能用：库没装上（jpeg-js）。图片打不开、也改不了，别的照常');
});

test('没问到模块只记一笔，不说图片打不开', async () => {
  const { got } = await withFetch(async () => { throw new TypeError('Load failed'); }, imagingCheck);
  assert.equal(got.status, 'info');
  assert.match(got.detail, /^没问到模块：连不上插件$/);
  assert.doesNotMatch(got.detail, /图片/);
});

const trace = { ...globalThis.__codaArtifacts, format: null };

test('面板要的整份报告带这一行', async () => {
  const { got, asked } = await withFetch(async () => Response.json({ ok: true, detail: '能用' }), () => panelChecks({ trace, viewBase: 'coda-view://view/' }));
  assert.equal(imaging(asked).length, 1);
  assert.equal(got.checks.at(-1).id, 'imaging');
  assert.ok(got.meta);
});

// 启动慢了、出错了自动存报告时跑的是 runChecks（shell.mjs 的 autoEvidence）。
test('runChecks 不问算图', async () => {
  const { got, asked } = await withFetch(async () => Response.json({}), () => runChecks({ trace, viewBase: 'coda-view://view/' }));
  assert.ok(got.checks.length > 5);
  assert.deepEqual(imaging(asked), []);
  assert.ok(!got.checks.some((one) => one.id === 'imaging'));
});
