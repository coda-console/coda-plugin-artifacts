// 已修改（Coda Artifacts）：去掉超限视频的压缩队列（editor-kit 的 video-shrink，用 mediabunny）；没有上传能力放不了视频，选、拖、贴进来的都说一句；上传占位只给这一页自己画（多人协作已裁掉）；切换后丢弃在途图片和视频导入结果。将白板编辑器文案改为中文。看旧版本时不收新的，之前传着的照样加上。见 vendor/open-artifacts/CHANGES.md。
/**
 * Adding pictures to the board, from the toolbar's file picker, a drop or
 * a paste.
 *
 * Pictures are uploaded to the artifact's asset store (`/_blob/<id>`),
 * shrunk first when over the stored limits. Without uploads, or when an
 * upload fails, a picture goes in as a small inline image instead. Videos
 * are not taken: a message says so.
 *
 * New items land at the given board point (a drop) or the middle of the
 * view, side by side, and end up selected. Each file is sized first, so
 * while it uploads a placeholder shows where it will land (`collab/uploads.ts`).
 *
 * Other files are not taken either: a message says so.
 */

import { toast } from '@openartifactsai/ui';
import { MAX_ELEMENT_SIZE, createElementId, wouldExceedElementLimit, type ElementId, type ImageElement } from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';
import {
  fileMimeType,
  inlineImageDataUrl,
  isImageFile,
  isVideoFile,
  imagePixelSize,
  mediaRefusalMessage,
  prepareImageUpload,
  type MediaRefusal,
  type PixelSize,
} from '../lib/media.ts';
import { endUpload, showUpload } from '../collab/uploads.ts';
import { changeElements, useBoard } from '../state/board.ts';
import { lookingBack } from '../state/looking-back.ts';
import { ensureEditable } from './actions.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { revealElements, viewCenter } from './navigation.ts';
import { maybeSession } from './session.ts';

/** Longest edge of a new picture, in screen pixels at the current zoom. */
const NEW_MEDIA_SCREEN_EDGE = 400;
/** Smallest edge of a new picture, in board units. */
const MIN_MEDIA_EDGE = 16;
/** Space between pictures added together. */
const MEDIA_GAP = 24;

/** A picture sized and placed, about to upload. */
interface PlacedMedia {
  file: File;
  /** Where it lands. */
  element: Pick<ImageElement, 'id' | 'x' | 'y' | 'w' | 'h'>;
  /** The picture itself while it uploads (an object URL). */
  preview: string;
}

/** A picture uploaded: what its element shows. */
interface UploadedMedia {
  src: string;
}

/** Uploads a blob; `undefined` when uploads are unavailable or fail. */
async function upload(blob: Blob, name: string): Promise<string | undefined> {
  const assets = maybeSession()?.assets;
  if (!assets) return undefined;
  try {
    const record = await assets.upload(blob, { name });
    return record.url;
  } catch {
    return undefined;
  }
}

/** The pixel size of a picture. */
async function sizeMedia(file: File): Promise<{ size: PixelSize } | MediaRefusal> {
  const size = await imagePixelSize(file);
  return size === undefined ? 'decode_failed' : { size };
}

/** Uploads one picture: to the asset store when possible, else inline. */
async function uploadPicture(file: File): Promise<UploadedMedia | MediaRefusal> {
  const gifTooLarge = fileMimeType(file) === 'image/gif' && file.size > 2 * 1024 * 1024;
  if (!gifTooLarge && maybeSession()?.assets) {
    try {
      const prepared = await prepareImageUpload(file);
      const url = await upload(prepared, file.name);
      if (url !== undefined) return { src: url };
    } catch {
      // Fall back to an inline picture below.
    }
  }
  try {
    return { src: await inlineImageDataUrl(file) };
  } catch {
    return 'too_large';
  }
}

/** The size a new picture is drawn at: its own size, but at most a comfortable share of the view. */
function displaySize(size: PixelSize): PixelSize {
  const zoom = useCamera.getState().camera.zoom;
  const longest = Math.max(size.w, size.h);
  const scale = Math.min(1, NEW_MEDIA_SCREEN_EDGE / zoom / longest, MAX_ELEMENT_SIZE / longest);
  return { w: Math.max(MIN_MEDIA_EDGE, Math.round(size.w * scale)), h: Math.max(MIN_MEDIA_EDGE, Math.round(size.h * scale)) };
}

/** Lays pictures of `sizes` out side by side, centered on a point. */
function placeMedia(sizes: readonly PixelSize[], center: Point): Array<Pick<ImageElement, 'id' | 'x' | 'y' | 'w' | 'h'>> {
  const drawn = sizes.map(displaySize);
  const totalW = drawn.reduce((sum, size) => sum + size.w, 0) + MEDIA_GAP * (drawn.length - 1);
  let x = center.x - totalW / 2;
  return drawn.map((size) => {
    const box = { id: createElementId(), x: Math.round(x), y: Math.round(center.y - size.h / 2), w: size.w, h: size.h };
    x += size.w + MEDIA_GAP;
    return box;
  });
}

/** Told when a video is picked, dropped or pasted: nothing here can store one. */
export const NO_VIDEO_MESSAGE = '白板放不了视频';

/** Message for files the board does not take. */
export function unsupportedFilesMessage(): string {
  return '这种文件放不进白板';
}

/** Adds pictures to the board; other files, videos among them, are refused with a notice. */
export async function insertFiles(files: readonly File[], at?: Point): Promise<void> {
  const session = maybeSession();
  if (!session?.canEdit || !ensureEditable()) return;
  const media = files.filter(isImageFile);
  const videos = files.filter((file) => !isImageFile(file) && isVideoFile(file));
  if (videos.length > 0) toast.add({ title: NO_VIDEO_MESSAGE });
  if (media.length + videos.length < files.length) toast.add({ title: unsupportedFilesMessage() });
  if (media.length === 0) return;
  const room = !wouldExceedElementLimit(useBoard.getState().board.content, media.length);
  if (!room) {
    toast.add({ title: '白板已满。', description: '请先移除部分元素。' });
    return;
  }
  const center = at ?? viewCenter();
  const sized = await Promise.all(media.map(sizeMedia));
  if (session !== maybeSession()) return;
  const refused: Array<readonly [MediaRefusal, File]> = [];
  const sizedFiles: Array<{ file: File; size: PixelSize }> = [];
  sized.forEach((result, index) => {
    if (typeof result === 'string') refused.push([result, media[index]!]);
    else sizedFiles.push({ file: media[index]!, ...result });
  });
  const boxes = placeMedia(
    sizedFiles.map((item) => item.size),
    center,
  );
  const placed: PlacedMedia[] = sizedFiles.map((item, index) => {
    const element = boxes[index]!;
    const preview = URL.createObjectURL(item.file);
    showUpload(element, preview);
    return { file: item.file, element, preview };
  });
  const uploaded = await Promise.all(placed.map((item) => uploadPicture(item.file)));
  if (session !== maybeSession()) {
    for (const item of placed) URL.revokeObjectURL(item.preview);
    return;
  }
  const elements: ImageElement[] = [];
  uploaded.forEach((result, index) => {
    const item = placed[index]!;
    if (typeof result === 'string') refused.push([result, item.file]);
    else elements.push({ ...item.element, type: 'image', src: result.src });
  });
  if (refused.length > 0) {
    const [reason] = refused[0]!;
    toast.add({ title: mediaRefusalMessage(reason), ...(refused.length > 1 ? { description: `未能添加 ${refused.length} 个文件。` } : {}) });
  }
  const added = elements.length > 0 && changeElements((current) => [...current, ...elements], { label: '添加图片', regardless: true });
  for (const item of placed) {
    endUpload(item.element.id);
    URL.revokeObjectURL(item.preview);
  }
  // It lands also while an old version is looked at; it is not on screen then.
  if (added && !lookingBack()) {
    useSelection.getState().select(elements.map((element) => element.id));
    revealElements(elements);
  }
}
