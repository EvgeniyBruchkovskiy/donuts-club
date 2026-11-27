import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, rm, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { orientationOf, type Orientation } from "./library.js";

const run = promisify(execFile);
const FF = { maxBuffer: 64 * 1024 * 1024 };

export interface Probe {
  duration: number;
  width: number;
  height: number;
  orientation: Orientation;
  hasAudio: boolean;
  videoCodec: string;
  fps: number;
  size: number;
}

interface FfStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
}

export function parseProbe(json: string, size: number): Probe {
  const d = JSON.parse(json) as { streams?: FfStream[]; format?: { duration?: string } };
  const v = d.streams?.find((s) => s.codec_type === "video");
  if (!v?.width || !v.height) throw new Error("у файлі немає відео");
  const rotation = Math.abs(Number(v.side_data_list?.find((x) => x.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0)) % 180;
  const [w, h] = rotation === 90 ? [v.height, v.width] : [v.width, v.height];
  const [n, den] = String(v.avg_frame_rate ?? "0/1").split("/").map(Number);
  return {
    duration: Math.round(Number(d.format?.duration ?? 0) * 10) / 10,
    width: w,
    height: h,
    orientation: orientationOf(w, h),
    hasAudio: Boolean(d.streams?.some((s) => s.codec_type === "audio")),
    videoCodec: v.codec_name ?? "",
    fps: den ? Math.round((n / den) * 100) / 100 : 0,
    size,
  };
}

export async function probe(file: string): Promise<Probe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], FF);
  return parseProbe(stdout, (await stat(file)).size);
}

export function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (c) => h.update(c))
      .on("error", reject)
      .on("end", () => resolve(h.digest("hex")));
  });
}

export async function contactSheet(file: string, out: string, duration: number): Promise<void> {
  const fps = Math.max(0.02, 9 / Math.max(duration, 1));
  await run("ffmpeg", ["-y", "-v", "error", "-i", file, "-vf", `fps=${fps.toFixed(4)},scale=360:-2,tile=3x3:padding=6:color=white`, "-frames:v", "1", "-q:v", "4", out], FF);
}

export async function thumbBase64(file: string, atSec: number, out: string): Promise<string> {
  for (const q of [5, 9, 14]) {
    await run("ffmpeg", ["-y", "-v", "error", "-ss", String(atSec), "-i", file, "-frames:v", "1", "-vf", "scale=300:-2", "-q:v", String(q), out], FF);
    const b64 = (await readFile(out)).toString("base64");
    if (b64.length < 110_000) {
      await rm(out, { force: true });
      return b64;
    }
  }
  await rm(out, { force: true });
  throw new Error("мініатюра завелика");
}

export const LIMITS = {
  reel: { maxSec: 90, maxBytes: 300 * 1024 * 1024 },
  story: { maxSec: 59, maxBytes: 100 * 1024 * 1024 },
};

export function encodeArgs(input: string, output: string, kind: "reel" | "story", overlayPng?: string): string[] {
  const base = "scale=w='min(1080,iw)':h=-2:flags=lanczos,fps=30,format=yuv420p";
  const video = overlayPng ? ["-filter_complex", `[0:v]${base}[v];[v][1:v]overlay=(W-w)/2:H*0.68[o]`, "-map", "[o]", "-map", "0:a?"] : ["-vf", base];
  return [
    "-y", "-v", "error", "-i", input,
    ...(overlayPng ? ["-i", overlayPng] : []),
    "-t", String(LIMITS[kind].maxSec),
    ...video,
    "-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-crf", "21", "-maxrate", "8M", "-bufsize", "16M",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
    "-movflags", "+faststart",
    output,
  ];
}

export async function renderCaption(text: string, width: number, out: string, script: string): Promise<void> {
  await run("swift", [script, text, String(width), out], FF);
}

export async function encodeForMeta(input: string, output: string, kind: "reel" | "story", overlay?: string, captionScript?: string): Promise<Probe> {
  let png: string | undefined;
  if (overlay && captionScript) {
    png = `${output}.caption.png`;
    await renderCaption(overlay, Math.min(1080, (await probe(input)).width), png, captionScript);
  }
  try {
    await run("ffmpeg", encodeArgs(input, output, kind, png), FF);
  } finally {
    if (png) await rm(png, { force: true });
  }
  const p = await probe(output);
  if (p.size > LIMITS[kind].maxBytes) throw new Error(`файл після перекодування завеликий (${Math.round(p.size / 1048576)} МБ)`);
  if (p.duration < 3) throw new Error("відео коротше за 3 секунди");
  return p;
}
