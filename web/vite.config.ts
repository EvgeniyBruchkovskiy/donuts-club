import { defineConfig, loadEnv, type Plugin } from "vite";
import { resolve } from "node:path";

const PAGES = ["account", "feedback", "kids", "staff", "game", "privacy", "menu", "admin", "pult", "mk", "qr-promo"];

/** Dev/preview: serve /account, /menu, /t/{token}, /order/{id}… like Firebase Hosting's cleanUrls and rewrites do. */
const cleanUrls = (): Plugin => {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    const m = /^\/([a-z-]+)(\?.*)?$/.exec(req.url ?? "");
    if (m && PAGES.includes(m[1])) req.url = `/${m[1]}.html${m[2] ?? ""}`;
    else if (/^\/(t|order)\/[\w-]+\/?(\?.*)?$/.test(req.url ?? "")) req.url = "/menu.html";
    next();
  };
  return {
    name: "clean-urls",
    configureServer: (s) => void s.middlewares.use(rewrite),
    configurePreviewServer: (s) => void s.middlewares.use(rewrite),
  };
};

/** Where /api/reviews goes in dev (prod has a Hosting rewrite to the publicReviews function). */
function reviewsApi(env: Record<string, string>): string {
  if (env.VITE_REVIEWS_API) return env.VITE_REVIEWS_API;
  if (env.VITE_USE_EMULATORS === "1") return "http://127.0.0.1:5001/named-vine-322614/europe-central2/publicReviews";
  return "https://europe-central2-named-vine-322614.cloudfunctions.net/publicReviews";
}

/**
 * QR_MOCK=1: the real qrApi handlers over memory storage and a fake Poster (e2e/qr/mockApi.ts),
 * so /menu and /admin work locally without Firebase. QR_MOCK_AUTO=1 also plays the barista.
 */
const qrMock = (): Plugin => ({
  name: "qr-mock-api",
  async configureServer(server) {
    const mod = await server.ssrLoadModule("/../e2e/qr/mockApi.ts");
    const api = await mod.createMockApi({ auto: process.env.QR_MOCK_AUTO === "1" });
    server.middlewares.use(api.middleware);
  },
});

export default defineConfig(({ mode }) => ({
  plugins: [cleanUrls(), ...(process.env.QR_MOCK === "1" ? [qrMock()] : [])],
  server: {
    proxy: {
      "/api/reviews": { target: reviewsApi(loadEnv(mode, import.meta.dirname, "VITE_")), changeOrigin: true, rewrite: () => "" },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        ...Object.fromEntries(PAGES.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])),
      },
    },
  },
}));
