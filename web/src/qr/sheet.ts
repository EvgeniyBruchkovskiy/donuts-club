import { reducedMotion } from "./format";

/**
 * A bottom sheet: modal dialog with focus trap, Esc / backdrop / swipe-down to close.
 * One at a time — opening another replaces the current one.
 */
export interface SheetHandle {
  el: HTMLElement;
  body: HTMLElement;
  close: () => void;
}

let current: { handle: SheetHandle; onClose?: () => void; restore: HTMLElement | null } | null = null;

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function isSheetOpen(): boolean {
  return current !== null;
}

export function closeSheet(): void {
  current?.handle.close();
}

export function openSheet(opts: { label: string; className?: string; render: (body: HTMLElement) => void; onClose?: () => void }): SheetHandle {
  const restore = (current?.restore ?? document.activeElement) as HTMLElement | null;
  if (current) closeNow(current, false);

  const root = document.createElement("div");
  root.className = "sheet-root";
  root.innerHTML = `<div class="sheet-backdrop" data-close></div>
    <section class="sheet ${opts.className ?? ""}" role="dialog" aria-modal="true" aria-label="">
      <div class="sheet-grip" aria-hidden="true"><span></span></div>
      <div class="sheet-body"></div>
    </section>`;
  const panel = root.querySelector<HTMLElement>(".sheet")!;
  panel.setAttribute("aria-label", opts.label);
  const body = root.querySelector<HTMLElement>(".sheet-body")!;
  document.body.appendChild(root);
  document.body.classList.add("sheet-lock");
  (document.getElementById("app") as HTMLElement | null)?.setAttribute("inert", "");

  const handle: SheetHandle = { el: panel, body, close: () => current?.handle === handle && closeNow(current, true) };
  current = { handle, onClose: opts.onClose, restore };
  opts.render(body);

  void root.offsetHeight;
  root.classList.add("is-open");
  const first = body.querySelector<HTMLElement>("[data-autofocus]") ?? panel.querySelector<HTMLElement>(FOCUSABLE);
  (first ?? panel).focus({ preventScroll: true });

  root.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-close]")) handle.close();
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      handle.close();
    } else if (e.key === "Tab") trapTab(e, panel);
  });
  swipeToClose(panel, body, handle.close);
  return handle;
}

function trapTab(e: KeyboardEvent, panel: HTMLElement): void {
  const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function closeNow(c: NonNullable<typeof current>, animate: boolean): void {
  const root = c.handle.el.parentElement!;
  current = null;
  document.body.classList.remove("sheet-lock");
  document.getElementById("app")?.removeAttribute("inert");
  const done = () => root.remove();
  if (animate && !reducedMotion()) {
    root.classList.remove("is-open");
    root.classList.add("is-closing");
    setTimeout(done, 260);
  } else done();
  c.onClose?.();
  if (animate) c.restore?.focus?.({ preventScroll: true });
}

/** Drag the grip, or the sheet while its content is scrolled to the top. */
function swipeToClose(panel: HTMLElement, body: HTMLElement, close: () => void): void {
  let startY = 0;
  let startT = 0;
  let dy = 0;
  let dragging = false;

  panel.addEventListener("pointerdown", (e) => {
    const onGrip = (e.target as HTMLElement).closest(".sheet-grip");
    const interactive = (e.target as HTMLElement).closest("input, textarea, select, button, label, a");
    if (!onGrip && (body.scrollTop > 0 || interactive)) return;
    dragging = true;
    startY = e.clientY;
    startT = performance.now();
    dy = 0;
  });
  panel.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.clientY - startY);
    if (dy > 4) {
      panel.style.transition = "none";
      panel.style.transform = `translateY(${dy}px)`;
    }
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    const fast = dy / Math.max(1, performance.now() - startT) > 0.6;
    panel.style.transition = "";
    panel.style.transform = "";
    if (dy > 120 || (fast && dy > 40)) close();
  };
  panel.addEventListener("pointerup", end);
  panel.addEventListener("pointercancel", end);
}
