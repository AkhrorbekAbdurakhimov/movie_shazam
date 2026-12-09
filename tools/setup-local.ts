import { createReadStream } from "node:fs";
import { mkdir, open, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
async function checksum(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function asset(url: string, relative: string, expected: string): Promise<void> {
  const target = path.resolve(root, relative);
  if (path.relative(root, target).startsWith("..")) throw new Error("Asset path escaped project");
  await mkdir(path.dirname(target), { recursive: true });
  if (await checksum(target).catch(() => "") === expected) { console.log(`Ready: ${relative}`); return; }
  console.log(`Downloading: ${relative}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status}`);
  const partial = `${target}.partial`;
  const file = await open(partial, "w");
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 550_000_000) throw new Error("Model download exceeds size limit");
      await file.write(chunk);
    }
  } finally { await file.close(); }
  if (await checksum(partial) !== expected) throw new Error(`Checksum mismatch: ${relative}`);
  await rename(partial, target);
}

if (process.platform !== "win32") throw new Error("This installer targets Windows. Configure local Whisper and OCR paths manually on other systems.");
await asset("https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip", "tools/downloads/whisper-bin-x64-v1.9.2.zip", "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a");
await mkdir(path.join(root, "tools/bin/whisper"), { recursive: true });
await promisify(execFile)("tar.exe", ["-xf", path.join(root, "tools/downloads/whisper-bin-x64-v1.9.2.zip"), "-C", path.join(root, "tools/bin/whisper")], { windowsHide: true, timeout: 30_000 });
await asset("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin", "tools/models/ggml-small.bin", "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b");
await asset("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata", "tools/models/tessdata/eng.traineddata", "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2");
await asset("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/uzb.traineddata", "tools/models/tessdata/uzb.traineddata", "0e39021eefe692906b50d9bd22e580fa57fe43fa35db6846ad8b6369ddc21ea8");
console.log("Local speech and OCR assets installed. Runtime extraction uses no cloud API.");
