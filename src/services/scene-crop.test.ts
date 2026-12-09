import test from "node:test";
import assert from "node:assert/strict";
import { cropFilter, detectSceneBox, parsePgm, type GrayImage } from "./scene-crop.js";

function frame(width: number, height: number, paint: (x: number, y: number) => number): GrayImage {
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[y * width + x] = paint(x, y);
  return { width, height, pixels };
}
/** Compressed black is rarely 0: bars carry a little noise. */
const blackBar = (x: number, y: number) => 12 + (x * 7 + y * 13) % 25;
const whiteBar = (x: number, y: number) => 238 + (x * 5 + y * 3) % 12;
/** Footage varies along every row and column. */
const footage = (x: number, y: number) => 40 + (x * 37 + y * 11) % 180;
/** A static uploader caption above the film, separated from it by bar rows. */
const caption = (x: number, y: number) => y >= 15 && y < 20 && x % 3 === 0 ? 235 : blackBar(x, y);

// Expected boxes trim a 1% margin (one line here) where the film meets a bar, never at
// the frame edge: film rows 30-69 become 31-68, i.e. y 0.31 and height 0.38.
test("a letterboxed reel crops to the film, not the caption or bars", () => {
  const shot = frame(60, 100, (x, y) => y >= 30 && y < 70 ? footage(x, y) : caption(x, y));
  // A dark shot must not trim the film: rows count as bars only if flat in every frame.
  const darkTop = frame(60, 100, (x, y) => y >= 50 && y < 70 ? footage(x, y) : caption(x, y));
  assert.deepEqual(detectSceneBox([shot, darkTop]), { x: 0, y: 0.31, width: 1, height: 0.38 });
  assert.deepEqual(detectSceneBox([darkTop, shot]), { x: 0, y: 0.31, width: 1, height: 0.38 });
  const topFilm = frame(60, 100, (x, y) => y < 50 ? footage(x, y) : blackBar(x, y));
  assert.deepEqual(detectSceneBox([topFilm, topFilm]), { x: 0, y: 0, width: 1, height: 0.49 }, "the frame edge is not trimmed");
});

test("white bars and a white caption box are handled like black bars", () => {
  // Caption text sits in rows 10-17 of a white box; the film starts after a flat white gap.
  const reel = frame(60, 100, (x, y) => y >= 10 && y < 18 && x % 4 < 2 ? 30 : y >= 25 && y < 75 ? footage(x, y) : whiteBar(x, y));
  assert.deepEqual(detectSceneBox([reel, reel]), { x: 0, y: 0.26, width: 1, height: 0.48 });
});

test("pillarboxed film is trimmed on both axes", () => {
  const film = frame(100, 100, (x, y) => y >= 25 && y < 75 && x >= 20 && x < 80 ? footage(x, y) : blackBar(x, y));
  assert.deepEqual(detectSceneBox([film, film]), { x: 0.21, y: 0.26, width: 0.58, height: 0.48 });
});

test("unclear or unhelpful crops are skipped rather than guessed", () => {
  const full = frame(50, 50, footage);
  assert.equal(detectSceneBox([full, full]), null, "no bars");
  const plain = frame(50, 50, () => 128);
  assert.equal(detectSceneBox([plain, plain]), null, "a plain frame has no picture to find");
  const thinBars = frame(100, 100, (x, y) => y >= 5 && y < 95 ? footage(x, y) : blackBar(x, y));
  assert.equal(detectSceneBox([thinBars, thinBars]), null, "removing 10% is not worth the risk");
  const black = frame(50, 50, blackBar);
  assert.equal(detectSceneBox([black, black]), null, "all-black frames");
  const captionOnly = frame(60, 100, caption);
  assert.equal(detectSceneBox([captionOnly, captionOnly]), null, "a thin overlay band is not a film");
  const film = frame(60, 100, (x, y) => y >= 30 && y < 70 ? footage(x, y) : blackBar(x, y));
  assert.equal(detectSceneBox([film]), null, "one still cannot separate bars from a plain scene");
  assert.equal(detectSceneBox([film, frame(60, 90, footage)]), null, "frames of different sizes");
  assert.equal(detectSceneBox([]), null);
});

test("PGM frames from ffmpeg parse without consuming pixel bytes as header", () => {
  // First pixel "5" and second "\n" look like header text and must stay pixels.
  const image = parsePgm(Buffer.concat([Buffer.from("P5\n3 2\n255\n"), Buffer.from([53, 10, 2, 3, 4, 5])]));
  assert.equal(image.width, 3);
  assert.equal(image.height, 2);
  assert.deepEqual([...image.pixels], [53, 10, 2, 3, 4, 5]);
  assert.throws(() => parsePgm(Buffer.from("P2\n1 1\n255\n0")), /Not a binary PGM/);
  assert.throws(() => parsePgm(Buffer.concat([Buffer.from("P5\n1 1\n65535\n"), Buffer.from([0, 0])])), /Unsupported/);
  assert.throws(() => parsePgm(Buffer.concat([Buffer.from("P5\n4 4\n255\n"), Buffer.from([1, 2, 3])])), /Unsupported/);
});

test("crop filter is relative to the input size, so it fits any rendition", () => {
  assert.equal(cropFilter({ x: 0, y: 0.2896, width: 1, height: 0.4208 }), "crop=w=iw*1:h=ih*0.4208:x=iw*0:y=ih*0.2896");
});
