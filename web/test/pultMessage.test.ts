import { describe, expect, it } from "vitest";
import { remoteMessage } from "../src/pult/message";

describe("remoteMessage", () => {
  it("passes our Ukrainian server messages through", () => {
    expect(remoteMessage({ code: "functions/failed-precondition", message: "Пульт працює, коли на проекторі увімкнене ТБ." })).toBe("Пульт працює, коли на проекторі увімкнене ТБ.");
    expect(remoteMessage({ code: "functions/unavailable", message: "Проектор зараз не на зв’язку." })).toBe("Проектор зараз не на зв’язку.");
  });

  it("drops the HTTP status the SDK appends", () => {
    expect(remoteMessage({ code: "functions/failed-precondition", message: "Пульт працює, коли на проекторі увімкнене ТБ. Попросіть баристу. [400]" })).toBe("Пульт працює, коли на проекторі увімкнене ТБ. Попросіть баристу.");
  });

  it("replaces English transport errors", () => {
    expect(remoteMessage({ code: "functions/unavailable", message: "unavailable" })).toBe("Немає зв’язку. Перевірте інтернет і спробуйте ще раз.");
    expect(remoteMessage({ code: "functions/resource-exhausted", message: "Resource exhausted" })).toBe("Забагато натискань. Зачекайте хвилинку.");
    expect(remoteMessage(new Error("boom"))).toBe("Щось пішло не так. Спробуйте ще раз.");
  });
});
