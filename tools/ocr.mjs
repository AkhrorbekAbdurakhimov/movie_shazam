import { createWorker, OEM, PSM } from "tesseract.js";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const [dir, langPath, output] = process.argv.slice(2);
if (!dir || !langPath || !output) throw new Error("Usage: ocr.mjs DIR LOCAL_LANGUAGE_DATA OUTPUT");
// A separate process lets the caller terminate a stuck worker, including initialization.
const worker = await createWorker(["eng", "uzb"], OEM.LSTM_ONLY, { langPath, gzip: false, cacheMethod: "none" });
try {
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  const frames = [];
  for (const file of (await readdir(dir)).filter(name => /^frame-\d\.img$/.test(name)).sort().slice(0, 5)) {
    const { data } = await worker.recognize(await readFile(path.join(dir, file)));
    frames.push({ text: data.text.slice(0, 20_000), confidence: data.confidence });
  }
  await writeFile(output, JSON.stringify({ frames }));
} finally { await worker.terminate(); }
