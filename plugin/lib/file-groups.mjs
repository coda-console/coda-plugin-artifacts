// 「全部文件」这一页怎么分段、哪些收起来。纯函数，只看路径（docs/design.md 的「全部文件」）。

const words = (name) => name.replace(/\.[^.]*$/, '').split(/[-_. ]+/).filter(Boolean);
const LICENSE = /^(?:licen[cs]es?|copying|notices?)$/i;
const LICENSE_TAIL = /^(?:mit|apache|bsd|gpl|lgpl|agpl|mpl|isc|ofl|cc|cc0|by|sa|nc|zh|en|cn|third|party|licen[cs]es?|notices?|\d.*)$/i;

// 整个名字就是许可证（LICENSE-MIT、THIRD_PARTY_NOTICES），或以它的大写结尾（react-LICENSE、geom__THIRD-PARTY-NOTICES）；notice-board、choose-a-license 不算。
function isLicense(name) {
  const all = words(name);
  const from = /^third$/i.test(all[0]) && /^party$/i.test(all[1]) ? 2 : 0;
  if (LICENSE.test(all[from]) && all.slice(from + 1).every((word) => LICENSE_TAIL.test(word))) return true;
  const last = all.at(-1) ?? '';
  return LICENSE.test(last) && last === last.toUpperCase();
}

const BUILT = '构建产物';
const PAGE = /\.html?$/i;
const PICTURE = /\.(?:jpe?g|png|webp|heic|heif)$/i;
// 装图标的目录：网站的 icons、favicons，苹果和安卓工程里名字定死的那几种。
const ICON_DIR = /^(?:icons|favicons|mipmap-.*|drawable-.*)$|\.(?:appiconset|imageset)$/;
// 图标工具定的名字；icon-192、icon_32x32@2x 这种。叫 logo 的不算，那多半是人的东西。
const ICON_NAME = /^(?:favicon|apple-touch-icon|android-chrome|mstile)|^icon[-_]\d+(?:x\d+)?(?:@\dx)?\.[^.]+$/i;
// 打包、测试覆盖率、文档站的工具写出来的目录，名字是工具定的。public、site、docs、out 不算：人也把自己写的网页放在里面。
const BUILT_DIR = /^(?:dist|build|_build|_site|target|coverage|htmlcov|lcov-report|playwright-report|test-results|storybook-static|typedoc|javadoc|jsdoc)$/;

/**
 * 收起来的原因，从上往下先对上的算。`dirs` 是全小写的各级文件夹名，`name` 是文件名。看名字的几条只管 .md：别的格式碰巧叫这个名字的是人写的内容。
 * 构建产物只管网页和图片：一次能写出成百上千份的是它们，这些目录里的文档、白板多半是人放的。图标只管图片。
 * `bulk`：一次写出一大批的，不因为占了多数就放回来（见 setAside）。
 */
const RULES = [
  { why: BUILT, bulk: true, test: ({ dirs, name }) => (PAGE.test(name) || PICTURE.test(name)) && dirs.some((dir) => BUILT_DIR.test(dir)) },
  { why: '图标', bulk: true, test: ({ dirs, name }) => PICTURE.test(name) && (ICON_NAME.test(name) || dirs.some((dir) => ICON_DIR.test(dir))) },
  { why: '测试数据', test: ({ dirs }) => dirs.some((dir) => /^(?:tests?|__tests__|fixtures?|__fixtures__|testdata|snapshots|__snapshots__)$/.test(dir)) },
  { why: '许可证', test: ({ dirs, name }) => dirs.some((dir) => /^licen[cs]es?$/.test(dir)) || (/\.md$/i.test(name) && isLicense(name)) },
  { why: '改动清单', test: ({ name }) => /^(?:changes|changelog|source|history)\.md$/i.test(name) },
  { why: '助手的技能', test: ({ dirs, name }) => name === 'SKILL.md' || dirs.includes('skills') },
];

/** 按路径该不该收起来：原因，或 null。 */
export function asideOf(path) {
  const parts = path.split('/');
  const name = parts.pop();
  const dirs = parts.map((dir) => dir.toLowerCase());
  return RULES.find((rule) => rule.test({ dirs, name }))?.why ?? null;
}

const count = (list) => {
  const totals = new Map();
  for (const one of list) totals.set(one, (totals.get(one) ?? 0) + 1);
  return totals;
};

/**
 * 给每个文件定收不收：`files` 是 [{ path, format, ... }]，`changed(path)` 回答在这里打开后改过没有。回答同样的一列，每个多带 aside（原因或 null）。
 * 两条例外：在这里改过的不收；一种格式里收走一半以上（含刚好一半）时，占得最多的那一类不收（一样多取规则里靠前的），免得专写技能、写测试说明的目录看着是空的。
 * 成批写出来的（bulk）不参加后一条：几百份覆盖率报告、一套二十几张的图标放回来，人写的那几份就找不到了。这种格式里只有它们时才放回来一类。
 */
export function setAside(files, changed = () => false) {
  const why = files.map(({ path }) => {
    const reason = asideOf(path);
    return reason && !changed(path) ? reason : null;
  });
  const back = new Map(); // 格式 → 不收的那一类
  for (const [format, all] of count(files.map((one) => one.format))) {
    const reasons = count(why.filter((reason, at) => reason && files[at].format === format));
    const [bulk, others] = [true, false].map((of) => RULES.filter((rule) => Boolean(rule.bulk) === of && reasons.has(rule.why)));
    const sum = (rules) => rules.reduce((total, { why }) => total + reasons.get(why), 0);
    const rest = all - sum(bulk); // 不是成批写出来的有几个
    const [pool, of] = rest > 0 ? [others, rest] : [bulk, all];
    const hidden = sum(pool);
    if (hidden === 0 || hidden * 2 < of) continue;
    const most = Math.max(...pool.map(({ why }) => reasons.get(why)));
    back.set(format, pool.find(({ why }) => reasons.get(why) === most).why);
  }
  return files.map((one, at) => ({ ...one, aside: why[at] === back.get(one.format) ? null : why[at] }));
}

/** 原因按规则的先后排，不重复。 */
export const reasonsOf = (files) => RULES.map((rule) => rule.why).filter((why) => files.some((one) => one.aside === why));
