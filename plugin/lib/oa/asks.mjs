// 由 scripts/build-board-core.mjs 从 vendor/open-artifacts/ 打包，不要手改。源码起点是 Open Artifacts 0.26.3（提交 d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954），
// 之后由 Coda Artifacts 直接修改，改动见同目录的 CHANGES.md。Open Artifacts 以 Apache-2.0 许可发布（Copyright 2026 Jim Liu 宝玉），见同目录的 LICENSE、NOTICE。
const PICK = "给几个我挑";
const WHOLE_ASKS = { see: "帮我看看哪里能更好", dials: "给我几颗旋钮" };
const clash = (a, b) => a.id !== b.id && (a.row === b.row && a.one !== void 0 && a.one === b.one || a.back === "copy" || b.back === "copy");
const MARKS = /([，。、；：！？,.;:!?\n]+)/;
const pieces = (text) => text.split(MARKS);
const bits = (text) => pieces(text).filter((_, i) => i % 2 === 0).map((one) => one.trim()).filter(Boolean);
const COMMON = new Set("的了把它一点这那更个给我不要让");
function addTo(text, say) {
  const kept = text.replace(/[\s，,、；;。.]+$/, "");
  return kept ? `${kept}，${say}。` : `${say}。`;
}
function dropFrom(text, say) {
  const parts = pieces(text);
  const at = parts.findIndex((one, i) => i % 2 === 0 && one.trim() === say);
  if (at < 0) return text;
  const more = parts.slice(at + 2).some((one, i) => i % 2 === 0 && one.trim() !== "");
  if (more) parts.splice(at, 2);
  else if (at > 0) parts.splice(at - 1, 2);
  else parts.splice(at, 2);
  const left = parts.join("");
  return bits(left).length > 0 ? left : "";
}
const ALWAYS = () => true;
function createAsks(rows, { see, dials, most = { rows: 6, words: 5 } } = {}) {
  const names = /* @__PURE__ */ new Map();
  const all = rows.flatMap((row) => {
    const about = (title, say, more = "") => `${title} ${say} ${more} ${row.title} ${row.description}`;
    const own = row.words.map((word) => {
      const say = word.say ?? `${row.title}${word.title}`;
      names.set(`${row.name}.${word.name}`, `${word.title} ${say} ${word.find ?? ""}`);
      return {
        id: `${row.name}.${word.name}`,
        row: row.name,
        rowTitle: row.title,
        title: word.title,
        say,
        ...word.one === void 0 ? {} : { one: word.one },
        back: word.back ?? "edit",
        on: word.on ?? row.on,
        about: about(word.title, say, word.find)
      };
    });
    if (row.pick === void 0) return own;
    return [...own, { id: `${row.name}.pick`, row: row.name, rowTitle: row.title, title: PICK, say: row.pick, back: "pick", on: row.on, about: about(PICK, row.pick) }];
  });
  const rowsFor = (kind, useful = ALWAYS) => rows.map(({ name, title, description }) => ({ name, title, description, words: all.filter((one) => one.row === name && one.on.includes(kind) && useful(one.id) !== false) })).filter(({ words }) => words.length > 0);
  const whole = { see, dials };
  const hasWhole = (which, kind) => whole[which]?.includes(kind) ?? true;
  const wholeFor = (kind, useful = ALWAYS) => ["see", "dials"].filter((which) => hasWhole(which, kind) && useful(which) !== false);
  const wordsIn = (text) => {
    const has = new Set(bits(text));
    return all.filter((one) => has.has(one.say));
  };
  const asksIn = (text, on, useful = ALWAYS) => {
    const only = wholeFor(on, useful).find((which) => WHOLE_ASKS[which] === text.trim() && useful(which) === true);
    return { on, words: only ? [only] : wordsIn(text).filter((one) => one.on.includes(on) && useful(one.id) === true).map(({ id }) => id) };
  };
  const typingOf = (text) => {
    const last = (pieces(text).at(-1) ?? "").trim();
    return all.some((one) => one.say === last) ? "" : last;
  };
  const match = (bit) => {
    const letters = [...bit];
    if (letters.every((one) => COMMON.has(one))) return [];
    const pairs = letters.slice(1).map((one, i) => letters[i] + one).filter((pair) => ![...pair].every((one) => COMMON.has(one)));
    const score = (one) => (one.about.includes(bit) ? 10 : 0) + (one.title.includes(bit) ? 5 : 0) + (names.get(one.id)?.includes(bit) ? 3 : 0) + 2 * pairs.filter((pair) => one.about.includes(pair)).length;
    return all.map((one, at) => ({ one, at, by: score(one) })).filter(({ by }) => by >= 2).sort((a, b) => b.by - a.by || a.at - b.at).slice(0, 5).map(({ one }) => one);
  };
  const check = () => {
    const wrong = [];
    const twice = (list) => list.filter((one, i) => list.indexOf(one) !== i);
    for (const id of twice(all.map((one) => one.id))) wrong.push(`编号 ${id} 有两个`);
    for (const say of twice(all.map((one) => one.say))) wrong.push(`说法「${say}」有两个`);
    for (const { id, say } of all) if (bits(say).length !== 1 || pieces(say).length !== 1) wrong.push(`${id} 的说法「${say}」里有标点`);
    for (const row of rows) {
      const ones = row.words.flatMap(({ one }) => one === void 0 ? [] : [one]);
      for (const one of new Set(ones)) if (ones.filter((other) => other === one).length < 2) wrong.push(`${row.name} 里 one 是 ${one} 的只有一个词`);
    }
    for (const kind of new Set(all.flatMap(({ on }) => on))) {
      const shown = rowsFor(kind);
      if (shown.length > most.rows) wrong.push(`${kind} 有 ${shown.length} 行`);
      for (const { name, words } of shown) if (words.filter(({ back }) => back !== "pick").length > most.words) wrong.push(`${kind} 的 ${name} 超过 ${most.words} 个词`);
    }
    return wrong;
  };
  return { all, rowsFor, wholeFor, wordsIn, asksIn, match, typingOf, check };
}
const WHOLE = ["whole", "photo"];
const AREA = ["area"];
const IMAGE_ASKS = [
  // 裁剪排头一个：明暗照裁完的量，字、暗角照裁完的边摆。
  {
    name: "crop",
    title: "裁剪",
    description: "构图、比例、水平",
    on: WHOLE,
    pick: "裁几个给我挑",
    words: [
      { name: "level", title: "摆平", say: "把画面摆平", back: "dial", find: "歪了 水平 地平线 转正" },
      { name: "tight", title: "裁紧一点", say: "裁紧一点", back: "dial", find: "裁掉 太空 近一点 放大主角" }
    ]
  },
  {
    name: "light",
    title: "明暗",
    description: "曝光、高光、阴影、对比",
    on: [...WHOLE, ...AREA],
    words: [
      { name: "lift", title: "救回暗处", say: "把暗的地方救回来", on: WHOLE, back: "dial", find: "太暗 看不清 暗部 黑乎乎" },
      { name: "hold", title: "压住过亮", say: "把太亮的地方压住", on: WHOLE, back: "dial", find: "太亮 过曝 刺眼" },
      { name: "up", title: "提亮", say: "这一块提亮", one: "light", on: AREA, back: "dial", find: "太暗 亮一点" },
      { name: "down", title: "压暗", say: "这一块压暗", one: "light", on: AREA, back: "dial", find: "太亮 暗一点" },
      { name: "clear", title: "更通透", say: "画面更通透", back: "dial", find: "灰蒙蒙 发灰 有雾" }
    ]
  },
  {
    name: "color",
    title: "颜色",
    description: "白平衡、饱和度、色调",
    on: [...WHOLE, ...AREA],
    pick: "颜色给几个我挑",
    words: [
      { name: "warm", title: "偏暖", one: "temperature", back: "dial", find: "太冷 黄一点" },
      { name: "cool", title: "偏冷", one: "temperature", back: "dial", find: "太黄 蓝一点" },
      { name: "vivid", title: "更鲜", one: "saturation", on: WHOLE, back: "dial", find: "鲜艳 太淡" },
      { name: "sky", title: "把天提蓝一点", say: "把天提蓝一点", on: WHOLE, back: "dial", find: "天空 蓝天 天发白" },
      { name: "mono", title: "黑白", say: "变成黑白", one: "saturation", on: WHOLE },
      { name: "fade", title: "褪成黑白", say: "褪成黑白", on: AREA }
    ]
  },
  {
    name: "focus",
    title: "突出",
    description: "视觉重心、主次、暗角",
    on: [...WHOLE, ...AREA],
    words: [
      { name: "star", title: "托出主角", say: "把主角托出来", on: WHOLE, back: "dial", find: "重点 主体 不突出" },
      { name: "corners", title: "四角压暗", say: "四角压暗", on: WHOLE, back: "dial", find: "暗角" },
      { name: "loud", title: "更抢眼", say: "让它更抢眼", one: "weight", on: AREA, back: "dial", find: "显眼 醒目" },
      { name: "quiet", title: "别抢眼", say: "让它别抢眼", one: "weight", on: AREA, back: "dial", find: "低调 太显眼" },
      { name: "backdrop", title: "只调背景", say: "只把背景压暗一点", on: AREA, back: "dial", find: "外面 后面 虚化 主体不动" },
      { name: "cut", title: "抠出来", say: "把主体抠出来", one: "area", find: "去背景 透明 白底 抠图" },
      { name: "swap", title: "换个背景", say: "换个背景", one: "area", back: "dial", find: "换背景 纯色 渐变 糊掉" }
    ]
  },
  {
    name: "title",
    title: "字",
    description: "标题、文案、排版",
    on: WHOLE,
    pick: "标题给几个我挑",
    words: [{ name: "line", title: "配一行标题", say: "配一行标题", back: "dial", find: "写一行 加字" }]
  },
  {
    name: "words",
    title: "字句",
    description: "文案",
    on: ["text"],
    pick: "字句给几个我挑",
    words: [{ name: "short", title: "短一点", find: "太长" }, { name: "lively", title: "活泼一点", find: "有趣 太严肃" }]
  },
  {
    name: "look",
    title: "样子",
    description: "字号、粗细、颜色、光晕",
    on: ["text"],
    pick: "字的样子给几个我挑",
    words: [
      { name: "bold", title: "更显眼", say: "字更显眼", one: "weight", back: "dial", find: "大一点 粗一点 看不清" },
      { name: "calm", title: "更安静", say: "字更安静", one: "weight", back: "dial", find: "小一点 轻一点" },
      { name: "suit", title: "和画面更配", say: "字和画面更配", find: "不搭 协调" }
    ]
  },
  {
    name: "spot",
    title: "位置",
    description: "对齐、留白、避让",
    on: ["text"],
    words: [{ name: "dodge", title: "躲开主角", say: "躲开主角", find: "挡住 让开" }, { name: "align", title: "和别的字对齐", say: "和别的字对齐", find: "歪了 不齐" }]
  },
  {
    name: "place",
    title: "位置",
    description: "对齐、留白、避让",
    on: ["picture"],
    words: [
      { name: "aside", title: "挪到不挡的地方", say: "挪到不挡的地方", one: "at", find: "挡住 让开" },
      { name: "corner", title: "放角上", say: "放到角上", one: "at", find: "角落" }
    ]
  },
  {
    name: "blend",
    title: "融进去",
    description: "匹配颜色、投影",
    on: ["picture"],
    words: [
      { name: "match", title: "光色跟上底图", say: "光色跟上底图", back: "dial", find: "不协调 太跳" },
      { name: "shadow", title: "加点影子", say: "加点影子", back: "dial", find: "投影 飘着" }
    ]
  }
];
const PARTS = ["part", "parts"];
const SEVERAL = ["parts"];
const MODEL_ASKS = [
  {
    name: "color",
    title: "颜色",
    description: "深浅、浓淡、配色",
    on: ["whole", ...PARTS],
    pick: "颜色给几个我挑",
    words: [
      // 配套排头一个：先定颜色，再调深浅。
      { name: "match", title: "配成一套", say: "颜色配成一套", on: SEVERAL, find: "统一 一样 协调 不搭" },
      { name: "darker", title: "更暗", one: "light", back: "dial", find: "深一点 太亮 太浅" },
      { name: "lighter", title: "更亮", one: "light", back: "dial", find: "浅一点 太暗 太深" },
      { name: "vivid", title: "更鲜", one: "saturation", back: "dial", find: "鲜艳 太淡 太灰" },
      { name: "muted", title: "更素", one: "saturation", back: "dial", find: "淡一点 太艳 低调" }
    ]
  },
  {
    name: "finish",
    title: "质感",
    description: "粗糙、反光、金属",
    on: PARTS,
    words: [
      { name: "metal", title: "像金属", say: "做成像金属", back: "dial", find: "铁 铜 不锈钢" },
      { name: "gloss", title: "亮面一点", say: "亮面一点", one: "rough", back: "dial", find: "光滑 反光 抛光" },
      { name: "matte", title: "哑一点", say: "哑一点", one: "rough", back: "dial", find: "磨砂 太反光 亚光" }
    ]
  },
  {
    name: "size",
    title: "大小",
    description: "缩放",
    on: PARTS,
    words: [
      { name: "bigger", title: "大一点", say: "大一点", one: "size", back: "dial", find: "放大 太小" },
      { name: "smaller", title: "小一点", say: "小一点", one: "size", back: "dial", find: "缩小 太大" }
    ]
  },
  {
    name: "place",
    title: "摆放",
    description: "角度、落地、间距、对齐",
    on: PARTS,
    words: [
      { name: "upright", title: "摆正", say: "摆正", find: "歪了 斜了 转回来" },
      { name: "settle", title: "放稳", say: "放稳", find: "悬着 飘着 落地 浮空" },
      // 排整齐在前：先对齐、匀开，再说松紧。
      { name: "row", title: "排整齐", say: "排整齐", on: SEVERAL, find: "对齐 一排 间隔 乱" },
      { name: "closer", title: "靠拢", say: "靠拢一点", one: "gap", on: SEVERAL, back: "dial", find: "太散 近一点 挤" },
      { name: "apart", title: "分开", say: "分开一点", one: "gap", on: SEVERAL, back: "dial", find: "太挤 远一点 散开" }
    ]
  }
];
const BOARD_WHOLE = {
  see: ["whole", "note", "several", "frame", "picture"],
  dials: ["whole", "note", "several", "frame"]
};
const BOARD_ASKS = [
  {
    name: "tidy",
    title: "整理",
    description: "归类、去重、对齐",
    on: ["whole", "frame", "several"],
    words: [
      { name: "sort", title: "归类分区", say: "按内容归类分好区", on: ["whole"], find: "分组 分类 乱 框起来 标题" },
      // 六张以上
      { name: "dedupe", title: "并掉重复的", say: "把重复的并掉", on: ["whole", "frame"], find: "去重 一样的" },
      // 三张以上
      { name: "align", title: "排整齐", say: "排整齐", on: ["whole", "frame"], find: "对齐 间距 歪" },
      // 三件以上（箭头、分区、笔迹、贴纸不算）；选几样时页面自己有对齐
      { name: "merge", title: "合成一张", say: "合成一张", on: ["several"], find: "合并 归到一起" },
      // 两张以上
      { name: "grid", title: "做成表格", say: "做成一张表格", on: ["several"], find: "列表 对比 一行一个" }
      // 三张以上
    ]
  },
  {
    name: "clear",
    title: "讲清楚",
    description: "关系、先后、小结",
    on: ["whole", "frame", "several"],
    words: [
      { name: "link", title: "连上关系", say: "用箭头连上关系", on: ["whole", "several"], find: "箭头 连接 依赖" },
      // 两张以上
      { name: "flow", title: "排成流程", say: "照先后排成流程", on: ["several"], find: "步骤 顺序" },
      // 三张以上
      { name: "brief", title: "写个小结", say: "旁边写个小结", on: ["whole", "frame"], find: "总结 概括 结论" }
      // 三张以上
    ]
  },
  {
    name: "line",
    title: "说法",
    description: "长短、好不好懂",
    on: ["note"],
    pick: "换几个说法给我挑",
    words: [
      { name: "short", title: "短一点", say: "说短一点", find: "放不下 太长" },
      // 二十个字以上
      { name: "plain", title: "更好懂", say: "说得更好懂", find: "白话 术语" }
      // 十个字以上
    ]
  },
  {
    name: "think",
    title: "往下想",
    description: "发散、拆解",
    on: ["several", "note"],
    words: [
      { name: "more", title: "再想几个", say: "照这个再想几个", find: "头脑风暴 发散 点子" },
      { name: "split", title: "拆成几张", say: "拆成几张", on: ["note"], find: "细化 分解 步骤" }
      // 二十个字以上
    ]
  },
  {
    name: "photo",
    title: "图里的",
    description: "照片、截图、手绘",
    on: ["picture"],
    words: [
      { name: "redraw", title: "照着画出来", say: "照图画成能改的", find: "手绘 识别 转成形状" },
      // 图是 PNG、JPEG、WebP（画的 SVG 插图不出）
      { name: "text", title: "抄出字来", say: "把图里的字抄出来", find: "识别 文字 提取" }
      // 同「照着画出来」
    ]
  },
  {
    name: "check",
    title: "挑毛病",
    description: "矛盾、断头",
    on: ["whole"],
    words: [
      { name: "clash", title: "说不通的", say: "挑出说不通的", back: "point", find: "矛盾 冲突" },
      // 三张以上
      { name: "loose", title: "没接上的", say: "挑出没接上的", back: "point", find: "孤立 断头 悬空" }
      // 板上有箭头
    ]
  },
  {
    name: "copy",
    title: "另存一份",
    description: "换一种格式",
    on: ["whole", "frame"],
    words: [
      { name: "doc", title: "写成文档", say: "另存一份写成文档", back: "copy", find: "markdown 报告 纪要" },
      { name: "todo", title: "列成清单", say: "另存一份列成清单", back: "copy", find: "待办 任务" }
    ]
  }
];
export {
  BOARD_ASKS,
  BOARD_WHOLE,
  IMAGE_ASKS,
  MODEL_ASKS,
  PICK,
  WHOLE_ASKS,
  addTo,
  clash,
  createAsks,
  dropFrom,
  pieces
};
