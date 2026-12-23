// Markdown 面板的例子和用到的两篇文档：测试用，样子（docs/spike/markdown-editor/）和 docs/plan-markdown.md 第 5 节说的是同一份。
// compute 是字符串：和助手交进来的一样，原样进 Worker。

export const WEEKLY = `# 发布周报 · 第 12 周

## 本周结论

离线模式可以按原计划在下周四发布。
剩下两个风险都有兜底办法，不需要额外加人。

## 背景

上周压测时，同步接口在两千并发下超时率到了百分之三。
排查下来是连接池太小，加上一条查询没有走索引。
这周两处都改完了，复测超时率降到千分之二以下。

- 连接池上限从 50 调到 200。
- 订单查询补了联合索引。
- 顺手清理了三个没人用的旧接口。

## 风险

支付渠道周四凌晨有例行升级，和发布窗口重叠半小时。
回滚脚本还没有在预发环境完整演练过。

## 下周计划

周一演练回滚，周二冻结代码，周四上午发布。
发布后值班两天，每天下午同步一次指标。

## 附录

压测脚本和原始数据放在团队网盘的“第 12 周”目录里。
`;

/** 同一处话的两种说法：[官方, 口语]。 */
export const TONES = [
  ['离线模式可以按原计划在下周四发布。', '离线模式下周四照常发。'],
  ['剩下两个风险都有兜底办法，不需要额外加人。', '还有俩风险，都有后手，不用加人。'],
  ['这周两处都改完了，复测超时率降到千分之二以下。', '这周俩都修好了，再一测超时不到千分之二。'],
  ['回滚脚本还没有在预发环境完整演练过。', '回滚脚本还没在预发上完整跑过。'],
  ['发布后值班两天，每天下午同步一次指标。', '发完盯两天，每天下午对一下数。'],
].map(([official, casual]) => ({ official, casual }));

// STYLE 和 ADVICE 与技能里的说明书（plugin/skills/markdown/references/tweak-panel.md）逐字一致，test/try-markdown.test.mjs 核对。
const toneControl = {
  id: 'tone', kind: 'choice', label: '语气', value: 'official',
  options: [{ value: 'official', label: '官方' }, { value: 'casual', label: '口语' }],
};
const briefControl = { id: 'brief', kind: 'slider', label: '详略', ends: ['详细', '精简'], min: 0, max: 1, step: 0.01, value: 0 };
const leadControl = {
  id: 'lead', kind: 'choice', label: '开头', look: 'cards', value: 'result',
  options: [
    { value: 'result', label: '先说结论', note: '赶时间的人看第一段就够' },
    { value: 'context', label: '先说背景', note: '先交代压测的事，再下结论' },
  ],
};

export const STYLE = {
  title: '周报的语气和长短',
  controls: [toneControl, briefControl],
  compute: String.raw`function (inputs, artifact, kit) {
  return kit.rewrite([ // 一行一处话；每种语气从长到短，'' 是删掉；at 是滑块走到哪里换短的
    { official: '离线模式可以按原计划在下周四发布。', casual: '离线模式下周四照常发。' },
    { official: ['剩下两个风险都有兜底办法，不需要额外加人。', ''], casual: ['还有俩风险，都有后手，不用加人。', ''], at: 0.9 },
    { official: ['这周两处都改完了，复测超时率降到千分之二以下。', '两处已改完，超时率低于千分之二。'], casual: ['这周俩都修好了，再一测超时不到千分之二。', '俩都修好了，超时不到千分之二。'], at: 0.5 },
    { official: ['顺手清理了三个没人用的旧接口。', ''], at: 0.2 }, // 没写 casual：语气怎么换都是这一句
    { official: ['回滚脚本还没有在预发环境完整演练过。', '回滚脚本尚未完整演练。'], casual: ['回滚脚本还没在预发上完整跑过。', '回滚脚本还没完整跑过。'], at: 0.6 },
    { official: ['发布后值班两天，每天下午同步一次指标。', ''], casual: ['发完盯两天，每天下午对一下数。', ''], at: 0.4 },
  ], {
    tone: inputs.tone === 'official' ? null : inputs.tone, // 停在打开时的值：保持文里现在的语气
    brief: inputs.brief, // 0：保持现在的长短
  });
}`,
};

export const TONE = {
  title: '周报的语气',
  controls: [toneControl],
  compute: String.raw`function (inputs, artifact, kit) {
  if (inputs.tone === 'official') return []; // 停在打开时的值：什么都不写
  return kit.wording([
    { official: '离线模式可以按原计划在下周四发布。', casual: '离线模式下周四照常发。' },
    { official: '剩下两个风险都有兜底办法，不需要额外加人。', casual: '还有俩风险，都有后手，不用加人。' },
    { official: '这周两处都改完了，复测超时率降到千分之二以下。', casual: '这周俩都修好了，再一测超时不到千分之二。' },
    { official: '回滚脚本还没有在预发环境完整演练过。', casual: '回滚脚本还没在预发上完整跑过。' },
    { official: '发布后值班两天，每天下午同步一次指标。', casual: '发完盯两天，每天下午对一下数。' },
  ], inputs.tone, { skip: true }); // 人改过其中一句，别的照样换
}`,
};

export const BRIEF = {
  title: '周报的详略',
  controls: [briefControl],
  compute: String.raw`function (inputs, artifact, kit) {
  return kit.ladder([ // 最不要紧的排最前；0 时一步也不走
    kit.drop('附录'),
    kit.cut('顺手清理了三个没人用的旧接口。'),
    kit.cut(['发布后值班两天，每天下午同步一次指标。', '发完盯两天，每天下午对一下数。']), // 换过语气的也认得
    kit.cut('排查下来是连接池太小，加上一条查询没有走索引。'),
    kit.cut('连接池上限从 50 调到 200。', '订单查询补了联合索引。'),
    kit.cut(['剩下两个风险都有兜底办法，不需要额外加人。', '还有俩风险，都有后手，不用加人。']),
  ], inputs.brief);
}`,
};

export const LEAD = {
  title: '周报先说什么',
  controls: [leadControl],
  compute: String.raw`function (inputs, artifact, kit) {
  return inputs.lead === 'result' ? [] : kit.reorder(['背景', '本周结论']);
}`,
};

/** 一篇改造方案：建议排在后面，只说了「方案三」。 */
export const PLAN = `# 图片上传改造方案

## 背景

现在整张图片一次传给服务端，网络一断就得从头再传。
9 月，10 MB 以上的图片首次上传失败率为 17%。

## 可选的方案

- 方案一：只调大超时时间，半天能做完。
- 方案二：自己做分片上传，预计两周。
- 方案三：客户端把图片分片直传到对象存储，预计一周。

## 建议

建议采用方案三。
原接口保留三个月，旧版客户端照常可用。

## 附录

失败率按首次上传统计。
`;

export const ADVICE = {
  title: '方案先说什么',
  controls: [
    { id: 'lead', kind: 'choice', label: '开头', look: 'cards', value: 'background', options: [{ value: 'background', label: '按原顺序' }, { value: 'advice', label: '建议先行', note: '只看开头也知道要做什么' }] },
  ],
  compute: String.raw`function (inputs, artifact, kit) {
  if (inputs.lead === 'background') return [];
  // 原话只说「方案三」，提到前面时读者还没看到它是什么，补全。
  const said = kit.wording({ short: '建议采用方案三。', full: '建议采用方案三：客户端把图片分片直传到对象存储。' }, 'full', { skip: true });
  return kit.after(said).reorder(['建议', '背景', '可选的方案']);
}`,
};

// 三个合在一块（样子和走查用）：换说法和删减一起拼，调顺序接在它们后面。每个控件停在打开时的值就不写东西。
const stepsSource = /kit\.ladder\(\[[^\n]*\n([\s\S]*?)\n  \], inputs\.brief\)/.exec(BRIEF.compute)[1];

export const ALL = {
  title: '周报怎么写',
  controls: [toneControl, briefControl, leadControl],
  compute: `function (inputs, artifact, kit) {
    const SETS = ${JSON.stringify(TONES)};
    const words = inputs.tone === 'official' ? [] : kit.wording(SETS, inputs.tone, { skip: true });
    const edited = kit.merge(words, kit.ladder([
${stepsSource}
    ], inputs.brief));
    return inputs.lead === 'result' ? edited : kit.after(edited).reorder(['背景', '本周结论']);
  }`,
  presets: [
    { label: '给老板看', inputs: { tone: 'official', brief: 1, lead: 'result' } },
    { label: '发到群里', inputs: { tone: 'casual', brief: 0.5, lead: 'result' } },
  ],
};
