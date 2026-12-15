import { serverText } from "../account/errors";

const PASS_THROUGH = new Set(["functions/invalid-argument", "functions/failed-precondition", "functions/unavailable", "functions/resource-exhausted"]);

export function remoteMessage(err: unknown): string {
  const e = err as { code?: string; message?: string };
  if (e?.code && PASS_THROUGH.has(e.code) && e.message && /[а-яіїєґ]/i.test(e.message)) return serverText(e.message);
  if (e?.code === "functions/resource-exhausted") return "Забагато натискань. Зачекайте хвилинку.";
  if (e?.code === "functions/unavailable" || e?.code === "functions/deadline-exceeded") return "Немає зв’язку. Перевірте інтернет і спробуйте ще раз.";
  return "Щось пішло не так. Спробуйте ще раз.";
}
