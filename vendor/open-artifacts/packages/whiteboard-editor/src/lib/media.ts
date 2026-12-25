// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。没有上传能力放不了视频：去掉读视频尺寸、首帧和视频限额的代码。见 vendor/open-artifacts/CHANGES.md。
/**
 * Browser helpers for pictures people add to the board: telling which files
 * the board takes, shrinking pictures to fit the stored limits, and
 * encoding a small inline picture when uploads are unavailable. Videos are
 * only told apart, so the board can say it takes none.
 *
 * Everything here needs a DOM (canvas, `createImageBitmap`, `<img>`).
 */

import { blobToDataUrl, drawScaled, edgeScale, encodePreferringWebp } from '@openartifactsai/export-kit';

/** Picture types the board takes. */
export const IMAGE_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];
/** Picture types that are re-encoded before upload (browsers draw them, the board stores a raster). */
const TRANSCODED_IMAGE_TYPES: readonly string[] = ['image/avif', 'image/bmp', 'image/svg+xml'];

/** Largest GIF uploaded as is (2 MB); larger ones keep only a still frame. */
export const MAX_IMAGE_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Stored pictures are shrunk under this many bytes (1.5 MB)… */
export const MAX_STORED_IMAGE_BYTES = 1.5 * 1024 * 1024;
/** …and this many pixels on the longest edge. */
export const MAX_STORED_IMAGE_EDGE = 2560;
/** Largest inline picture, in bytes, when uploads are unavailable. */
export const MAX_INLINE_IMAGE_BYTES = 70 * 1024;

/** First longest edge tried for an inline picture. */
const INLINE_START_EDGE = 1280;
/** Each retry shrinks the edge by this ratio. */
const SHRINK_RATIO = 0.7;
/** Smallest edge tried before giving up. */
const MIN_EDGE = 64;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

/** A file's type, guessed from its name when the browser left it empty. */
export function fileMimeType(file: Pick<File, 'type' | 'name'>): string {
  const declared = (file.type.split(';')[0] ?? '').trim().toLowerCase();
  if (declared) return declared;
  const extension = /\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
  return MIME_BY_EXTENSION[extension] ?? '';
}

/** True for a picture the board takes (directly or re-encoded). */
export function isImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  const type = fileMimeType(file);
  return IMAGE_MIME_TYPES.includes(type) || TRANSCODED_IMAGE_TYPES.includes(type);
}

/** True for any video file (the board takes none). */
export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  return fileMimeType(file).startsWith('video/');
}

/** True for a picture or video file: the importer takes it in hand, a video to say it can't be added. */
export function isBoardMediaFile(file: Pick<File, 'type' | 'name'>): boolean {
  return isImageFile(file) || isVideoFile(file);
}

/** Why a picture was refused. */
export type MediaRefusal = 'too_large' | 'decode_failed';

/** The message for a refusal. */
export function mediaRefusalMessage(reason: MediaRefusal): string {
  return reason === 'too_large' ? '图片过大。' : '无法读取图片。';
}

/* -------------------------------------------------------------------------- */
/* Pictures                                                                   */
/* -------------------------------------------------------------------------- */

/** Pixel size of a picture. */
export interface PixelSize {
  w: number;
  h: number;
}

/** Decodes a picture (SVG through an `<img>`, which also works where `createImageBitmap` refuses SVG). */
async function decodeImage(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (fileMimeType(blob as File) !== 'image/svg+xml') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fall through to <img>, which decodes more formats in some browsers.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      // An SVG without a size: draw it at a reasonable default.
      image.width = 800;
      image.height = 600;
    }
    return image;
  } finally {
    // The decoded image stays drawable after the URL is gone.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function sourceSize(source: ImageBitmap | HTMLImageElement): PixelSize {
  return source instanceof HTMLImageElement ? { w: source.naturalWidth || source.width, h: source.naturalHeight || source.height } : { w: source.width, h: source.height };
}

function closeSource(source: ImageBitmap | HTMLImageElement): void {
  if (!(source instanceof HTMLImageElement)) source.close();
}

/** Pixel size of a picture file, or `undefined` when it cannot be decoded. */
export async function imagePixelSize(blob: Blob): Promise<PixelSize | undefined> {
  try {
    const source = await decodeImage(blob);
    const size = sourceSize(source);
    closeSource(source);
    return size.w > 0 && size.h > 0 ? size : undefined;
  } catch {
    return undefined;
  }
}

/** Draws a picture at most `maxEdge` pixels on its longest side. */
function drawWithin(source: ImageBitmap | HTMLImageElement, size: PixelSize, maxEdge: number): HTMLCanvasElement {
  const canvas = drawScaled(source, size.w, size.h, edgeScale(size.w, size.h, maxEdge), { smoothing: 'high' });
  if (!canvas) throw new Error('无法使用二维画布。');
  return canvas;
}

/** True when any pixel is not fully opaque (such pictures keep transparency as WebP/PNG). */
function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext('2d');
  if (!context) return false;
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let index = 3; index < data.length; index += 4) if (data[index]! < 255) return true;
  return false;
}

/** Encodes a canvas, WebP first (smallest), then JPEG or PNG as the browser allows. */
async function encodeCanvas(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const encoded = await encodePreferringWebp(canvas, quality, () => (hasTransparency(canvas) ? 'image/png' : 'image/jpeg'));
  if (!encoded) throw new Error('无法编码图片。');
  return encoded;
}

/**
 * Shrinks a picture until it is under `maxBytes` and `maxEdge`: each try
 * draws it smaller (×0.7) until the edge reaches {@link MIN_EDGE}.
 */
export async function downsampleImage(blob: Blob, options: { maxEdge: number; maxBytes: number }): Promise<Blob> {
  const source = await decodeImage(blob);
  try {
    const size = sourceSize(source);
    let edge = Math.min(options.maxEdge, Math.max(size.w, size.h));
    for (;;) {
      const encoded = await encodeCanvas(drawWithin(source, size, edge), 0.86);
      if (encoded.size <= options.maxBytes || edge <= MIN_EDGE) {
        if (encoded.size > options.maxBytes) throw new Error('图片缩小后仍然过大。');
        return encoded;
      }
      edge = Math.max(MIN_EDGE, Math.floor(edge * SHRINK_RATIO));
    }
  } finally {
    closeSource(source);
  }
}

/** A small inline picture (`data:image/…;base64`) for boards without uploads. */
export async function inlineImageDataUrl(blob: Blob): Promise<string> {
  const small = await downsampleImage(blob, { maxEdge: INLINE_START_EDGE, maxBytes: MAX_INLINE_IMAGE_BYTES });
  return blobToDataUrl(small, () => new Error('无法读取文件。'));
}

/**
 * The picture to upload: GIFs as they are (so they keep moving), SVG, AVIF
 * and BMP re-encoded, and anything over the stored limits shrunk.
 */
export async function prepareImageUpload(file: Blob): Promise<Blob> {
  const type = fileMimeType(file as File);
  if (type === 'image/gif') return file;
  if (TRANSCODED_IMAGE_TYPES.includes(type)) return downsampleImage(file, { maxEdge: MAX_STORED_IMAGE_EDGE, maxBytes: MAX_STORED_IMAGE_BYTES });
  const size = await imagePixelSize(file);
  if (file.size <= MAX_STORED_IMAGE_BYTES && size !== undefined && Math.max(size.w, size.h) <= MAX_STORED_IMAGE_EDGE) return file;
  return downsampleImage(file, { maxEdge: MAX_STORED_IMAGE_EDGE, maxBytes: MAX_STORED_IMAGE_BYTES });
}
