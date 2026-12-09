/** Integration check using actual configured FFmpeg/ffprobe/yt-dlp, without network. */
import "dotenv/config";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { DOWNLOAD_FORMAT_ARGS, prepareVideo } from "../src/services/media.js";
import { resolveMediaTool } from "../src/services/media-tools.js";
import { parsePgm } from "../src/services/scene-crop.js";
import type { FrameImage } from "../src/services/identify.js";

const dir = await mkdtemp(path.join(tmpdir(), "media-integration-"));
const exec = promisify(execFile);
try {
  const video = path.join(dir, "audio.mp4");
  const silent = path.join(dir, "silent.mp4");
  const long = path.join(dir, "long.mp4");
  const letterboxed = path.join(dir, "letterboxed.mp4");
  const ffmpeg = resolveMediaTool("ffmpeg");
  await exec(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:r=1:d=70", "-f", "lavfi", "-i", "sine=frequency=440:duration=70", "-c:v", "mpeg4", "-c:a", "aac", "-shortest", video], { windowsHide: true, timeout: 30_000 });
  await exec(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:r=1:d=2", "-c:v", "mpeg4", silent], { windowsHide: true, timeout: 30_000 });
  await exec(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x64:r=1:d=120", "-f", "lavfi", "-i", "color=c=red:s=64x64:r=1:d=27", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "mpeg4", long], { windowsHide: true, timeout: 30_000 });
  // A reposted-reel layout: a 16:9 film inside a 9:16 frame, with a caption band above it.
  await exec(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=360x640:r=10:d=12", "-f", "lavfi", "-i", "testsrc=s=360x202:r=10:d=12",
    "-filter_complex", "[0:v][1:v]overlay=0:219,drawbox=x=40:y=150:w=280:h=24:color=white:t=fill[v]", "-map", "[v]", "-c:v", "mpeg4", "-q:v", "2", letterboxed], { windowsHide: true, timeout: 30_000 });

  const decode = async (frame: FrameImage, name: string) => {
    const file = path.join(dir, `${name}.jpg`);
    await writeFile(file, Buffer.from(frame.base64, "base64"));
    await exec(ffmpeg, ["-v", "error", "-y", "-i", file, "-vf", "format=gray", path.join(dir, `${name}.pgm`)], { windowsHide: true });
    return parsePgm(await readFile(path.join(dir, `${name}.pgm`)));
  };

  const prepared = await prepareVideo({ bytes: await readFile(video) }, { includeAudio: true });
  assert.equal(prepared.frames.length, 5);
  assert.equal(prepared.sceneBox, undefined, "a uniform frame has no letterbox");
  assert.equal(prepared.sceneFrames, prepared.frames);
  assert.ok(prepared.audio && prepared.audio.length > 1_900_000 && prepared.audio.length < 2_000_000, "70-second source must produce at most 60 seconds of PCM audio");
  assert.equal(prepared.audio!.subarray(0, 4).toString(), "RIFF");
  const noAudio = await prepareVideo({ bytes: await readFile(silent) }, { includeAudio: true });
  assert.equal(noAudio.frames.length, 5);
  assert.equal(noAudio.audio, undefined);
  const excerpt = await prepareVideo({ bytes: await readFile(long) }, { includeAudio: true });
  assert.deepEqual(excerpt.excerpt, { sourceDurationSeconds: 147, startSeconds: 0, endSeconds: 120, trimmed: true });
  assert.equal(excerpt.frames.length, 5);
  for (const [index, frame] of excerpt.frames.entries()) {
    const file = path.join(dir, `selected-${index}.jpg`);
    await writeFile(file, Buffer.from(frame.base64, "base64"));
    const { stdout } = await exec(ffmpeg, ["-v", "error", "-i", file, "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { encoding: "buffer", windowsHide: true });
    assert.ok(stdout[2]! > 200 && stdout[0]! < 20, "selected frames must stay in the first 120-second blue scene, not the later red scene");
  }

  const reel = await prepareVideo({ bytes: await readFile(letterboxed) });
  assert.ok(reel.sceneBox, "the film inside a letterboxed reel must be detected");
  assert.ok(Math.abs(reel.sceneBox.y - 219 / 640) < 0.01 && Math.abs(reel.sceneBox.height - 202 / 640) < 0.01, `film rows found: ${JSON.stringify(reel.sceneBox)}`);
  assert.equal(reel.sceneFrames.length, 5);
  for (const [index, frame] of reel.sceneFrames.entries()) {
    const scene = await decode(frame, `scene-${index}`);
    assert.equal(scene.width, 360, "the crop is cut at source resolution and never upscaled");
    assert.ok(scene.height >= 196 && scene.height <= 204, `crop height ${scene.height}`);
    for (const y of [0, scene.height - 1]) {
      const row = scene.pixels.subarray(y * scene.width, (y + 1) * scene.width);
      assert.ok(row.filter(value => value > 40).length > scene.width / 2, "crop edges must be film, not black bars or the caption");
    }
  }
  const full = await decode(reel.frames[0]!, "full-0");
  assert.equal(full.width * 16, full.height * 9, "OCR still receives the full portrait frame");

  // Format choice on metadata where the site offers only separate video and audio streams.
  const stream = (format_id: string, height: number | null, vcodec: string, acodec: string) => ({ format_id, url: `https://example.invalid/${format_id}`, protocol: "https", ext: vcodec === "none" ? "m4a" : "mp4", width: height && height * 9 / 16, height, vcodec, acodec });
  const metadata = path.join(dir, "separate-streams.info.json");
  await writeFile(metadata, JSON.stringify({ id: "verify", title: "verify", extractor: "youtube", extractor_key: "Youtube", webpage_url: "https://youtube.com/shorts/verify", formats: [
    stream("160", 256, "avc1.4d400c", "none"), stream("134", 640, "avc1.4d401e", "none"), stream("398", 1280, "av01.0.05M.08", "none"),
    stream("136", 1280, "avc1.4d401f", "none"), stream("137", 1920, "avc1.640028", "none"), stream("251", null, "none", "opus"), stream("140", null, "none", "mp4a.40.2"),
  ] }));
  const { stdout: chosen } = await exec(resolveMediaTool("yt-dlp"), ["--ignore-config", "--load-info-json", metadata, ...DOWNLOAD_FORMAT_ARGS, "--simulate", "--print", "%(format_id)s"], { windowsHide: true, timeout: 60_000 });
  assert.equal(chosen.trim(), "136+140", "separate streams must resolve to 720p H.264 with AAC, not the worst stream");

  console.log("Actual media integration passed: five frames, 60-second audio cap, silent-video fallback, 147-second source excerpted with no later frames, letterboxed film cropped at source resolution, 720p stream chosen from separate streams.");
} finally { await rm(dir, { recursive: true, force: true }); }
