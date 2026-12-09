/**
 * Reposted clips often letterbox the film inside a portrait frame, surrounded by flat
 * black or white bars and an uploader caption. Vision models get more useful pixels from
 * the film alone; OCR still reads the full frames, so overlay text remains as evidence.
 */
export interface GrayImage { width: number; height: number; pixels: Uint8Array }
/** The film area as fractions of the frame, so it applies to any rendition of the video. */
export interface SceneBox { x: number; y: number; width: number; height: number }

/** Pixels within this 8-bit distance of their line's mean count as flat, allowing for compression noise. */
const FLAT_TOLERANCE = 24;
/** A row or column belongs to the picture if more than this share of it varies in any frame. */
const VARIED_SHARE = 0.02;
/** A widescreen film in a portrait frame fills ~24% of its height; smaller bands are overlays. */
const MIN_SIDE_SHARE = 0.15;
/** Cropping away less than this little of the frame is not worth the risk of trimming the film. */
const MAX_AREA_SHARE = 0.85;
/**
 * Margin trimmed where the film meets a bar: scaling blends the boundary line, and caption
 * boxes often end in a soft border that would otherwise remain as a bright sliver.
 */
const EDGE_MARGIN = 0.01;

/** Parse the binary PGM (P5, 8-bit) that ffmpeg writes for a gray frame. */
export function parsePgm(bytes: Uint8Array): GrayImage {
  const header = String.fromCharCode(...bytes.subarray(0, 64)).match(/^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/);
  if (!header) throw new Error("Not a binary PGM image");
  const [width, height, maxValue] = header.slice(1).map(Number) as [number, number, number];
  const start = header[0].length;
  if (maxValue !== 255 || !width || !height || bytes.length < start + width * height) throw new Error("Unsupported PGM image");
  return { width, height, pixels: bytes.subarray(start, start + width * height) };
}

/** The share of pixels in a one-pixel-wide line that differ noticeably from the line's mean. */
function variedShare(image: GrayImage, x0: number, x1: number, y0: number, y1: number): number {
  const count = (x1 - x0) * (y1 - y0);
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += image.pixels[y * image.width + x]!;
  const mean = sum / count;
  let varied = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) if (Math.abs(image.pixels[y * image.width + x]! - mean) > FLAT_TOLERANCE) varied++;
  }
  return varied / count;
}

/** The longest contiguous run of indexes for which `isPicture` holds, as [start, end). */
function longestRun(length: number, isPicture: (index: number) => boolean): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null;
  let start = -1;
  for (let index = 0; index <= length; index++) {
    if (index < length && isPicture(index)) {
      if (start < 0) start = index;
      continue;
    }
    if (start >= 0 && (!best || index - start > best.end - best.start)) best = { start, end: index };
    start = -1;
  }
  return best;
}

/**
 * Find the film inside flat bars. A line counts as bar only if it is flat in every
 * frame, so a dark or plain shot in one frame cannot trim the picture. Caption bands are
 * usually separated from the film by bar rows; the tallest varied band is the film.
 * Returns null when there are no clear bars, rather than guessing.
 */
export function detectSceneBox(frames: GrayImage[]): SceneBox | null {
  const [first] = frames;
  // One still cannot tell bars from a plain or dark scene.
  if (!first || frames.length < 2) return null;
  const { width, height } = first;
  if (frames.some(frame => frame.width !== width || frame.height !== height || frame.pixels.length < width * height)) return null;
  const found = longestRun(height, y => frames.some(frame => variedShare(frame, 0, width, y, y + 1) > VARIED_SHARE));
  if (!found) return null;
  const rows = trimEdges(found, height);
  const columns = longestRun(width, x => frames.some(frame => variedShare(frame, x, x + 1, rows.start, rows.end) > VARIED_SHARE));
  if (!columns) return null;
  const { start: left, end: right } = trimEdges(columns, width);
  const boxWidth = right - left;
  const boxHeight = rows.end - rows.start;
  if (boxWidth < width * MIN_SIDE_SHARE || boxHeight < height * MIN_SIDE_SHARE) return null;
  if (boxWidth * boxHeight > width * height * MAX_AREA_SHARE) return null;
  const share = (value: number, total: number) => Number((value / total).toFixed(4));
  return { x: share(left, width), y: share(rows.start, height), width: share(boxWidth, width), height: share(boxHeight, height) };
}

/** Trim the margin on each side that borders a bar; sides at the frame edge stay. */
function trimEdges(run: { start: number; end: number }, length: number): { start: number; end: number } {
  const margin = Math.ceil((run.end - run.start) * EDGE_MARGIN);
  return { start: run.start > 0 ? run.start + margin : 0, end: run.end < length ? run.end - margin : length };
}

/** An ffmpeg crop filter for the box, relative to the input size (and after auto-rotation). */
export function cropFilter(box: SceneBox): string {
  return `crop=w=iw*${box.width}:h=ih*${box.height}:x=iw*${box.x}:y=ih*${box.y}`;
}
