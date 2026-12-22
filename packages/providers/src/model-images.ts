import { bytesToBase64 } from "./bytes";
import { type ModelMessage, type ModelRequest, PDF_MEDIA_TYPE, type ToolImage } from "./types";

/**
 * Pictures sent to a model stay around this size (docs/adr/doug-0220-tolerant-provider-send.md): a larger one is
 * redrawn, a smaller one goes as it is. About 512 KiB keeps screenshots readable and the request under the usual
 * provider caps.
 */
export const MODEL_SEND_IMAGE_BYTES = 512 * 1024;

/** Long side kept while the picture is still over the target, so text on a screenshot stays readable. */
const READABLE_EDGE = 1280;
/** Last resort when even `READABLE_EDGE` is over the target. */
const MIN_EDGE = 800;
const QUALITIES = [80, 62, 48] as const;
const MAX_PIXELS = 50_000_000;

interface BunImageLike {
  metadata(): Promise<{ width?: number; height?: number }>;
  resize(width: number, height: number, options: { fit: "inside"; withoutEnlargement: boolean }): BunImageLike;
  jpeg(options: { quality: number }): { bytes(): Promise<Uint8Array> };
}

type BunImageCtor = new (bytes: Uint8Array, options?: { maxPixels?: number }) => BunImageLike;

const bunImageCtor = (): BunImageCtor | null => (globalThis as { Bun?: { Image?: BunImageCtor } }).Bun?.Image ?? null;

const decode = (data: string) => new Uint8Array(Buffer.from(data, "base64"));

async function jpegOf(
  ImageCtor: BunImageCtor,
  bytes: Uint8Array,
  edge: number | null,
  quality: number,
): Promise<Uint8Array> {
  const image = new ImageCtor(bytes, { maxPixels: MAX_PIXELS });
  const drawn = edge === null ? image : image.resize(edge, edge, { fit: "inside", withoutEnlargement: true });
  return drawn.jpeg({ quality }).bytes();
}

/**
 * One picture at most `target` bytes. Already at or under the target: the same object. A PDF is never redrawn. When
 * the bytes can't be read, the original goes out.
 */
export async function shrinkToolImage(image: ToolImage, target = MODEL_SEND_IMAGE_BYTES): Promise<ToolImage> {
  if (image.mediaType === PDF_MEDIA_TYPE) return image;
  const original = decode(image.data);
  if (original.byteLength <= target) return image;
  const ImageCtor = bunImageCtor();
  if (!ImageCtor) return image;
  try {
    const meta = await new ImageCtor(original, { maxPixels: MAX_PIXELS }).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (!width || !height) return image;
    const long = Math.max(width, height);
    const held: { bytes: Uint8Array | null } = { bytes: null };
    const consider = (drawn: Uint8Array) => {
      if (!held.bytes || drawn.byteLength < held.bytes.byteLength) held.bytes = drawn;
      return drawn.byteLength <= target;
    };
    let edge = long > READABLE_EDGE ? READABLE_EDGE : long;
    for (const quality of QUALITIES) {
      const drawn = await jpegOf(ImageCtor, original, edge < long ? edge : null, quality);
      if (consider(drawn)) return { mediaType: "image/jpeg", data: bytesToBase64(drawn) };
    }
    while (edge > MIN_EDGE) {
      edge = Math.max(MIN_EDGE, Math.round(edge * 0.8));
      const drawn = await jpegOf(ImageCtor, original, edge, 62);
      if (consider(drawn)) return { mediaType: "image/jpeg", data: bytesToBase64(drawn) };
    }
    if (edge < long) {
      const drawn = await jpegOf(ImageCtor, original, edge, 48);
      if (consider(drawn)) return { mediaType: "image/jpeg", data: bytesToBase64(drawn) };
    }
    const smallest = held.bytes;
    if (smallest && smallest.byteLength < original.byteLength)
      return { mediaType: "image/jpeg", data: bytesToBase64(smallest) };
    return image;
  } catch {
    return image;
  }
}

const shrinkImages = async (images: ToolImage[], target: number) => {
  const out: ToolImage[] = [];
  for (const image of images) out.push(await shrinkToolImage(image, target));
  return out;
};

async function shrinkMessages(messages: ModelMessage[], target: number): Promise<ModelMessage[]> {
  const out: ModelMessage[] = [];
  for (const message of messages) {
    if (typeof message.content === "string") {
      out.push(message);
      continue;
    }
    const content = [];
    for (const block of message.content) {
      if (block.type !== "tool_result" || !block.images?.length) {
        content.push(block);
        continue;
      }
      content.push({ ...block, images: await shrinkImages(block.images, target) });
    }
    out.push({ ...message, content });
  }
  return out;
}

/** The request with every tool-result picture at most `target` bytes; PDFs and smaller pictures unchanged. */
export async function withModelImages(request: ModelRequest, target = MODEL_SEND_IMAGE_BYTES): Promise<ModelRequest> {
  if (
    !request.messages.some(
      (m) => typeof m.content !== "string" && m.content.some((b) => b.type === "tool_result" && b.images?.length),
    )
  )
    return request;
  return { ...request, messages: await shrinkMessages(request.messages, target) };
}

/** Whether two requests carry the same picture bytes (a shrink that changed nothing is not worth another call). */
export function sameModelImages(a: ModelRequest, b: ModelRequest): boolean {
  const pics = (request: ModelRequest) => {
    const out: string[] = [];
    for (const message of request.messages) {
      if (typeof message.content === "string") continue;
      for (const block of message.content)
        if (block.type === "tool_result")
          for (const image of block.images ?? [])
            out.push(`${image.mediaType}:${image.data.length}:${image.data.slice(0, 32)}`);
    }
    return out.join("|");
  };
  return pics(a) === pics(b);
}
