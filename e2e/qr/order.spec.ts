import { expect, test } from "@playwright/test";

test("scan a table, add a coffee with modifiers, order, follow the status", async ({ page, request }) => {
  await page.goto("/t/demo-table-5");
  await expect(page.locator("#brandName")).toContainText("Стіл 5");
  await expect(page.getByRole("link", { name: /Донати/ })).toBeVisible();

  await page.getByRole("button", { name: /^Капучино, 65/ }).click();
  const sheet = page.getByRole("dialog", { name: "Капучино" });
  await expect(sheet).toBeVisible();
  await sheet.getByText("400 мл").click();
  await sheet.getByText("Вівсяне").click();
  await expect(sheet.getByRole("button", { name: "Додати · 105 ₴" })).toBeEnabled();
  await sheet.getByRole("button", { name: /Додати/ }).click();

  const cartBar = page.locator("#cartbar");
  await expect(cartBar).toContainText("1");
  await expect(cartBar).toContainText("105 ₴");
  await cartBar.click();

  const cart = page.getByRole("dialog", { name: "Ваше замовлення" });
  await expect(cart.getByText("400 мл · Вівсяне")).toBeVisible();
  await cart.getByRole("button", { name: /Оформити · 105/ }).click();
  await cart.locator("#phone").fill("991234567");
  await cart.getByRole("button", { name: "Надіслати замовлення" }).click();

  await expect(page).toHaveURL(/\/order\/[\w-]+$/);
  await expect(page.locator(".status-title")).toHaveText("Надіслано");
  const code = (await page.locator(".status-code b").textContent())!.trim();

  const sent = await (await request.get("/__mock/orders")).json();
  const mine = sent.findIndex((o: { comment: string }) => o.comment.includes(code));
  expect(mine).toBeGreaterThanOrEqual(0);
  expect(sent[mine]).toMatchObject({
    spot_id: 1,
    service_mode: 1,
    phone: "+380991234567",
    comment: `📱 QR-МЕНЮ · 🪑 Стіл 5 · На місці · ${code}`,
    products: [{ product_id: 101, count: 1, modification: '[{"m":41,"a":1},{"m":17,"a":1}]' }],
  });

  await request.get(`/__mock/accept?poster=${mine + 1}`);
  await expect(page.locator(".status-title")).toHaveText("Прийнято", { timeout: 15_000 });
  await request.get(`/__mock/close?poster=${mine + 1}`);
  await expect(page.locator(".status-title")).toHaveText("Готово", { timeout: 15_000 });

  await page.getByRole("button", { name: "Замовити ще" }).click();
  await expect(page.getByRole("button", { name: /Повторити минуле замовлення/ })).toBeVisible();
});

test("an item that needs no choices is added straight from the card", async ({ page }) => {
  await page.goto("/menu");
  await page.getByRole("button", { name: "Додати: Шоко бум" }).click();
  await expect(page.locator("#cartbar")).toContainText("80 ₴");
  await expect(page.getByRole("status")).toContainText("Шоко бум");
});

test("tabs glide to their section and follow the scroll", async ({ page }) => {
  await page.goto("/menu");
  const current = page.locator(".tab[aria-current]");
  await expect(current).toContainText("Кава");

  await page.locator(".tab", { hasText: "Сінамони" }).click();
  await expect(current).toContainText("Сінамони");
  const stick = await page.evaluate(() => document.getElementById("top")!.offsetHeight + document.getElementById("tabs")!.offsetHeight);
  await expect.poll(() => page.locator("#s-cinnamons").evaluate((el) => Math.round(el.getBoundingClientRect().top)), { timeout: 3000 }).toBe(stick + 12);
  await expect(current).toContainText("Сінамони");

  // The last section is too short to reach the tabs: at the bottom of the page it is still the current one.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(current).toContainText("Не кава");
  await page.evaluate(() => scrollTo(0, 0));
  await expect(current).toContainText("Кава");
});

test("admin: owner places a new Poster product into a section", async ({ page }) => {
  await page.goto("/admin");
  await page.locator("#loginInput").fill("owner");
  await page.locator("#passInput").fill("donuts-admin-demo");
  await page.getByRole("button", { name: "Увійти" }).click();
  await expect(page.getByRole("heading", { name: "Нові з Poster" })).toBeVisible();
  await page.locator(".to-sec").first().selectOption("donuts");
  await expect(page.locator('[data-sec="donuts"] .count')).toHaveText("8");
  const menu = await (await page.request.get("/api/menu", { headers: { "Cache-Control": "no-cache" } })).json();
  expect(menu.sections.find((s: { id: string }) => s.id === "donuts").items.map((i: { id: number }) => i.id)).toContain(501);
});
