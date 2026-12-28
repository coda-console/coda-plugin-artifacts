// 已修改（Coda Artifacts）：原来导整块板的图用（之前删掉了），拿回来给白板的文件卡画里面。改成只往给它的画布上画（不建画布、不取图、不读页面上的状态），尺寸自己量（measure.ts），去掉标题栏和网格，大链接卡只画名字，补上计时器。见 vendor/open-artifacts/CHANGES.md。
/**
 * Paints a whole board onto a given 2D canvas, element by element, the way the
 * board draws it (no DOM capture, so nothing embedded runs and nothing outside
 * the board document leaks in).
 *
 * The whole board is fitted into the canvas: sections and their titles first,
 * then every element in drawing order (each rotated about its box).
 * Embeds are a grey card with their name; a big file card is its frame and its
 * file's name, never what is in that file.
 *
 * A pure function of its arguments: canvas, fonts, pictures and icons are all
 * given, so a module with a canvas of its own can paint with the same code.
 */

import {
  ARROW_CIRCLE_RADIUS,
  ARROW_LABEL_HALO_WIDTHS,
  ARROW_STROKE,
  BOARD_THEME_COLORS,
  DARK_CONTRAST_TEXT,
  DEFAULT_IMAGE_CROP,
  DEFAULT_TEXT_STYLE,
  FACE_STICKER_ART,
  IMAGE_FRAME_PADDING,
  LINK_CARD_SIZE,
  TIMER_HEIGHT,
  TIMER_WIDTH,
  formatTimerDuration,
  formatTimerFace,
  isBigLink,
  linkSize,
  elementBoundsWithTitle,
  unionBounds,
  arrowLineBounds,
  withMeasuredNoteHeights,
  measuredArrowLabelBox,
  MAX_ELEMENT_SIZE,
  NOTE_AUTHOR_STYLE,
  NOTE_MIN_WIDTH,
  NOTE_SHADOWS,
  SECTION_LINE_WIDTH,
  STICKER_EMOJI,
  TABLE_CELL_PADDING,
  TEXT_LINE_HEIGHT,
  TEXT_PROFILES,
  textStyleForSize,
  arrowCircleCenter,
  arrowEndBoxes,
  arrowHeads,
  arrowTextKnockouts,
  blockColorHex,
  chipColorOn,
  containerTitleFontPx,
  containerTitleScaleForZoom,
  contrastTextColorOn,
  cylinderCapPathData,
  defaultChipColor,
  elementLayoutBox,
  elementTurn,
  handDrawnShapeOutline,
  hasRoomForContainerTitle,
  htmlDocumentTitle,
  iconStickerOf,
  imageCropNormalizedViewport,
  inkColorOnFill,
  isEmojiStickerArt,
  isSvgBase64DataUrl,
  layoutBoxResolver,
  linkCardFace,
  measureLabelWords,
  measuredArrowGeometry,
  noteAuthorBottomPadding,
  normalizeArrowLabel,
  placeArrowLabel,
  polygonCornerRadius,
  rotatePointAround,
  roundedPolygonPathData,
  sectionFillColor,
  sectionInkColor,
  sectionLineColor,
  shapeEdgeOverlay,
  shapeFillColor,
  shapeOutlineColor,
  shapePathData,
  shapeStrokePaint,
  shapeTextInsets,
  shapeTextLineCount,
  showsTextPlaceholder,
  singleLineTitleText,
  strokeDrawing,
  strokePointsToPath,
  textBackdropColors,
  textWithListPrefixes,
  themedInkColor,
  type ArrowElement,
  type ArrowGeometry,
  type BoardElement,
  type ContainerElement,
  type Box,
  type ColorScheme,
  type ElementMeasures,
  type ElementsById,
  type ImageElement,
  type LinkElement,
  type TimerElement,
  type NoteElement,
  type ShapeElement,
  type StickerElement,
  type TableElement,
  type TextElement,
} from '@openartifactsai/whiteboard-core';
import { avatarColor, avatarInk, initialsOf } from '../lib/avatar.ts';
import { iconStickerColor } from '../lib/sticker-colors.ts';
import { cellWidth, measureBoard, tableCellsOf } from './measure.ts';
import {
  SHAPE_EDGE_WIDTH,
  TABLE_LINE_COLORS,
  TABLE_RADIUS,
  arrowEndNeighbor,
  arrowPathData,
  elementInkColor,
  faceStickerRingWidth,
  paperTextColor,
  rectPathData,
  stickerOutlineShadows,
  tableHeadColors,
  textAlignOf,
} from './look.ts';
import { clipToRect, drawRasterTextLines, layoutRasterTextLines, traceRoundedRect, type TextLook } from './raster-text.ts';
import { canvasFontFor, truncateToWidth, type Faces } from './text-layout.ts';

/** A picture the painter can draw, with its own size. */
export interface Picture {
  source: CanvasImageSource;
  width: number;
  height: number;
}

/** What a board picture is painted from. */
export interface PaintOptions {
  elements: readonly BoardElement[];
  /** The color scheme the picture is drawn in. */
  scheme: ColorScheme;
  /** The canvas's size, its own pixels. */
  width: number;
  height: number;
  /** Canvas pixels per screen pixel: section titles keep their size on screen. */
  ratio: number;
  /** The most canvas pixels per board unit: a small board is not blown up past this (`ratio` when not given). */
  most?: number | undefined;
  /** Families to set text in; the board's own when not given. */
  faces?: Faces | undefined;
  /** A path from SVG path data (the canvas's own `Path2D` when not given). */
  path?: ((d?: string) => Path2D) | undefined;
  /** What an image element shows, once there is a picture of it. */
  image?(element: ImageElement): Picture | undefined;
  /** The art of an icon sticker, by icon name. */
  icon?(name: string): Picture | undefined;
  /** The display name of a person id (face sticker initials). */
  faceName?(personId: string): string | undefined;
  /** The icon of the format of the file a link points at (`FacesCapability.icon`); without it, a plain page. */
  iconOf?(href: string): string | undefined;
}

/** The 2D context the painter draws with. */
type Ctx = CanvasRenderingContext2D;

/** Room around the board, screen pixels. */
const EDGE = 12;
/** Height of a big link card's bar, board units, and its corner (`.wb-file`). */
const FILE_BAR = 36;
const FILE_RADIUS = 12;
/** Card ink, muted ink and line per scheme (`--wbc-fg`, `--wbc-muted`, `--wbc-line`, `--wbc-card`). */
const CARD_INK = {
  light: { card: '#ffffff', fg: 'rgba(0,0,0,.9)', muted: 'rgba(0,0,0,.465)', line: 'rgba(0,0,0,.08)', tile: 'rgba(0,0,0,.05)' },
  dark: { card: '#1f1f1f', fg: 'rgba(255,255,255,.93)', muted: 'rgba(255,255,255,.4)', line: 'rgba(255,255,255,.06)', tile: 'rgba(255,255,255,.075)' },
} as const;
/** The grey of what is not loaded here: an embed, a picture too big to send. */
const BLANK_FILL = { light: '#e9e9e7', dark: '#2a2a2a' } as const;
/** Lucide glyphs on a 24 grid: the cards' icons. */
const FILE_GLYPH = ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M10 9H8', 'M16 13H8', 'M16 17H8'];
const GO_GLYPH = ['M7 7h10v10', 'M7 17 17 7'];
const GLOBE_GLYPH = ['M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0', 'M12 2a14.5 14.5 0 0 0 0 20a14.5 14.5 0 0 0 0-20', 'M2 12h20'];

/** Emoji font stack for emoji stickers. */
const EMOJI_FONT_STACK = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", ui-sans-serif, system-ui, sans-serif';
/** A framed picture's paper and the tape strips holding it (`.wb-image`, `.wb-tape`). */
const FRAME_INK = { light: { paper: '#ffffff', tape: 'rgba(250,243,221,.8)' }, dark: { paper: '#2a2a2a', tape: 'rgba(214,206,182,.55)' } } as const;
/** How far a section title starts from the section's left edge, unscaled (`.wb-container-title`). */
const TITLE_INSET = 4;
/** Share of a sticker's side its icon art covers. */
const ICON_ART_SHARE = 0.88;
/** Share of a sticker's side its Noto emoji art covers (the board's `0.78` em). */
const EMOJI_ART_SHARE = 0.78;

/** Everything the per-element painters share. */
interface PaintScope {
  ctx: Ctx;
  options: PaintOptions;
  measures: ElementMeasures;
  /** Canvas pixels per board unit, and the board area the canvas shows. */
  scale: number;
  board: Box;
  path(d?: string): Path2D;
  byId: ElementsById;
  backdrops: ReadonlyMap<string, string>;
  dark: boolean;
  palette: (typeof BOARD_THEME_COLORS)[ColorScheme];
}

/** Paints an arrow: its line (knocked out under text it crosses), heads and label. */
function paintArrow(scope: PaintScope, el: ArrowElement): void {
  const { ctx, options, byId, palette } = scope;
  const line = measuredArrowGeometry(el, byId, scope.measures);
  if (!line) return;
  ctx.save();
  ctx.strokeStyle = themedInkColor(el.color, options.scheme);
  ctx.lineWidth = ARROW_STROKE.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (el.dash) ctx.setLineDash([...ARROW_STROKE.dash]);
  const heads = arrowHeads(el);
  ctx.save();
  for (const knockout of arrowTextKnockouts(el, line, byId, scope.measures)) ctx.clip(scope.path(rectPathData(scope.board) + rectPathData(knockout)), 'evenodd');
  ctx.stroke(scope.path(arrowPathData(line, heads)));
  ctx.restore();
  ctx.setLineDash([]);
  const vHead = (tipX: number, tipY: number, fromX: number, fromY: number): void => {
    const dx = tipX - fromX;
    const dy = tipY - fromY;
    const dist = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / dist, dy / dist];
    const [length, wing] = [ARROW_STROKE.head, ARROW_STROKE.head * ARROW_STROKE.wing];
    ctx.beginPath();
    ctx.moveTo(tipX - ux * length - uy * wing, tipY - uy * length + ux * wing);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX - ux * length + uy * wing, tipY - uy * length - ux * wing);
    ctx.stroke();
  };
  const circleHead = (tipX: number, tipY: number, fromX: number, fromY: number): void => {
    const dot = arrowCircleCenter(tipX, tipY, fromX, fromY);
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, ARROW_CIRCLE_RADIUS, 0, 2 * Math.PI);
    ctx.fillStyle = palette.paper;
    ctx.fill();
    ctx.stroke();
  };
  const [toNeighbor, fromNeighbor] = [arrowEndNeighbor(line, 'to'), arrowEndNeighbor(line, 'from')];
  if (heads[1] !== 'none') (heads[1] === 'circle' ? circleHead : vHead)(line.x2, line.y2, toNeighbor.x, toNeighbor.y);
  if (heads[0] !== 'none') (heads[0] === 'circle' ? circleHead : vHead)(line.x1, line.y1, fromNeighbor.x, fromNeighbor.y);
  paintArrowLabel(scope, el, line, heads);
  ctx.restore();
}

/** Paints an arrow's label: on a pill when it sits on the line, else with a halo on dark boards. */
function paintArrowLabel(scope: PaintScope, el: ArrowElement, line: ArrowGeometry, heads: ReturnType<typeof arrowHeads>): void {
  const { ctx, options, byId, palette, dark } = scope;
  const label = normalizeArrowLabel(el.label ?? '');
  if (label === '') return;
  ctx.font = canvasFontFor(14, 400, options.faces);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const placed = placeArrowLabel(
    line,
    heads,
    measureLabelWords(label, (word) => ctx.measureText(word).width),
    arrowEndBoxes(el, byId, layoutBoxResolver(scope.measures)),
  );
  const cx = placed.x + placed.w / 2;
  const lineHeight = placed.h / placed.lines.length;
  const top = placed.y + lineHeight / 2;
  if (placed.onLine) {
    ctx.fillStyle = palette.labelPill;
    ctx.fillRect(cx - placed.w / 2 - 6, top - 10, placed.w + 12, 20);
  } else if (dark) {
    ctx.strokeStyle = palette.labelPill;
    for (const width of ARROW_LABEL_HALO_WIDTHS) {
      ctx.lineWidth = width;
      placed.lines.forEach((text, index) => ctx.strokeText(text, cx, top + index * lineHeight));
    }
  }
  ctx.fillStyle = elementInkColor(el, options.scheme);
  placed.lines.forEach((text, index) => ctx.fillText(text, cx, top + index * lineHeight));
  ctx.textAlign = 'left';
}

/** Paints a sticky note: tilted paper with its shadow, author line and text. */
function paintNote(scope: PaintScope, el: NoteElement, turn: number): void {
  const { ctx, options } = scope;
  const showAuthor = el.author !== undefined;
  const bottomPad = showAuthor ? noteAuthorBottomPadding : 12;
  const w = Math.max(el.w, NOTE_MIN_WIDTH);
  const look: TextLook = { ...(el.size !== undefined ? textStyleForSize(el.size) : DEFAULT_TEXT_STYLE), ink: paperTextColor(el, options.scheme), chip: chipColorOn(el.color), faces: options.faces };
  const lineHeight = look.px * TEXT_LINE_HEIGHT;
  const lines = layoutRasterTextLines(ctx, el.text, look, w - 32, textAlignOf(el), Math.ceil(MAX_ELEMENT_SIZE / lineHeight));
  const h = Math.max(el.h, 16 + lines.length * lineHeight + bottomPad, scope.measures.get(el.id)?.h ?? 0);
  ctx.save();
  ctx.translate(el.x + w / 2, el.y + h / 2);
  ctx.rotate((el.tilt * Math.PI) / 180);
  const angle = ((el.tilt + turn) * Math.PI) / 180;
  ctx.translate(-w / 2, -h / 2);
  ctx.fillStyle = blockColorHex(el.color);
  for (const shadow of NOTE_SHADOWS[options.scheme]) {
    ctx.shadowColor = shadow.ink;
    ctx.shadowBlur = shadow.blur * scope.scale;
    ctx.shadowOffsetX = (shadow.x * Math.cos(angle) - shadow.y * Math.sin(angle)) * scope.scale;
    ctx.shadowOffsetY = (shadow.x * Math.sin(angle) + shadow.y * Math.cos(angle)) * scope.scale;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.shadowColor = 'transparent';
  if (showAuthor && el.author !== undefined) {
    ctx.save();
    ctx.fillStyle = contrastTextColorOn(el.color);
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.45;
    ctx.font = canvasFontFor(NOTE_AUTHOR_STYLE.px, 400, options.faces);
    ctx.fillText(
      truncateToWidth(el.author, w - 32, (text) => ctx.measureText(text).width),
      16,
      h - NOTE_AUTHOR_STYLE.up - (NOTE_AUTHOR_STYLE.px * NOTE_AUTHOR_STYLE.line) / 2,
    );
    ctx.restore();
  }
  drawRasterTextLines(ctx, lines, look, 16, 16, lineHeight, { side: textAlignOf(el), w: w - 32, unpicked: el.textAlign === undefined });
  ctx.restore();
}

/** Paints a shape's body: fill, cylinder cap, and hand-drawn stroke or soft edge. */
function paintShapeBody(scope: PaintScope, el: ShapeElement, fill: string): void {
  const { ctx, options } = scope;
  ctx.save();
  ctx.translate(el.x, el.y);
  const stroke = shapeStrokePaint(el, options.scheme);
  const unstroked = stroke === 'none';
  const cap = unstroked && el.hollow !== true ? cylinderCapPathData(el.kind, el.w, el.h) : undefined;
  const outline = scope.path(shapePathData(el.kind, el.w, el.h));
  ctx.fillStyle = fill;
  if (el.hollow !== true) ctx.fill(outline);
  if (cap !== undefined) {
    ctx.fillStyle = shapeOutlineColor(el);
    ctx.fill(scope.path(cap));
  }
  if (!unstroked) {
    ctx.fillStyle = stroke;
    ctx.fill(scope.path(handDrawnShapeOutline(el.kind, el.w, el.h, el.id)));
  } else if (el.hollow !== true) {
    ctx.strokeStyle = fill;
    ctx.lineWidth = polygonCornerRadius(el.kind);
    if (polygonCornerRadius(el.kind) > 0) ctx.stroke(outline);
    const rounded = scope.path(roundedPolygonPathData(el.kind, el.w, el.h, true));
    ctx.clip(rounded);
    ctx.strokeStyle = shapeEdgeOverlay(fill);
    ctx.lineWidth = 2 * SHAPE_EDGE_WIDTH;
    ctx.stroke(rounded);
  }
  ctx.restore();
}

/** Paints a shape: fill, cylinder cap, hand-drawn stroke or soft edge, and centered text. */
function paintShape(scope: PaintScope, el: ShapeElement): void {
  const { ctx, options } = scope;
  const fill = shapeFillColor(el);
  paintShapeBody(scope, el, fill);
  if (!el.text) return;
  const insets = shapeTextInsets(el.kind, el.w, el.h);
  const box = {
    x: el.x + el.w * insets.left,
    y: el.y + el.h * insets.top,
    w: el.w * (1 - (insets.left + insets.right)),
    h: el.h * (1 - (insets.top + insets.bottom)),
  };
  const look: TextLook = {
    ...(el.size !== undefined ? textStyleForSize(el.size) : DEFAULT_TEXT_STYLE),
    ink: paperTextColor(el, options.scheme),
    chip: el.hollow === true ? defaultChipColor(options.scheme) : chipColorOn(fill),
    faces: options.faces,
  };
  const lineHeight = look.px * TEXT_LINE_HEIGHT;
  const lines = layoutRasterTextLines(ctx, el.text, look, box.w, textAlignOf(el), shapeTextLineCount(el), true);
  ctx.save();
  clipToRect(ctx, box.x, box.y, box.w, box.h);
  drawRasterTextLines(ctx, lines, look, box.x, box.y + Math.max(0, (box.h - lines.length * lineHeight) / 2), lineHeight, { side: textAlignOf(el), w: box.w });
  ctx.restore();
}

/** Paints free text in the ink that reads on whatever is behind it (an empty one with a placeholder, faint). */
function paintText(scope: PaintScope, el: TextElement): void {
  const { ctx, options, backdrops } = scope;
  const hint = showsTextPlaceholder(el);
  const backdrop = backdrops.get(el.id);
  const look: TextLook = {
    ...textStyleForSize(el.size),
    ink: inkColorOnFill(el.color, backdrop, options.scheme),
    chip: backdrop !== undefined ? chipColorOn(backdrop) : defaultChipColor(options.scheme),
    faces: options.faces,
  };
  const lines = layoutRasterTextLines(ctx, hint ? (el.placeholder ?? '') : el.text, look, el.wrap ?? Infinity, textAlignOf(el));
  ctx.save();
  if (hint) ctx.globalAlpha = 0.6;
  drawRasterTextLines(ctx, lines, look, el.x, el.y, look.px * TEXT_LINE_HEIGHT, {
    side: textAlignOf(el),
    w: el.wrap ?? Math.max(0, ...lines.map((line) => line.w)),
    unpicked: el.textAlign === undefined,
  });
  ctx.restore();
}

/**
 * Draws sticker art with its die-cut rim: the art is stamped far off the
 * picture with shadows that land around its real place, once per rim stamp,
 * then drawn itself. `draw(dx)` draws the art moved `dx` to the left.
 */
function stampStickerArt(scope: PaintScope, el: StickerElement, turn: number, draw: (dx: number) => void): void {
  const { ctx, dark } = scope;
  const side = Math.min(el.w, el.h);
  const off = scope.board.w + scope.board.h + el.w;
  for (const [dx, dy, color] of stickerOutlineShadows(!dark).reverse()) {
    const shift = rotatePointAround({ x: dx * side + off, y: dy * side }, { x: 0, y: 0 }, turn);
    ctx.shadowColor = color;
    ctx.shadowOffsetX = shift.x * scope.scale;
    ctx.shadowOffsetY = shift.y * scope.scale;
    draw(off);
  }
  ctx.shadowColor = 'transparent';
  draw(0);
}

/** Paints a sticker: a face (avatar disc and initials), a lucide icon or an emoji. */
function paintSticker(scope: PaintScope, el: StickerElement, turn: number): void {
  const { ctx, options } = scope;
  const side = Math.min(el.w, el.h);
  const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
  if (el.art === FACE_STICKER_ART && el.authorId !== undefined) {
    const radius = side / 2;
    ctx.save();
    const rings: Array<[string, number]> = [
      ['#ffffff', 0],
      [avatarColor(el.authorId), faceStickerRingWidth(2 * radius)],
    ];
    for (const [color, inset] of rings) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, radius - inset, 0, 2 * Math.PI);
      ctx.fill();
    }
    const name = options.faceName?.(el.authorId)?.trim();
    if (name) {
      ctx.font = canvasFontFor(radius * 0.72, 500, options.faces);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = avatarInk(avatarColor(el.authorId));
      ctx.fillText(initialsOf(name), cx, cy + radius * 0.05);
    }
    ctx.restore();
    return;
  }
  const icon = iconStickerOf(el.art);
  if (icon) {
    const art = options.icon?.(icon.icon)?.source;
    const size = side * ICON_ART_SHARE;
    ctx.save();
    if (art) stampStickerArt(scope, el, turn, (dx) => ctx.drawImage(art, cx - size / 2 - dx, cy - size / 2, size, size));
    else {
      // The icon could not be rendered: a disc in its marker color on a white rim.
      for (const [color, radius] of [
        ['#ffffff', side / 2],
        [iconStickerColor(icon.icon), size / 2],
      ] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }
  const glyph = (el.art !== undefined && isEmojiStickerArt(el.art) ? STICKER_EMOJI[el.art] : undefined) ?? el.glyph;
  ctx.save();
  ctx.font = `${Math.round(side * EMOJI_ART_SHARE)}px ${options.faces?.emoji ?? EMOJI_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = DARK_CONTRAST_TEXT;
  stampStickerArt(scope, el, turn, (dx) => ctx.fillText(glyph, cx - dx, cy + side * 0.04));
  ctx.restore();
}

/** Paints a table: paper, header fill, tinted cells, cells and grid lines (in the paper color between tinted cells), rows snapped to whole pixels. */
function paintTable(scope: PaintScope, el: TableElement): void {
  const { ctx, options, palette } = scope;
  const box = elementLayoutBox(el, scope.measures);
  if (!box) return;
  const lineColor = TABLE_LINE_COLORS[options.scheme];
  const head = tableHeadColors(el, options.scheme);
  const { laid, heights } = tableCellsOf(ctx, el, options.scheme, options.faces);
  const { board, scale } = scope;
  const snapY = (y: number): number => board.y + Math.round((y - board.y) * scale) / scale;
  const height = snapY(box.y + heights.reduce((sum, rowHeight) => sum + rowHeight, 0)) - box.y;
  ctx.save();
  traceRoundedRect(ctx, box.x, box.y, box.w, height, TABLE_RADIUS);
  ctx.fillStyle = palette.paper;
  ctx.fill();
  ctx.save();
  ctx.clip();
  let y = box.y;
  laid.forEach((row, rowIndex) => {
    let x = box.x;
    const rowBottom = snapY(y + (heights[rowIndex] ?? 0));
    for (const cell of row) {
      const background = cell.head ? head.fill : cell.tint;
      if (background !== undefined) {
        ctx.fillStyle = background;
        ctx.fillRect(x, y, cell.shape.w, rowBottom - y);
      }
      if (cell.dividers?.right) {
        ctx.fillStyle = palette.paper;
        ctx.fillRect(x + cell.shape.w - 1, y, 1, rowBottom - y);
      }
      drawRasterTextLines(ctx, cell.lines, cell.look, x + TABLE_CELL_PADDING.padX, y + TABLE_CELL_PADDING.padY, cell.look.px * TABLE_CELL_PADDING.line, {
        side: textAlignOf(cell.shape),
        w: cellWidth(cell.shape),
        unpicked: el.textAlign === undefined,
      });
      x += cell.shape.w;
    }
    y += heights[rowIndex] ?? 0;
    if (rowIndex < laid.length - 1) {
      ctx.fillStyle = lineColor;
      ctx.fillRect(box.x + 1, rowBottom - 1, box.w - 2, 1);
      ctx.fillStyle = palette.paper;
      let cellX = box.x;
      for (const cell of row) {
        if (cell.dividers?.bottom) ctx.fillRect(cellX, rowBottom - 1, cell.shape.w, 1);
        cellX += cell.shape.w;
      }
    }
  });
  ctx.restore();
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1;
  traceRoundedRect(ctx, box.x + 0.5, box.y + 0.5, box.w - 1, height - 1, TABLE_RADIUS - 0.5);
  ctx.stroke();
  ctx.restore();
}

/** Paints a picture (white frame, crop, tape) or a drawing (as is, cropped). */
function paintImage(scope: PaintScope, el: ImageElement, turn: number): void {
  const { ctx, options } = scope;
  const picture = options.image?.(el);
  const img = picture?.source;
  const natural = picture ? { w: picture.width, h: picture.height } : undefined;
  if (isSvgBase64DataUrl(el.src)) {
    if (!img || !natural) return;
    const view = el.crop ? imageCropNormalizedViewport(el, natural, el.crop) : undefined;
    if (view) ctx.drawImage(img, view.x * natural.w, view.y * natural.h, view.w * natural.w, view.h * natural.h, el.x, el.y, el.w, el.h);
    else ctx.drawImage(img, el.x, el.y, el.w, el.h);
    return;
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.2)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = -4 * Math.sin((turn * Math.PI) / 180);
  ctx.shadowOffsetY = 4 * Math.cos((turn * Math.PI) / 180);
  ctx.fillStyle = FRAME_INK[options.scheme].paper;
  ctx.fillRect(el.x, el.y, el.w, el.h);
  ctx.shadowColor = 'transparent';
  if (img && natural && natural.w > 0 && natural.h > 0) {
    const inner = { w: el.w - 2 * IMAGE_FRAME_PADDING, h: el.h - 2 * IMAGE_FRAME_PADDING };
    const view = imageCropNormalizedViewport(inner, natural, el.crop ?? DEFAULT_IMAGE_CROP);
    ctx.drawImage(img, view.x * natural.w, view.y * natural.h, view.w * natural.w, view.h * natural.h, el.x + IMAGE_FRAME_PADDING, el.y + IMAGE_FRAME_PADDING, inner.w, inner.h);
  } else {
    ctx.fillStyle = BLANK_FILL[options.scheme];
    ctx.fillRect(el.x + IMAGE_FRAME_PADDING, el.y + IMAGE_FRAME_PADDING, el.w - 2 * IMAGE_FRAME_PADDING, el.h - 2 * IMAGE_FRAME_PADDING);
  }
  if (el.video !== undefined) {
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = canvasFontFor(13, 500, options.faces);
    ctx.fillText('视频放不了', el.x + el.w / 2, el.y + el.h / 2, Math.max(0, el.w - 24));
  }
  ctx.fillStyle = FRAME_INK[options.scheme].tape;
  for (const [x, angle] of [
    [el.x + 8, -0.66],
    [el.x + el.w - 8, 0.66],
  ] as const) {
    ctx.save();
    ctx.translate(x, el.y);
    ctx.rotate(angle);
    ctx.fillRect(-23, -9, 46, 18);
    ctx.restore();
  }
  ctx.restore();
}

/** A card's paper, its soft shadow and hairline edge. */
function paintPaper(scope: PaintScope, box: Box, radius: number): void {
  const { ctx, options } = scope;
  const ink = CARD_INK[options.scheme];
  ctx.save();
  traceRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.shadowColor = 'rgba(11,11,11,.14)';
  ctx.shadowBlur = 8 * scope.scale;
  ctx.shadowOffsetY = 2 * scope.scale;
  ctx.fillStyle = ink.card;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1;
  ctx.strokeStyle = ink.line;
  ctx.stroke();
  ctx.restore();
}

/** Strokes a 24-grid glyph, `size` wide, from (x, y). */
function paintGlyph(scope: PaintScope, glyph: readonly string[], x: number, y: number, size: number, ink: string): void {
  const { ctx } = scope;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of glyph) ctx.stroke(scope.path(d));
  ctx.restore();
}

/** One line of card text, cut with an ellipsis, centered on `middle`. */
function paintLine(scope: PaintScope, text: string, x: number, middle: number, width: number, px: number, weight: number, ink: string): void {
  const { ctx, options } = scope;
  ctx.save();
  ctx.font = canvasFontFor(px, weight, options.faces);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.fillText(truncateToWidth(text, width, (run) => ctx.measureText(run).width), x, middle);
  ctx.restore();
}

/** The icon of a linked file's format; a plain page when there is none to go by. */
function paintFormat(scope: PaintScope, href: string, x: number, y: number, size: number, ink: string): void {
  const icon = href === '' ? undefined : scope.options.iconOf?.(href);
  paintGlyph(scope, icon === undefined ? FILE_GLYPH : [icon], x, y, size, ink);
}

/** A big link card: its frame and its file's name. What is in the file is not looked into from here. */
function paintFileCard(scope: PaintScope, el: LinkElement): void {
  const { ctx, options } = scope;
  const ink = CARD_INK[options.scheme];
  const { w, h } = linkSize(el);
  paintPaper(scope, { x: el.x, y: el.y, w, h }, FILE_RADIUS);
  ctx.fillStyle = ink.line;
  ctx.fillRect(el.x, el.y + FILE_BAR - 1, w, 1);
  paintFormat(scope, el.href, el.x + 12, el.y + (FILE_BAR - 14) / 2, 14, ink.muted);
  paintLine(scope, linkCardFace(el, new Map()).title, el.x + 32, el.y + FILE_BAR / 2, w - 44, 13, 500, ink.fg);
}

/** A small link card: icon tile, title, subtitle and the arrow that opens it. */
function paintLinkCard(scope: PaintScope, el: LinkElement): void {
  const { options, byId } = scope;
  const ink = CARD_INK[options.scheme];
  const { w, h } = LINK_CARD_SIZE;
  const face = linkCardFace(el, byId);
  paintPaper(scope, { x: el.x, y: el.y, w, h }, 12);
  scope.ctx.fillStyle = ink.tile;
  traceRoundedRect(scope.ctx, el.x + 10, el.y + (h - 34) / 2, 34, 34, 8);
  scope.ctx.fill();
  if (/^https?:/i.test(el.href)) paintGlyph(scope, GLOBE_GLYPH, el.x + 18, el.y + h / 2 - 9, 18, ink.fg);
  else paintFormat(scope, el.kind === undefined ? el.href : '', el.x + 18, el.y + h / 2 - 9, 18, ink.fg);
  paintLine(scope, face.title, el.x + 54, el.y + h / 2 - 8, w - 104, 14, 500, ink.fg);
  paintLine(scope, face.subtitle, el.x + 54, el.y + h / 2 + 9, w - 104, 12, 400, ink.muted);
  paintGlyph(scope, GO_GLYPH, el.x + w - 34, el.y + h / 2 - 8, 16, ink.muted);
}

/** The shared countdown as it was set: a picture has no clock. */
function paintTimer(scope: PaintScope, el: TimerElement): void {
  const { ctx, options } = scope;
  const ink = CARD_INK[options.scheme];
  paintPaper(scope, { x: el.x, y: el.y, w: TIMER_WIDTH, h: TIMER_HEIGHT }, 12);
  // `.wb-timer`: the face at the top left, what it is at the foot.
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink.fg;
  ctx.font = canvasFontFor(44, 600, options.faces);
  ctx.fillText(formatTimerFace(el.durationMs), el.x + 16, el.y + 14 + 24);
  ctx.fillStyle = ink.muted;
  ctx.font = canvasFontFor(11.5, 400, options.faces);
  ctx.fillText(`${formatTimerDuration(el.durationMs)} 倒计时`, el.x + 16, el.y + TIMER_HEIGHT - 12 - 7.5);
  ctx.restore();
}

/** Paints one element (already rotated). */
function paintElement(scope: PaintScope, el: BoardElement, turn: number): void {
  const { ctx, options } = scope;
  switch (el.type) {
    case 'container':
      return;
    case 'arrow':
      return paintArrow(scope, el);
    case 'note':
      return paintNote(scope, el, turn);
    case 'shape':
      return paintShape(scope, el);
    case 'text':
      return paintText(scope, el);
    case 'stroke': {
      ctx.save();
      ctx.translate(el.x, el.y);
      ctx.globalAlpha = scope.dark ? 0.95 : 0.92;
      if (!scope.dark) ctx.globalCompositeOperation = 'multiply';
      const drawing = strokeDrawing(el);
      if (drawing.filled) {
        ctx.fillStyle = themedInkColor(el.color, options.scheme);
        ctx.fill(scope.path(drawing.d), 'nonzero');
      } else {
        ctx.strokeStyle = themedInkColor(el.color, options.scheme);
        ctx.lineWidth = el.width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(scope.path(strokePointsToPath(el.points)));
      }
      ctx.restore();
      return;
    }
    case 'sticker':
      return paintSticker(scope, el, turn);
    case 'html': {
      ctx.save();
      traceRoundedRect(ctx, el.x, el.y, el.w, el.h, 10);
      ctx.fillStyle = BLANK_FILL[options.scheme];
      ctx.fill();
      ctx.fillStyle = CARD_INK[options.scheme].fg;
      ctx.font = canvasFontFor(13, 500, options.faces);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(htmlDocumentTitle(el.html) ?? '嵌入内容', el.x + el.w / 2, el.y + el.h / 2, Math.max(0, el.w - 24));
      ctx.restore();
      return;
    }
    case 'link':
      return isBigLink(el) ? paintFileCard(scope, el) : paintLinkCard(scope, el);
    case 'timer':
      return paintTimer(scope, el);
    case 'table':
      return paintTable(scope, el);
    case 'image':
      return paintImage(scope, el, turn);
  }
}

/**
 * Paints a section's title above it, in the board's own units like every other word on it (`.wb-container-title` at
 * 100 %: a 22 unit line 6 above the section). The editor enlarges titles when zoomed out; a card does not, or they
 * would lie over what is in the section.
 */
function paintSectionTitle(scope: PaintScope, el: ContainerElement): void {
  const { ctx, options, palette, measures } = scope;
  if (el.text.trim() !== '' && hasRoomForContainerTitle(el, 1)) {
    const scale = containerTitleScaleForZoom(1, measures.get(el.id)?.titleMost);
    ctx.save();
    ctx.font = canvasFontFor(containerTitleFontPx, 400, options.faces);
    ctx.textBaseline = 'middle';
    const title = truncateToWidth(singleLineTitleText(textWithListPrefixes(el.text, TEXT_PROFILES.title)), Math.max(0, el.w / scale - 8), (text) => ctx.measureText(text).width);
    ctx.translate(el.x + TITLE_INSET * scale, el.y - 17 * scale);
    ctx.scale(scale, scale);
    ctx.strokeStyle = palette.paper;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeText(title, 0, 0);
    ctx.fillStyle = sectionInkColor(el.color, options.scheme);
    ctx.fillText(title, 0, 0);
    ctx.restore();
  }
}

/** The board area the canvas shows, and canvas pixels per board unit: everything, centered, never past 100 %. */
export function fitBoard(elements: readonly BoardElement[], measures: ElementMeasures, width: number, height: number, ratio: number, most = ratio): { scale: number; board: Box } | undefined {
  const edge = EDGE * ratio;
  const room = { w: Math.max(1, width - 2 * edge), h: Math.max(1, height - 2 * edge) };
  const byId = new Map(elements.map((element) => [element.id, element]));
  const around = unionBounds(
    elements.flatMap((element) => {
      const box = element.type === 'arrow' ? arrowBox(element, byId, measures) : elementBoundsWithTitle(element, measures, false, 1);
      return box ? [box] : [];
    }),
  );
  if (!around) return undefined;
  const scale = Math.min(most, room.w / Math.max(1, around.w), room.h / Math.max(1, around.h));
  const w = width / scale;
  const h = height / scale;
  return { scale, board: { x: around.x + around.w / 2 - w / 2, y: around.y + around.h / 2 - h / 2, w, h } };
}

/** Where an arrow's line is, its heads and a label on it included roughly. */
function arrowBox(arrow: ArrowElement, byId: ElementsById, measures: ElementMeasures): Box | undefined {
  const line = measuredArrowGeometry(arrow, byId, measures);
  if (!line) return undefined;
  const { x0, y0, x1, y1 } = arrowLineBounds(line);
  const around = { x: x0 - ARROW_STROKE.head, y: y0 - ARROW_STROKE.head, w: x1 - x0 + 2 * ARROW_STROKE.head, h: y1 - y0 + 2 * ARROW_STROKE.head };
  const label = measuredArrowLabelBox(arrow, line, byId, measures);
  return label ? unionBounds([around, label]) : around;
}

/** Paints the board into the canvas of `ctx`, which is `width` by `height`; the canvas is covered. Returns canvas pixels per board unit. */
export function paintBoard(ctx: CanvasRenderingContext2D, options: PaintOptions): number {
  const { elements, scheme, width, height, ratio } = options;
  const palette = BOARD_THEME_COLORS[scheme];
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const measures = measureBoard(ctx, elements, scheme, options.faces);
  const fit = fitBoard(elements, measures, width, height, ratio, options.most);
  if (!fit) {
    ctx.restore();
    return 0;
  }
  const scope: PaintScope = {
    ctx,
    options,
    measures,
    ...fit,
    path: options.path ?? ((d) => new Path2D(d)),
    byId: new Map(elements.map((element) => [element.id, element])),
    backdrops: textBackdropColors(withMeasuredNoteHeights(elements, measures), measures, scheme),
    dark: scheme === 'dark',
    palette,
  };
  ctx.scale(fit.scale, fit.scale);
  ctx.translate(-fit.board.x, -fit.board.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const el of elements) {
    if (el.type !== 'container') continue;
    const box = elementLayoutBox(el, measures);
    ctx.save();
    ctx.translate(el.x, el.y);
    const outline = scope.path(shapePathData('frame', el.w, box?.h ?? el.h));
    ctx.fillStyle = sectionFillColor(el.color, scheme);
    ctx.fill(outline);
    ctx.strokeStyle = sectionLineColor(el.color, scheme);
    ctx.lineWidth = SECTION_LINE_WIDTH;
    ctx.stroke(outline);
    ctx.restore();
    // Part of the section, as in the editor: what lies on the board covers it.
    paintSectionTitle(scope, el);
  }
  for (const el of elements) {
    const turn = elementTurn(el);
    const box = elementLayoutBox(el, measures);
    const rotated = turn !== 0 && box !== undefined;
    if (rotated) {
      ctx.save();
      ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
      ctx.rotate((turn * Math.PI) / 180);
      ctx.translate(-box.x - box.w / 2, -box.y - box.h / 2);
    }
    paintElement(scope, el, turn);
    if (rotated) ctx.restore();
  }
  ctx.restore();
  return fit.scale;
}
