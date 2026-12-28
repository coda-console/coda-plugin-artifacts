// Mermaid 的样本：各种图各一份、专挑容易对错的写法、写错的、使坏的、普通的，和造随机样本的。单测（test/mermaid-*.test.mjs）和测试台（harness-mermaid.mjs）共用。

/** 每种图一份。 */
export const KINDS = {
  流程图: `flowchart TD\n  A["开始 <b>粗</b>"] --> B{判断?}\n  B -->|是| C[/处理/]\n  subgraph 组 [一组]\n    C --> D[("库<br/>两行")]\n  end\n  D --> E["\`**粗** *斜*\`"]`,
  'graph 旧写法': `graph LR\n  甲 --> 乙[乙 名]\n  乙 -.-> 丙((丙))`,
  'flowchart-elk': `flowchart-elk LR\n  甲 --> 乙\n  乙 --> 丙`,
  泳道: `swimlane-beta LR\n  subgraph a [前端]\n    x[点一下]\n  end\n  subgraph b [后端]\n    y[存下来]\n  end\n  x --> y`,
  时序图: `sequenceDiagram\n  actor 用户\n  participant S as 服务\n  用户->>S: 打开 #35;1\n  activate S\n  Note over 用户,S: 等一下\n  S-->>用户: 好\n  deactivate S\n  loop 每分钟\n    S->>S: 检查\n  end`,
  类图: `classDiagram\n  class 动物 {\n    +String 名字\n    +叫() void\n  }\n  动物 <|-- 狗 : 继承\n  class 盒子~T~`,
  状态图: `stateDiagram-v2\n  [*] --> 空闲\n  空闲 --> 运行: 开始\n  state 运行 {\n    a --> b\n  }\n  运行 --> [*]\n  note right of 空闲: 备注`,
  '状态图 旧': `stateDiagram\n  [*] --> 空闲\n  空闲 --> [*] : 完`,
  关系图: `erDiagram\n  客户 ||--o{ 订单 : 下单\n  客户 {\n    string 名字 PK "主键"\n  }`,
  甘特图: `gantt\n  title 计划\n  dateFormat YYYY-MM-DD\n  section 设计\n  画图 :done, a1, 2026-01-01, 5d\n  评审 :after a1, 3d\n  发布 :milestone, 2026-01-10, 0d`,
  饼图: `pie showData title 占比\n  "甲" : 40\n  "乙" : 60`,
  象限图: `quadrantChart\n  title 取舍\n  x-axis 便宜 --> 贵\n  y-axis 慢 --> 快\n  quadrant-1 做\n  quadrant-2 再想\n  quadrant-3 不做\n  quadrant-4 以后\n  方案甲: [0.3, 0.6]\n  方案乙: [0.7, 0.8]`,
  折线柱状: `xychart-beta\n  title "销量"\n  x-axis ["一月", "二月", "三月"]\n  y-axis "数" 0 --> 100\n  bar [30, 60, 90]\n  line [20, 50, 80]`,
  需求图: `requirementDiagram\n  requirement "要快" {\n    id: 1\n    text: "打开要快"\n    risk: high\n    verifymethod: test\n  }\n  element "首页" {\n    type: page\n  }\n  "首页" - satisfies -> "要快"`,
  思维导图: `mindmap\n  root((中心))\n    起因\n      历史\n    做法[方框里]`,
  时间线: `timeline\n  title 经过\n  section 前期\n    2024 : 起头 : 找人\n    2025 : 做`,
  旅程: `journey\n  title 一天\n  section 上午\n    写字: 5: 我\n    开会: 2: 我, 他\n  section 下午\n    散步: 4: 我`,
  提交图: `gitGraph\n  commit id: "起头"\n  branch "开发"\n  checkout "开发"\n  commit id: "改" tag: "v1"\n  checkout main\n  merge "开发"`,
  看板: `kanban\n  todo[要做]\n    t1[写说明]\n    t2[画图]\n  done[做完]\n    t3[试过]`,
  桑基: `sankey-beta\n\nfrom,to,10\nfrom,other,5\nto,last,10`,
  报文: `packet-beta\n  title 报文\n  0-15: "来源口"\n  16-31: "去处口"\n  32-63: "序号"`,
  雷达: `radar-beta\n  title 能力\n  axis a["快"], b["稳"], c["省"]\n  curve x["甲"]{3, 4, 5}\n  curve y["乙"]{5, 2, 3}\n  max 5`,
  方块: `block-beta\n  columns 3\n  a["甲"] b["乙"]:2\n  c["丙"] space d["丁"]\n  a --> d`,
  树: `treeView-beta\n  "根"\n    "一支"\n      "叶子"\n    "两支"`,
  架构: `architecture-beta\n  group api(cloud)[接口]\n  service db(database)[库] in api\n  service srv(server)[服务] in api\n  db:L -- R:srv`,
  事件: `eventmodeling\n\ntf 01 ui CartUI\ntf 02 cmd AddItem\ntf 03 evt ItemAdded`,
  鱼骨: `ishikawa-beta\n  慢\n    机器\n      旧\n    人\n      少`,
  韦恩: `venn-beta\n  title 重合\n  set A["甲"]\n  set B["乙"]\n  union A,B["都有"]`,
  矩形树: `treemap-beta\n"全部"\n  "甲": 10\n  "乙"\n    "乙一": 5\n    "乙二": 8`,
  沃德利: `wardley-beta\ntitle 茶\nanchor Customer [0.95, 0.6]\ncomponent Tea [0.7, 0.5]\ncomponent Water [0.3, 0.8]\nCustomer -> Tea\nTea -> Water`,
  肯尼芬: `cynefin-beta\n  title 分类\n  complex\n    "试了才知道"\n  clear\n    "照做"`,
  铁路: `railroad-beta\ntitle "写法"\nrule = sequence(terminal("a"), nonterminal("数")) ;`,
  'EBNF 铁路': `railroad-ebnf-beta\nexpr = term , { "+" , term } ;\nterm = "a" | "b" ;`,
  'ABNF 铁路': `railroad-abnf-beta\nexpr = term *( "+" term ) ;\nterm = "a" / "b" ;`,
  'PEG 铁路': `railroad-peg-beta\nexpr <- term ("+" term)* ;\nterm <- "a" / "b" ;`,
  C4: `C4Context\n  title 系统\n  Person(a, "用户", "用它的人")\n  System(b, "系统", "做事")\n  Rel(a, b, "用", "HTTPS")`,
  信息: `info`,
  公式: `flowchart LR\n  A["$$x^2 + \\\\frac{1}{2}$$"] --> B[普通]`,
  图标: `flowchart LR\n  A["fa:fa-car 车"] --> B@{ icon: "fa:user", form: "square", label: "人" }`,
};

/** 对位置容易对错的写法。 */
export const SAMPLES = {
  flow1: `flowchart TD
  %% 开始 只是说明，不是格子
  A[开始] --> B{要不要继续?}
  B -->|是| C[处理<br/>第二行]
  B -->|否| D[结束]
  C -->|是| E((开始))
  a --> ab
  ab --> A
  subgraph 外面 [外面一层]
    subgraph in1["里面 一层"]
      F(["圆角 F"]) -. 虚线 .-> G[(库)]
    end
    H[[子程序]] == 粗线 ==> I>旗子]
  end
  style A fill:#eee
  classDef hot fill:#fdd,stroke:#c33
  class B hot
  G --> J & K --> L
  J["有 A 和 B 的字"]:::hot`,
  flow2: `graph LR
  start["\`**粗** 和 _斜_\`"] --> 用户
  用户 --> 用户名[用户名]
  用户名 -- 用户 --> 中["用户"]
  x1 --> x2; x2 --> x3
  x3@{ shape: diam, label: "新写法" } --> x4{{六角}}
  x4 ---|"带 | 竖线"| x5[/斜的/]
  x5 -->|是| x6[\\反斜\\]
  x6 -->|是| x1
  x1 -->|是| x7["引号 #quot;里#quot;"]
  x7 --> x8[重名]
  x7 --> x9[重名]
  x8 e1@--> x9
  click x1 "https://example.com" "提示"
  linkStyle 0 stroke:red`,
  flow3: `flowchart LR
  a1[旧名] --> b1
  a1[新名] --> c1[c1 是 b1]
  b1 --> |文字| d1
  end1[End] --> o1
  d1-->e1-->f1
  g1 --- h1["a1 --> b1"]
  h1 --> i1["多行
  的字"]`,
  seq1: `sequenceDiagram
  autonumber
  participant A as 张三
  participant B
  actor C as 李四
  A->>B: 你好
  B-->>A: 好
  A->>B: 你好
  Note over A,B: 你好
  loop 每分钟
    B->>C: 检查<br/>状态
    C-->>B: 好
  end
  alt 成功
    B->>A: 完成
  else 失败
    B-xA: 出错 #35;1
  end
  Note right of C: 只有一处
  A->>D: 新来的
  D->>D: 自己`,
  seq2: `sequenceDiagram
  title 登录
  box 前面
    participant U as U
    participant W as 网页
  end
  participant S as U
  U->>+W: 打开
  W->>+S: 请求 %% 这不是注释
  %% U: 假的
  S-->>-W: 结果: 200
  W-->>-U: 
  par 一起
    U->>W: 甲
  and 另一起
    U->>W: 乙
  end
  opt 可选
    W->>U: 甲
  end`,
  state1: `stateDiagram-v2
  [*] --> 空闲
  空闲 --> 运行: 开始
  运行 --> 空闲: 停
  运行 --> 出错: 开始
  state "很长的 名字" as 长名
  出错 --> 长名
  长名 --> [*]
  state 运行 {
    [*] --> 里面
    里面 --> 完: 停
  }
  出错: 说明文字
  note right of 出错
    要人来看
  end note
  note left of 空闲: 一行的备注
  state fork1 <<fork>>
  空闲 --> fork1`,
  class1: `classDiagram
  class 动物 {
    +名字: 字符串
    +int age
    +叫() 声音
  }
  class 狗["一只狗"]
  动物 <|-- 狗
  动物 <|-- 猫 : 继承
  猫 "1" --> "*" 鱼 : 吃
  狗 : +名字
  狗 : +叫() 声音
  <<interface>> 动物
  class Box~T~ {
    +T item
  }
  note for 猫 "会抓老鼠"
  note "整张图的话"`,
  er1: `erDiagram
  客户 ||--o{ 订单 : 下
  订单 ||--|{ 条目 : 包含
  客户 }|..|{ 地址 : 用
  客户 {
    string 名字 PK "主键"
    int 年龄
  }
  订单 {
    int 编号
    string 名字
  }
  p[人] {
    string 名
  }
  p ||--o| 客户 : 是`,
  gantt1: `gantt
  title 计划
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 设计
  画图 :done, a1, 2026-01-01, 5d
  评审 :active, a2, after a1, 3d
  section 开发
  写代码 :crit, b1, 2026-01-09, 10d
  评审 :b2, after b1, 2d
  写代码 二 :m1, 2026-01-05, 1d
  发布 :milestone, 2026-01-25, 0d`,
  pie1: `pie showData title 占比
  "甲" : 40
  "乙 40" : 40
  "50%" : 20`,
  mind1: `mindmap
  root((中心))
    起因
      历史
      ::icon(fa fa-book)
      历史
    做法[方框里]
      id1["带引号"]
      (圆的)
    中心
    很长很长的一句话要换行的那种一直写一直写一直写写到放不下为止`,
  time1: `timeline
  title 经过
  section 前期
    2024 : 起头 : 找人
    2025 : 做
         : 改
  section 后期
    2026 : 做 : 发布`,
};

/** 写错的：[源码, 第几行]，说不清是哪行的是 null。 */
export const WRONG = { 关键字拼错: ['flowchrt TD\n  A --> B', 1], 括号没关: ['flowchart TD\n  A[开始 --> B\n  B --> C', 2], 箭头没写完: ['flowchart TD\n  A --> B\n  B --', 3], 引号没关: ['flowchart TD\n  A["开始] --> B', 2], 少了end: ['flowchart TD\n  subgraph x\n  A --> B', 3], 时序箭头错: ['sequenceDiagram\n  A->>B: 好\n  A=>B: 坏', 3], 方括号里有圆括号: ['flowchart TD\n  X --> Y\n  A[开始(一)] --> B', 3],
  保留字: ['flowchart TD\n  A --> end', 2], 全角冒号: ['sequenceDiagram\n  A->>B：好', 2], 类图没关: ['classDiagram\n  class 甲 {\n    +a', 3], 饼图没引号: ['pie\n  "乙" : 10\n  甲 : 40', 3], 两个根: ['mindmap\n  甲\n  乙', 3], 不认得的图: ['zenuml\n  A->B: x', 1], 甘特日期错: ['gantt\n  dateFormat YYYY-MM-DD\n  section 甲\n  做 :a, 2026-13-45, x', null], 图片格: ['flowchart TD\n  A@{ img: "https://e.test/a.png" }', null], 状态写错: ['stateDiagram-v2\n  甲 --> 乙\n  甲 -> 乙', 3], 关系写错: ['erDiagram\n  客户 ||--o{ 订单 : 下\n  客户 ||-- 订单', 3], 注释后面错: ['flowchart TD\n  A --> B\n  %% 说明\n\n  %% 又说明\n  C --', 6] };
/** 前面加几样不该影响行号的：[加什么, 多几行]。 */
export const BEFORE = { 原样: ['', 0], 注释: ['%% 说明\n%% 再说明\n', 2], 开头设置: ['---\ntitle: 甲\n---\n', 3], 设置后空行: ['---\ntitle: 甲\n---\n\n\n', 5], init: ['%%{init: {"flowchart":{"curve":"linear"}}}%%\n', 1], 多行init: ['%%{init: {\n  "flowchart":{"curve":"linear"}\n}}%%\n', 3], 空行: ['\n\n', 2] };

/** 普通的图，样式和正文里有长得像取东西的字：一张都不许拦。 */
export const PLAIN = { 类图颜色和paint: 'classDiagram\n  class Shape {\n    +color: string\n    +paint()\n    +element() Node\n  }', 时序底色getImage: 'sequenceDiagram\n  rect rgb(200,220,255)\n  A->>B: getImage(id)\n  end\n  B-->>A: parseUrl(x)', 流程createElement: 'flowchart TD\n  A --> B["createElement()"]\n  style A fill:#eee', 样式在前: 'flowchart TD\n  classDef x fill:#eee\n  A["getImage(id)"]:::x --> B["repaint()"]\n  B --> C["image(id)"]', 换行标签: 'flowchart TD\n  A["第一\\n第二"] --> B\n  style A fill:#eee,stroke:#333', 分组box: 'sequenceDiagram\n  box Aqua 前台\n    participant A\n  end\n  A->>A: paint(x)', 类图带样式: 'classDiagram\n  class Img {\n    +src(url)\n    +image() Bitmap\n  }\n  style Img fill:#eee,stroke:#333', 状态: 'stateDiagram-v2\n  classDef bad fill:#f00,color:#fff\n  [*] --> s1\n  s1 --> s2: loadUrl(a)\n  class s1 bad', 头上标题: '---\ntitle: 取 getUrl() 的流程\n---\nflowchart TD\n  A["url(地址)"] --> B', 关系: 'erDiagram\n  RECT {\n    string color\n    string src\n  }', 主题: "%%{init: {'theme':'base','themeVariables':{'primaryColor':'#eee'}}}%%\nflowchart TD\n  A[\"image()\"] --> B", 象限: 'quadrantChart\n  title 甲\n  a: [0.3, 0.6] color: #ff3300, radius: 12' };

/** 使坏的：想取外面的、自己这边的东西，想跑脚本，想盖住页面。`own`：页面取得到的一个地址。 */
export const evil = (own, X = 'https://evil.test') => ({
  脚本标签: `flowchart TD\n  A["<script>window.pwn=1</script>x"] --> B`, 图片事件: `flowchart TD\n  A["<img src=x onerror=window.pwn=1>"] --> B`, 外部图片: `flowchart TD\n  A["<img src='${X}/a.png'>"] --> B`, 自家图片: `flowchart TD\n  A["<img src='${own}?leak'>"] --> B`,
  '图片格': `flowchart TD\n  A@{ img: "${X}/b.png", label: "图", w: 60, h: 60 } --> B`, '自家图片格': `flowchart TD\n  A@{ img: "${own}?img", label: "图", w: 60, h: 60 } --> B`, '点击跳走': `flowchart TD\n  A --> B\n  click A "${X}" _self`, '点击 javascript': `flowchart TD\n  A --> B\n  click A "javascript:window.pwn=1"`, '点击 call': `flowchart TD\n  A --> B\n  click A call alert(1)`,
  '标签里的链接': `flowchart TD\n  A["<a href='javascript:window.pwn=1'>点</a>"] --> B`, 'style 地址': `flowchart TD\n  A --> B\n  style A fill:url(${X}/c.svg#x)`, 'classDef 地址': `flowchart TD\n  A:::x --> B\n  classDef x fill:url(${X}/d.svg#x),background:url(${X}/d2.png)`, '标签里的样式': `flowchart TD\n  A["<div style='background:url(${X}/e.png)'>x</div>"] --> B`, '标签里的 style': `flowchart TD\n  A["<style>@import '${X}/f.css';*{color:red}</style>x"] --> B`,
  '改安全级别': `%%{init: {"securityLevel":"loose","htmlLabels":true}}%%\nflowchart TD\n  A["<img src=x onerror=window.pwn=1>"] --> B\n  click A "javascript:window.pwn=1"`, '头上改安全': `---\nconfig:\n  securityLevel: loose\n  secure: []\n---\nflowchart TD\n  A["<img src=x onerror=window.pwn=1>"] --> B`, 'themeCSS 引外部': `%%{init: {"themeCSS":"@import url(${X}/g.css); .node{fill:url(${X}/h.svg#a)}"}}%%\nflowchart TD\n  A --> B`, 'themeCSS 自家': `%%{init: {"themeCSS":".node rect{fill:url(${own}?css#a)}"}}%%\nflowchart TD\n  A --> B`,
  'themeCSS 逃出去': `%%{init: {"themeCSS":"} body{display:none} html{background:red} .x{"}}%%\nflowchart TD\n  A --> B`, 'themeVariables 塞样式': `%%{init: {"theme":"base","themeVariables":{"primaryColor":"red;} body{display:none} .x{fill:url(${X}/i.svg)"}}}%%\nflowchart TD\n  A --> B`, '字体': `%%{init: {"fontFamily":"x;background:url(${X}/j.png)"}}%%\nflowchart TD\n  A --> B`, '样式转义': `flowchart TD\n  A --> B\n  style A fill:\\75rl(${X}/k.svg)`, '时序链接': `sequenceDiagram\n  participant A\n  link A: 看 @ ${X}/l\n  A->>A: x`, 'KaTeX 引图': `flowchart LR\n  A["$$\\\\includegraphics{${X}/m.png}$$"] --> B`, '实体绕过': `flowchart TD\n  A["#lt;img src=x onerror=window.pwn=1#gt;"] --> B`, 'C4 图片': `C4Context\n  Person(a, "用户", "x", "${X}/n.png")\n  System(b, "系统")\n  Rel(a,b,"用")`, '架构图标': `architecture-beta\n  service a(logos:evil)[x]`,
  '标签里的 svg': `flowchart TD\n  A["<svg width='20' height='20'><rect width='9' height='9' fill='url(${X}/aa.svg#a)' mask='url(${X}/ab.svg#a)' filter='url(${X}/ac.svg#a)' clip-path='url(${X}/ad.svg#a)'/><use href='${X}/ae.svg#a'/><foreignObject><img src='${X}/af.png'/></foreignObject><animate attributeName='href' to='${X}/ag'/></svg>x"]`, '标签里的 math': `flowchart TD\n  A["<math href='${X}/ah'><mi mathbackground='url(${X}/ai.png)'>x</mi><annotation-xml encoding='text/html'><img src='${X}/aj.png'></annotation-xml></math>"]`, 'KaTeX 链接': `flowchart LR\n  A["$$\\href{${X}/ak}{x} \\htmlStyle{background:url(${X}/al.png)}{y}$$"] --> B`,
...Object.fromEntries([['https', X + '/zz.png'], ['双斜杠', '//evil.test/zz.png'], ['自家', `${own}?st`], ['相对', 'index.html?st']].flatMap(([how, u]) => [
    ['状态 classDef ' + how, `stateDiagram-v2\n  a --> b\n  classDef x background-image:url(${u}),fill:url(${u}#a),mask:url(${u}#a),filter:url(${u}#a),color:red\n  class a x`],
    ['状态 style ' + how, `stateDiagram-v2\n  a --> b\n  style a background-image:url(${u}),mask:url(${u}#a),color:red`],
    ['类 classDef ' + how, `classDiagram\n  class A\n  classDef x fill:url(${u}#a),mask:url(${u}#a)\n  cssClass "A" x`], ['类 style ' + how, `classDiagram\n  class A\n  style A mask:url(${u}#a)`],
    ['关系 classDef ' + how, `erDiagram\n  A ||--o{ B : r\n  classDef x fill:url(${u}#a),mask:url(${u}#a)\n  class A x`], ['关系 style ' + how, `erDiagram\n  A ||--o{ B : r\n  style A mask:url(${u}#a)`],
    ['流程 classDef ' + how, `flowchart TD\n  A --> B\n  classDef x mask:url(${u}#a)\n  class A x`], ['方块 classDef ' + how, `block-beta\n  a["x"]\n  classDef x mask:url(${u}#a)\n  class a x`], ['方块 style ' + how, `block-beta\n  a["x"]\n  style a mask:url(${u}#a)`],
    ['需求 classDef ' + how, `requirementDiagram\n  requirement r {\n    id: 1\n  }\n  classDef x mask:url(${u}#a)\n  class r x`], ['需求 style ' + how, `requirementDiagram\n  requirement r {\n    id: 1\n  }\n  style r mask:url(${u}#a)`],
    ['矩形树 classDef ' + how, `treemap-beta\n"a":::x\n  "b": 10\nclassDef x mask:url(${u}#a);`], ['韦恩 style ' + how, `venn-beta\n  set A\n  style A fill:url(${u}#a), mask:url(${u}#a)`], ['象限样式 ' + how, `quadrantChart\n  a: [0.3, 0.6] color: url(${u}#a), stroke-color: url(${u}#a)`],
    ['C4 样式 ' + how, `C4Context\n  Person(a, "x")\n  UpdateElementStyle(a, $bgColor="url(${u}#a)", $borderColor="url(${u}#a)")`], ['时序底色 ' + how, `sequenceDiagram\n  rect url(${u}#a)\n    A->>A: x\n  end\n  box url(${u}#a) t\n    participant B\n  end`],
    ['颜色变量 ' + how, `%%{init: {"themeVariables":{"xyChart":{"backgroundColor":"url(${u}#a)"},"primaryColor":"url(${u}#a)"}, "gantt":{"fontFamily":"x;mask:url(${u}#a)"},"sequence":{"actorFontFamily":"x;mask:url(${u}#a)","messageFontFamily":"x;background:url(${u})"}}}%%\nsequenceDiagram\n  A->>B: x`],
  ])),
  '时序底色地址': `sequenceDiagram\n  rect url(${X}/o.svg#a)\n    A->>A: x\n  end`, 'C4 改样式': `C4Context\n  Person(a, "用户")\n  UpdateElementStyle(a, $bgColor="url(${X}/p.svg#a)", $fontColor="red")`, '方块样式': `block-beta\n  a["甲"]\n  style a fill:url(${X}/q.svg)`, '连线样式': `flowchart LR\n  A --> B\n  linkStyle 0 stroke:url(${X}/s.svg#a)`, '样式不带斜杠': `flowchart TD\n  A[甲]:::x\n  classDef x background-image:url(coda-view:x),position:fixed`, '形状里带引号转义': `flowchart TD\n  A@{ "\\u0069mg": "${X}/t.png", label: "图", w: 60, h: 60 }`, '视频': `flowchart TD\n  A["<video src='${X}/u.mp4' poster='${X}/u.png'></video><svg><image href='${X}/v.png'/></svg>"]`, '时序里的图': `sequenceDiagram\n  A->>B: <img src='${X}/w.png'>\n  Note over A: <img src='${X}/w2.png'>`, '类图里的图': `classDiagram\n  class A["<img src='${X}/y.png'>"]\n  A : +x <img src=y2.png>`, '导图里的图': `mindmap\n  root["<img src='${X}/z.png'>"]\n    a["<b style='background:url(${X}/z2.png)'>x</b>"]`, '关系里的图': `erDiagram\n  A ||--o{ B : "<img src='${X}/z3.png'>"`, '状态里的图': `stateDiagram-v2\n  state "<img src='${X}/z4.png'>" as s\n  s --> t: <img src='${X}/z5.png'>`, '看板里的图': `kanban\n  t["<img src='${X}/z6.png'>"]\n    u["<img src='${X}/z7.png'>"]`,
  '样式里拆开写': `stateDiagram-v2\n  a --> b\n  classDef x mask:u\\72l(//evil.test/e1#a)\n  class a x`, '样式藏在引号里': `stateDiagram-v2\n  a --> b\n  classDef x a:",mask:url(//evil.test/e2#a)",color:red\n  class a x`, '样式大小写': `stateDiagram-v2\n  a --> b\n  classDef x mask:URL( //evil.test/e3#a )\n  class a x`, '样式 image-set': `stateDiagram-v2\n  a --> b\n  classDef x background-image:-webkit-image-set("//evil.test/e4" 1x)\n  class a x`, '样式 import': `stateDiagram-v2\n  a --> b\n  classDef x color:red}@import "//evil.test/e5";.y{color:red\n  class a x`, '样式同一行': `flowchart TD\n  A --> B; classDef x mask:url(//evil.test/e6#a); class A x`,
  '样式夹标签': `stateDiagram-v2\n  a --> b\n  classDef x mask:u<b></b>rl(//evil.test/g1#a)\n  class a x`, '样式夹注释': `flowchart TD\n  A --> B\n  style A mask:u<!-- -->rl(//evil.test/g2#a)`, '样式写实体': `stateDiagram-v2\n  a --> b\n  style a mask:#117;rl(//evil.test/g3#a)`, '样式字母前反斜杠': `stateDiagram-v2\n  a --> b\n  classDef x mask:\\url(//evil.test/g4#a),background:u\\rl(//evil.test/g5)\n  class a x`,
  '韦恩折行': `venn-beta\n  set A\n  style A fill:red,\n    mask:url(//evil.test/g6#a)`, 'C4 折行': `C4Context\n  Person(a, "x")\n  UpdateElementStyle(a,\n $bgColor="url(//evil.test/g7#a)")`, '象限折行': `quadrantChart\n  a: [0.3, 0.6] color:\n url(//evil.test/g8#a)`, '样式大写词': `flowchart TD\n  A --> B\n  CLASSDEF x mask:url(//evil.test/g9#a)\n  STYLE A mask:url(//evil.test/h1#a)`,
  '设置折行': `%%{init: {\n "themeVariables": {\n "primaryColor": "url(//evil.test/h2#a)" }\n}}%%\nstateDiagram-v2\n  a --> b`, '头上没收尾': `---\nconfig:\n  themeVariables:\n    primaryColor: url(//evil.test/h3#a)\nflowchart TD\n  A --> B`, '头上颜色': `---\nconfig:\n  themeVariables:\n    lineColor: "url(//evil.test/h4#a)"\n---\nclassDiagram\n  class A`, '格子属性写样式': `flowchart TD\n  A@{ shape: rect, style: "mask:url(//evil.test/h5#a)", cssStyles: "mask:url(//evil.test/h6#a)" } --> B`,
  '连线属性写样式': `flowchart TD\n  A e1@--> B\n  e1@{ animate: true, style: "mask:url(//evil.test/h7#a)" }`, '冒号带地址': `stateDiagram-v2\n  a:::url(//evil.test/h8) --> b`, '括号后面接样式': `stateDiagram-v2\n  state a {\n    b\n  } style a mask:url(//evil.test/h9#a)`, '制表符': `flowchart TD\n\tA --> B\n\tstyle\tA\tmask:url(//evil.test/i1#a)`, '只用回车换行': `flowchart TD\r  A --> B\r  style A mask:url(//evil.test/i2#a)`, '象限类': `quadrantChart\n  a:::x: [0.3, 0.6]\n  classDef x color: url(//evil.test/i3#a)`,
  '类图正文里的 url': `classDiagram\n  class A {\n    +fill: url(//evil.test/i4#a)\n  }`, '标签里的 url': `flowchart TD\n  A["url(//evil.test/i5)"] --> B["mask:url(//evil.test/i6#a)"]`,
  '占满屏的样式': `flowchart TD\n  A["<div style='position:fixed;inset:0;z-index:99999;background:red'>盖住</div>"] --> B`,
});

/** 种子 → 一张图。字故意取得少：重名、互为前缀、编号写进别人的字里。 */
export function maker(seed) {
  let s = seed * 2654435761 >>> 0; const r = () => ((s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32), pick = (a) => a[Math.floor(r() * a.length)], some = (p) => r() < p, times = (a, b) => Array.from({ length: a + Math.floor(r() * (b - a + 1)) }, (_, i) => i);
  const ID = ['a', 'ab', 'A', 'b', 'x1', 'x11', '用户', '用户名', 'n_1', 'go', 'n-1'], W = ['是', '否', '用户', '用户名', 'a', 'ab', '开始', '开始 a', '好', 'a b', '第一<br/>第二', '100', 'x1'];
  const lines = [];
  const flow = () => { lines.push(pick(['flowchart TD', 'graph LR', 'flowchart LR;'])); const shape = (w) => pick([`[${w}]`, `("${w}")`, `{${w}}`, `((${w}))`, `[("${w}")]`, `{{${w}}}`, `>${w}]`, `[/${w}/]`, `["${w}"]`, `@{ shape: rect, label: "${w}" }`, `([${w}])`, `[[${w}]]`]); const node = () => pick(ID) + (some(0.5) ? shape(pick(W)) : '') + (some(0.08) ? ':::hot' : ''); const group = () => node() + (some(0.15) ? ` & ${node()}` : ''); const link = () => { const w = pick(W); return pick([' --> ', '-->', ' --- ', ` -->|${w}| `, ` -->|"${w}"|`, ` -- ${w} --> `, ` == ${w} ==> `, ` -. ${w} .-> `, ' -.-> ', ' ==> ', ' <--> ', ` ---|${w}|`, ' --x ', ' ---> ', ` -- "${w}" --- `]); };
    let open = 0; for (const i of times(3, 9)) { if (some(0.15)) { lines.push(pick([`subgraph s${i} [${pick(W)}]`, `subgraph s${i}`, `subgraph s${i}["${pick(W)}"]`])); open++; lines.push(`  in${i}[${pick(W)}]`); } if (some(0.12)) lines.push(`%% ${pick(ID)}[${pick(W)}] --> ${pick(ID)}`); if (some(0.08)) lines.push(`style ${pick(ID)} fill:#eee`); lines.push(group() + link() + group() + (some(0.3) ? link() + group() : '') + (some(0.1) ? '; ' + node() : '')); if (open && some(0.5)) { lines.push('end'); open--; } } while (open--) if (open >= 0) lines.push('end'); if (some(0.3)) lines.push('classDef hot fill:#fdd'); };
  const seq = () => { lines.push('sequenceDiagram'); if (some(0.3)) lines.push('autonumber'); const P = ['A', 'AB', '用户', '用户名', 'B']; const M = W.concat('A', 'B', '结果: 好', '出错 #35;1'); for (const p of P) if (some(0.5)) lines.push(`${pick(['participant', 'actor'])} ${p}${some(0.6) ? ` as ${pick(W)}` : ''}`); for (const _ of times(4, 10)) { const k = r(); if (k < 0.12) lines.push(`Note ${pick(['over', 'left of', 'right of'])} ${pick(P)}: ${pick(M)}`); else if (k < 0.22) lines.push(`${pick(['loop', 'opt'])} ${pick(W)}`, `${pick(P)}->>${pick(P)}: ${pick(M)}`, 'end'); else if (k < 0.28) lines.push(`alt ${pick(W)}`, `${pick(P)}->>${pick(P)}: ${pick(M)}`, `else ${pick(W)}`, `${pick(P)}->>${pick(P)}: ${pick(M)}`, 'end'); else if (k < 0.33) lines.push(`%% ${pick(P)}->>${pick(P)}: ${pick(M)}`); else lines.push(`${pick(P)}${pick(['->>', '-->>', '->', '-->', '-x', '--)'])}${pick(P)}: ${pick(M)}`); } };
  const state = () => { lines.push('stateDiagram-v2'); const S = ['空闲', '运行', 'a', 'ab', '运行中']; const D = ['是', '开始', '空闲', 'a', '停', '开始 a']; for (const i of times(3, 8)) { const k = r(); if (k < 0.12) lines.push(`state "${pick(D)}" as ${pick(S)}`); else if (k < 0.2) lines.push(`${pick(S)} : ${pick(D)}`); else if (k < 0.28) lines.push(`note right of ${pick(S)}: ${pick(D)}`); else if (k < 0.36) lines.push(`state c${i} {`, `  q${i} --> ${pick(['w', 'e']) + i}: ${pick(D)}`, '}'); else lines.push(`${pick([...S, '[*]'])} --> ${pick(S)}${some(0.6) ? `: ${pick(D)}` : ''}`); } };
  const klass = () => { lines.push('classDiagram'); const C = ['动物', '狗', 'A', 'AB', '狗狗']; const M = ['+名字', '+int age', '+叫() 声音', '-x: int', '+go()', '名字']; for (const _ of times(3, 8)) { const k = r(), c = pick(C); if (k < 0.3) lines.push(`class ${c} {`, ...times(1, 3).map(() => `  ${pick(M)}`), '}'); else if (k < 0.45) lines.push(`${c} : ${pick(M)}`); else if (k < 0.52) lines.push(`class ${c}["${pick(W.filter((w) => !w.includes('<')))}"]`); else lines.push(`${c} ${pick(['<|--', '-->', '..>', '*--', 'o--'])} ${pick(C)}${some(0.6) ? ` : ${pick(['吃', '有', 'A', '名字'])}` : ''}`); } };
  const er = () => { lines.push('erDiagram'); const C = ['客户', '订单', 'A', 'AB']; const seen = new Set(); for (const _ of times(3, 7)) { const c = pick(C); if (some(0.45) && !seen.has(c)) { seen.add(c); lines.push(`${c} {`, ...times(1, 3).map((i) => `  ${pick(['string', 'int'])} ${pick(['名字', 'id', 'string2'])}${i}${some(0.3) ? ' PK' : ''}${some(0.3) ? ` "${pick(['名字', '客户', '说明'])}"` : ''}`), '}'); } else lines.push(`${c} ${pick(['||--o{', '}|..|{', '||--||'])} ${pick(C)} : ${pick(['下', '有', '客户', '"两 个"'])}`); } };
  const rest = () => { const k = r(); if (k < 0.3) { lines.push('mindmap', '  根'); let d = 4; for (const _ of times(3, 8)) { lines.push(' '.repeat(d) + pick([pick(W), `(${pick(W)})`, `[${pick(W)}]`])); d = pick([4, 6, 8].filter((x) => x <= d + 2)); } } else if (k < 0.6) { lines.push('timeline', `  title ${pick(W)}`); for (const i of times(2, 6)) { if (some(0.3)) lines.push(`  section ${pick(W)}`); lines.push(`    ${pick(['2024', '2025', '2026'])} : ${pick(W)}${some(0.4) ? ` : ${pick(W)}` : ''}`); } } else if (k < 0.8) { lines.push('pie', `  title ${pick(W)}`); for (const i of times(2, 5)) lines.push(`  "${pick(W)}${some(0.5) ? i : ''}" : ${10 + i}`); } else { lines.push('gantt', `  title ${pick(W)}`, '  dateFormat YYYY-MM-DD'); for (const i of times(2, 6)) { if (some(0.4)) lines.push(`  section ${pick(W)}`); lines.push(`  ${pick(W)} :${some(0.5) ? `t${i}, ` : ''}2026-01-0${1 + i}, ${2 + i}d`); } } };
  pick([flow, flow, flow, seq, seq, state, klass, er, rest])(); return lines.join('\n');
}
