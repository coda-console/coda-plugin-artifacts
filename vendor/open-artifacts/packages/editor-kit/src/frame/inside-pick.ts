// 已修改（Coda Artifacts）：新增文件。点在一个地方，指的是哪一样东西。见 vendor/open-artifacts/CHANGES.md。
/** 点到的那一层，或它外面的一层，长什么样。 */
export interface Thing {
  /** 按钮、链接、输入框、选项这类人会去按的。 */
  control: boolean;
  /** 一张图：`svg`、`img`、`canvas`、视频。 */
  art: boolean;
  /** 和字排在一行里（`display: inline`），或自己不成一块（`contents`）。 */
  inline: boolean;
  /** 有自己的底色、边框或影子。 */
  box: boolean;
  /** 里面有图。 */
  arts: boolean;
  /** 看得见的字，太长的只有前面一截。 */
  words: string;
  /** 里面有东西：字、图、可以按的。 */
  full: boolean;
  width: number;
  height: number;
}

/** 图标多大为止算按钮的一部分，再大就是一张图。 */
const ICON = 48;
/** 外面那一圈框比里面的字高出多少为止，还是同一样东西。 */
const FRAME = 48;
/** 没有字的小色块多大为止自己算一样。 */
const SWATCH = 64;

/**
 * 从点到的最里层往外数，选第几层；`at(i)` 给第几层的样子，到 `<body>` 为止（不含）没有了是 `undefined`。都不合适回答 -1。
 *
 * 选的是「一样东西」，不是最里面那个标签：
 * - 按钮、链接里的，选按钮、链接；大图包在链接里、旁边没有字的，选图。
 * - 图里的，选整张图。
 * - 一段话里加粗的、标成代码的，选这段话；有自己底色、边框的小块，字里带着图标的一项，选它自己。
 * - 单独一个箭头、圆点，选它所在的那一行；框里只有这几个字的，连框一起选。
 * - 空白处选最近的有东西的那一层。
 */
export function choose(at: (i: number) => Thing | undefined): number {
  let control = -1;
  let art = -1;
  for (let i = 0; at(i); i += 1) {
    if (at(i)!.art) art = i;
    if (control < 0 && at(i)!.control) control = i;
  }
  const picture = at(art);
  if (control >= 0) {
    const whole = !picture || control < art || at(control)!.words !== '' || Math.max(picture.width, picture.height) <= ICON;
    return whole ? control : art;
  }
  if (picture) return art;

  let i = 0;
  while (at(i)?.inline && !at(i)!.box && !at(i)!.arts && at(i + 1)) i += 1;
  while (at(i) && !at(i)!.full && !(at(i)!.box && Math.min(at(i)!.width, at(i)!.height) <= SWATCH && Math.min(at(i)!.width, at(i)!.height) > 0)) i += 1;
  const one = at(i);
  if (!one) return -1;
  const outer = at(i + 1);
  if (!outer || one.box || one.words === '') return i;
  if (one.words.length <= 2 && !/[\p{L}\p{N}]/u.test(one.words)) return outer.height <= one.height * 4 + 16 && outer.words !== one.words ? i + 1 : i;
  return outer.box && outer.words === one.words && outer.height - one.height <= FRAME ? i + 1 : i;
}
