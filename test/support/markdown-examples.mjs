// Markdown 面板的三个例子和一篇周报：测试用，样子（docs/spike/markdown-editor/）和 docs/plan-markdown.md 第 5 节说的是同一份。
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

const setsSource = JSON.stringify(TONES);
// 最不要紧的在前。有两种说法的句子要把两种都给出来：人先换过语气，删的时候照样认得。
const stepsSource = `[
      kit.drop('附录'),
      kit.cut('顺手清理了三个没人用的旧接口。'),
      kit.cut(SETS[4]),
      kit.cut('排查下来是连接池太小，加上一条查询没有走索引。'),
      kit.cut('连接池上限从 50 调到 200。', '订单查询补了联合索引。'),
      kit.cut(SETS[1]),
    ]`;
const orderSource = "inputs.lead === 'context' ? ['背景', '本周结论'] : ['本周结论', '背景']";

const toneControl = {
  id: 'tone', kind: 'choice', label: '语气', value: 'official',
  options: [{ value: 'official', label: '官方' }, { value: 'casual', label: '口语' }],
};
const briefControl = { id: 'brief', kind: 'slider', label: '详略', ends: ['详细', '精简'], min: 0, max: 1, step: 0.01, value: 0 };
const leadControl = {
  id: 'lead', kind: 'choice', label: '开头', look: 'cards', value: 'result',
  options: [
    { value: 'result', label: '先说结论', note: '现在的顺序，赶时间的人看第一段就够' },
    { value: 'context', label: '先说背景', note: '先交代压测的事，再下结论' },
  ],
};

export const TONE = {
  title: '周报的语气',
  controls: [toneControl],
  compute: `function (inputs, artifact, kit) {
    const SETS = ${setsSource};
    return kit.wording(SETS, inputs.tone);
  }`,
};

export const BRIEF = {
  title: '周报的详略',
  controls: [briefControl],
  compute: `function (inputs, artifact, kit) {
    const SETS = ${setsSource};
    return kit.ladder(${stepsSource}, inputs.brief);
  }`,
};

export const LEAD = {
  title: '周报先说什么',
  controls: [leadControl],
  compute: `function (inputs, artifact, kit) {
    return kit.reorder(${orderSource});
  }`,
};

/** 三个合在一块：换说法和删减一起拼，调顺序接在它们后面。 */
export const ALL = {
  title: '周报怎么写',
  controls: [toneControl, briefControl, leadControl],
  compute: `function (inputs, artifact, kit) {
    const SETS = ${setsSource};
    const words = kit.wording(SETS, inputs.tone, { skip: true });
    const shorter = kit.ladder(${stepsSource}, inputs.brief);
    const edited = kit.merge(words, shorter);
    return kit.after(edited).reorder(${orderSource});
  }`,
  presets: [
    { label: '给老板看', inputs: { tone: 'official', brief: 1, lead: 'result' } },
    { label: '发到群里', inputs: { tone: 'casual', brief: 0.5, lead: 'result' } },
  ],
};
