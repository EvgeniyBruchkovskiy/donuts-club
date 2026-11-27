import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type VideoStatus = "new" | "planned" | "used" | "rejected";
export type Orientation = "9:16" | "4:5" | "1:1" | "16:9" | "other";

export interface Video {
  id: string;
  chatId?: string;
  messageId?: number;
  date: string;
  caption: string;
  file: string;
  sha256: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  orientation: Orientation;
  hasAudio: boolean;
  sheet: string;
  status: VideoStatus;
  plannedAt?: string;
  postId?: string;
}

interface State {
  offset: number;
  videos: Video[];
}

export class Library {
  private state: State;

  constructor(private readonly file: string) {
    this.state = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as State) : { offset: 0, videos: [] };
  }

  get offset(): number {
    return this.state.offset;
  }

  set offset(v: number) {
    this.state.offset = v;
  }

  all(): Video[] {
    return [...this.state.videos];
  }

  get(id: string): Video | undefined {
    return this.state.videos.find((v) => v.id === id);
  }

  has(id: string, sha256?: string): boolean {
    return this.state.videos.some((v) => v.id === id || (sha256 !== undefined && v.sha256 === sha256));
  }

  add(v: Video): void {
    if (this.has(v.id, v.sha256)) return;
    this.state.videos.push(v);
  }

  update(id: string, patch: Partial<Video>): void {
    this.state.videos = this.state.videos.map((v) => (v.id === id ? { ...v, ...patch } : v));
  }

  save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    renameSync(tmp, this.file);
  }
}

export function orientationOf(width: number, height: number): Orientation {
  if (!width || !height) return "other";
  const r = width / height;
  const near = (x: number) => Math.abs(r - x) / x < 0.04;
  if (near(9 / 16)) return "9:16";
  if (near(4 / 5)) return "4:5";
  if (near(1)) return "1:1";
  if (near(16 / 9)) return "16:9";
  return "other";
}
