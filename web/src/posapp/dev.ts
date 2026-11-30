/**
 * Local preview of the terminal app (`/posapp-dev.html` on the Vite dev server): a stand-in for
 * Poster's container that answers from memory, so the UI can be checked without a terminal.
 */
import type { StopListSection } from "./api";

const sections: StopListSection[] = [
  { id: "donuts", title: "DONUTS", icon: "🍩", items: ["Шоко бум", "Полуничний", "Карамель", "Зимове Тірамісу", "Мандаринка"].map((name, i) => ({ id: 200 + i, name, soldOut: i === 2 })) },
  { id: "coffee", title: "Кава", icon: "☕", items: ["Американо", "Капучино 350 мл", "Лате M", "Флет вайт", "Раф лавандовий"].map((name, i) => ({ id: 100 + i, name, soldOut: false })) },
  { id: "cin", title: "Сінамони", items: ["Класичний сінамон", "Вишня-Шоколад сінамон"].map((name, i) => ({ id: 300 + i, name, soldOut: false })) },
];
const params = new URLSearchParams(location.search);
const fail = params.get("fail");
let iconHandler: ((d: { place: string }) => void) | null = null;

(window as unknown as { Poster: PosterApi }).Poster = {
  on: (event: string, handler: (d: never) => void) => {
    if (event === "applicationIconClicked") iconHandler = handler as (d: { place: string }) => void;
  },
  interface: {
    showApplicationIconAt: (places) => {
      const bar = document.getElementById("dev-icons")!;
      for (const [place, title] of Object.entries(places)) {
        const b = document.createElement("button");
        b.textContent = `${place}: ${title}`;
        b.onclick = () => iconHandler?.({ place });
        bar.appendChild(b);
      }
    },
    popup: (o) => {
      const box = document.getElementById("app-container")!;
      box.style.width = `${o.width}px`;
      box.style.height = `${o.height}px`;
      document.getElementById("dev-title")!.textContent = o.title;
    },
    closePopup: () => {},
  },
  makeRequest: (url, options, cb) => {
    setTimeout(() => {
      if (fail) return cb({ result: false, code: Number(fail) });
      const m = /\/(\d+)\/(on|off)$/.exec(url);
      if (options.method === "post" && m) {
        for (const s of sections) for (const i of s.items) if (i.id === Number(m[1])) i.soldOut = m[2] === "on";
        const item = sections.flatMap((s) => s.items).find((i) => i.id === Number(m[1]));
        return cb(item ? { result: { ...item }, code: 200 } : { result: { error: "not_found" }, code: 404 });
      }
      cb({ result: { sections: structuredClone(sections) }, code: 200 });
    }, 300);
  },
};

await import("./app");
