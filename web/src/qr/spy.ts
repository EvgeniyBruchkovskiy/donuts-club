/**
 * Which section the guest is reading. A section is current once its top passes a line just under the
 * sticky header and tabs. Near the end of the page the line slides down to the bottom of the screen,
 * so the last short sections — which can never reach the top — still get their turn.
 */
export interface SpyInput {
  /** Section tops relative to the viewport, in page order. */
  tops: number[];
  /** Bottom of the sticky header and tabs. */
  stick: number;
  viewport: number;
  /** How far the page can still scroll down. */
  remain: number;
}

export function activeIndex({ tops, stick, viewport, remain }: SpyInput): number {
  if (!tops.length) return -1;
  const base = stick + 24;
  const zone = Math.max(1, Math.min(viewport * 0.6, tailNeed(tops, base, remain)));
  const t = remain >= zone ? 0 : 1 - remain / zone;
  const line = base + (viewport - 48 - base) * t;
  let idx = 0;
  tops.forEach((top, i) => {
    if (top <= line) idx = i;
  });
  return idx;
}

/** How much scroll it would take the last section to reach the line; zero when it gets there anyway. */
function tailNeed(tops: number[], base: number, remain: number): number {
  const last = tops[tops.length - 1];
  const short = last - remain - base;
  return short > 0 ? Math.max(short, 120) : 1;
}

/** Horizontal scroll that centres a tab in its bar, clamped to the bar's ends. */
export function centredLeft(tabLeft: number, tabWidth: number, barWidth: number, scrollWidth: number): number {
  const left = tabLeft - (barWidth - tabWidth) / 2;
  return Math.max(0, Math.min(left, scrollWidth - barWidth));
}
