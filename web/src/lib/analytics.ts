import { gaMeasurementId } from "../config";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

/** Only the real site counts: no localhost, previews or the *.web.app mirror. */
const PROD_HOSTS = ["donutsclub.kr.ua", "www.donutsclub.kr.ua"];

/** Outbound links worth knowing about, by what the guest was after. */
const TARGETS: [RegExp, string][] = [
  [/glovoapp\.com/, "glovo"],
  [/ig\.me/, "instagram_dm"],
  [/instagram\.com/, "instagram"],
  [/maps\.google\./, "map"],
  [/^tel:/, "phone"],
  [/t\.me\//, "telegram"],
  [/^viber:/, "viber"],
];

let enabled = false;
/** Dev server: print events to the console instead of sending them anywhere. */
const dryRun = import.meta.env.DEV;

// gtag.js only understands the `arguments` object in the queue, not a plain array.
const gtag = function () {
  // eslint-disable-next-line prefer-rest-params
  (window.dataLayer ??= []).push(arguments);
} as (...args: unknown[]) => void;

/** Sends a GA4 event; a no-op until initAnalytics() has switched tracking on. */
export function track(event: string, params: Record<string, string | number> = {}): void {
  if (dryRun) console.debug("[analytics]", event, params);
  else if (enabled) gtag("event", event, params);
}

/** Which block of the page an element sits in: a section id, or nav / hero / footer. */
function sectionOf(el: Element): string {
  const box = el.closest("section, header, footer");
  if (!box) return "page";
  return box.id || box.classList[0] || box.tagName.toLowerCase();
}

/** Every click on a link or button: what it said, where it led, which block it was in. */
function trackClicks(): void {
  document.addEventListener(
    "click",
    (e) => {
      const el = (e.target as Element | null)?.closest?.("a[href], button");
      if (!el) return;
      const href = el.getAttribute("href") ?? "";
      const label = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
      track("ui_click", { label, link: href.slice(0, 100), section: sectionOf(el) });
      const hit = TARGETS.find(([re]) => re.test(href));
      if (hit) track("contact_click", { target: hit[1], section: sectionOf(el) });
    },
    { capture: true },
  );
}

/** Which sections the guest actually scrolled to (once each per visit). */
function trackSections(): void {
  const sections = document.querySelectorAll<HTMLElement>("section[id]");
  if (!sections.length || !("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        io.unobserve(en.target);
        track("section_view", { section: en.target.id });
      }
    },
    { rootMargin: "-40% 0px -40% 0px" },
  );
  sections.forEach((s) => io.observe(s));
}

/**
 * Google Analytics 4. GA itself reports city, device, traffic source and time on site;
 * on top of that we send every click and every section the guest reached.
 * Loads nothing unless a measurement id is configured and we are on the live domain.
 */
export function initAnalytics(): void {
  if (enabled) return;
  const live = !!gaMeasurementId && PROD_HOSTS.includes(location.hostname);
  if (!live && !dryRun) return;
  enabled = true;
  if (live) {
    gtag("js", new Date());
    gtag("config", gaMeasurementId);
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaMeasurementId)}`;
    document.head.appendChild(s);
  }
  trackClicks();
  trackSections();
}
