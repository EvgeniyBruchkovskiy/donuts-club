import { at } from "./i18n";
import { esc } from "./ui";

export interface Cropped {
  /** data:image/webp;base64,… ready to upload. */
  data: string;
  /** Tiny WebP for the blurred placeholder. */
  blur: string;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });
}

function encode(canvas: HTMLCanvasElement, quality: number): string {
  const out = canvas.toDataURL("image/webp", quality);
  if (!out.startsWith("data:image/webp")) throw new Error("webp unsupported");
  return out;
}

/**
 * Pan-and-zoom crop to a fixed frame, then WebP compression in the browser — the server only stores bytes.
 * Resolves null when cancelled.
 */
export async function cropPhoto(file: File, aspect = 4 / 3, outW = 1200): Promise<Cropped | null> {
  const img = await loadImage(file);
  const outH = Math.round(outW / aspect);

  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "crop";
    dlg.innerHTML = `<form method="dialog" class="crop-in">
      <p class="crop-hint">${esc(at("crop_hint"))}</p>
      <div class="crop-frame" style="aspect-ratio:${aspect}"><canvas></canvas></div>
      <label class="crop-zoom"><span>${esc(at("zoom"))}</span><input type="range" min="1" max="4" step="0.01" value="1"></label>
      <div class="crop-actions"><button value="cancel" class="btn">${esc(at("cancel"))}</button><button value="ok" class="btn btn-primary">${esc(at("use_photo"))}</button></div>
    </form>`;
    document.body.appendChild(dlg);
    const frame = dlg.querySelector<HTMLElement>(".crop-frame")!;
    const canvas = dlg.querySelector("canvas")!;
    const zoomEl = dlg.querySelector<HTMLInputElement>('input[type="range"]')!;
    const ctx = canvas.getContext("2d")!;
    let zoom = 1;
    let cx = img.naturalWidth / 2;
    let cy = img.naturalHeight / 2;

    /** Source rect for the current zoom/center, clamped inside the image. */
    const rect = () => {
      const base = Math.min(img.naturalWidth / aspect, img.naturalHeight);
      const h = base / zoom;
      const w = h * aspect;
      cx = Math.min(Math.max(cx, w / 2), img.naturalWidth - w / 2);
      cy = Math.min(Math.max(cy, h / 2), img.naturalHeight - h / 2);
      return { x: cx - w / 2, y: cy - h / 2, w, h };
    };
    const draw = () => {
      const r = rect();
      canvas.width = frame.clientWidth * devicePixelRatio;
      canvas.height = frame.clientHeight * devicePixelRatio;
      ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
    };

    let drag: { x: number; y: number } | null = null;
    canvas.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const r = rect();
      const scale = r.w / frame.clientWidth;
      cx -= (e.clientX - drag.x) * scale;
      cy -= (e.clientY - drag.y) * scale;
      drag = { x: e.clientX, y: e.clientY };
      draw();
    });
    canvas.addEventListener("pointerup", () => (drag = null));
    zoomEl.addEventListener("input", () => {
      zoom = Number(zoomEl.value);
      draw();
    });

    dlg.addEventListener("close", () => {
      const ok = dlg.returnValue === "ok";
      dlg.remove();
      URL.revokeObjectURL(img.src);
      if (!ok) return resolve(null);
      const r = rect();
      const out = document.createElement("canvas");
      out.width = outW;
      out.height = outH;
      const o = out.getContext("2d")!;
      o.imageSmoothingQuality = "high";
      o.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
      const tiny = document.createElement("canvas");
      tiny.width = 16;
      tiny.height = Math.round(16 / aspect);
      tiny.getContext("2d")!.drawImage(out, 0, 0, tiny.width, tiny.height);
      try {
        resolve({ data: encode(out, 0.82), blur: encode(tiny, 0.5) });
      } catch {
        resolve(null);
      }
    });
    dlg.showModal();
    requestAnimationFrame(draw);
  });
}
