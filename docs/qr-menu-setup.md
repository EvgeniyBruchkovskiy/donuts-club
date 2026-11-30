# QR-меню із замовленням у Poster

```
гість: QR на столі → /t/{token}  ·  QR на касі/вітрині → /menu
        │  меню з кешу (ніколи не Poster напряму)        ▲
        ▼                                               │ CDN 30 с
   qrApi (Cloud Function)  ── /api/menu ── menuMeta/public (зібране меню)
        │  POST /api/orders: ціни рахує сервер, ключ від подвійного надсилання, App Check
        ▼
   Poster incomingOrders.createIncomingOrder  →  каса: «🪑 Стіл 5 · На місці · #K7Q2»
        │
   статус: вебхуки Poster (incoming_order, transaction) або опитування → /order/{id}
```

- **Сторінки:** `/menu` (і `/t/{token}`, `/order/{id}`) — гостьове меню; `/admin` — адмінка.
- **Сервер:** `functions/src` — `poster/` (клієнт, мапінг, вебхук), `menu/` (кеш, синк, збирання меню, час), `orders/` (ціни, надсилання, статуси), `admin/` (входи, сесії, редагування), `payments/` (monobank), `api/` (маршрути, сховище).
- **Функції:** `qrApi` (HTTP, за Hosting rewrites), `posterEvent` (обробка журналу вебхуків `posterEvents`), `qrTick` (щохвилини: повтори й статуси замовлень; кожні 5 хв з 7:00 до 22:00 — синк меню).

## Що зберігається у Firestore

| Колекція | Що | Хто пише |
|---|---|---|
| `posterProducts`, `posterCategories` | копія меню Poster (ціни в копійках по закладах, модифікатори) | лише синк |
| `menuMeta/sync`, `menuMeta/syncLock` | хеші товарів, заклади, час і помилка синку | синк |
| `menuItems/{productId}` | наші налаштування товару; нові товари з Poster — чернетки без розділу | синк (чернетки), адмінка |
| `menuSections` | розділи меню (UA/EN/RU, іконка, порядок, розклад) | адмінка |
| `config/menu` | назва, лого, колір, години, «приймати замовлення», `spot_id`, тексти | адмінка |
| `menuMeta/public` | зібране гостьове меню (JSON) і коли воно застаріло | сервер |
| `tables` | столи і токени QR | адмінка |
| `orders`, `orderKeys` | замовлення і ключі ідемпотентності | сервер |
| `adminUsers`, `adminSessions` | входи (scrypt) і сесії | скрипт, сервер |
| `posterEvents` | журнал вебхуків Poster (дедуплікація) | qrApi |

Клієнти напряму у Firestore не ходять (`firestore.rules` усе закривають). Варто ввімкнути TTL-політики: `posterEvents.expiresAt`, `adminSessions.expiresAt`.

## Змінні оточення

Секрети — лише в Secret Manager (`firebase functions:secrets:set ІМʼЯ`):

| Секрет | Навіщо |
|---|---|
| `POSTER_TOKEN` | токен акаунта Poster (вже є) |
| `POSTER_APP_SECRET` | секрет застосунку Poster для вебхуків; доки застосунку немає — будь-яка заглушка, тоді всі вебхуки відхиляються |
| `MONOBANK_TOKEN` | лише коли вмикаємо онлайн-оплату |

Перемикачі — у `functions/.env` (описані в `.env.example`): `POSTER_SYNC_MODE` (`polling` / `webhook`), `PAYMENTS_ENABLED` (`false`), `PUBLIC_ORIGIN`, `MENU_PHOTO_BUCKET` (за замовчуванням бакет `SOCIAL_BUCKET`, фото лежать у `menu-photos/`).

## Як отримати токен Poster

Poster → **Доступ → Інтеграції → API** (або «Застосунки»): токен акаунта виду `123456:abcdef…`. Він уже лежить у `POSTER_TOKEN`. У Poster має бути ввімкнено приймання онлайн-замовлень — інакше `createIncomingOrder` поверне помилку.

## Вебхуки Poster

1. Зайти в акаунт розробника Poster (dev.joinposter.com) → створити застосунок.
2. У налаштуваннях застосунку → **Вебхуки**: URL `https://donutsclub.kr.ua/api/poster/webhook`, сутності `incoming_order`, `transaction`, `product`, `dish`, `category`.
3. Підключити застосунок до нашого акаунта Poster.
4. Секрет застосунку → `firebase functions:secrets:set POSTER_APP_SECRET`, задеплоїти `qrApi`.
5. Перевірити: змінити товар у Poster → у `posterEvents` з'являється запис зі `status: done`.
6. Перемкнути `POSTER_SYNC_MODE=webhook` у `functions/.env` і задеплоїти `qrApi,qrTick`. Опитування статусів зникне, синк меню лишиться раз на 6 годин як страховка.

Підпис: `verify = md5(account;object;object_id;action;[data;]time;secret)` — як у прикладі коду Poster (у тексті документації `time` пропущено, перевірити на першому справжньому вебхуку).

## Стоп-лист на касі Poster

Застосунок «Стоп-лист QR-меню» працює всередині каси Poster (POS-платформа). Бариста відкриває його з меню каси (☰ угорі праворуч) або на екрані замовлення («⋯» унизу ліворуч). Там видно розділи й товари QR-меню з перемикачами «Є / Немає». Позначка діє одразу, але лише в QR-меню: гість бачить «Немає в наявності» і не може замовити. На касі товар продається як завжди.

- Код: `web/src/posapp/` (один JS-файл, збирається `npm --prefix web run build:posapp` у `web/posapp-dist/bundle.js`). Локальний перегляд з імітацією каси: `npm run dev -w web` → `/posapp-dev.html` (`?fail=0` — без інтернету).
- Сервер: `GET /api/pos/stoplist`, `POST /api/pos/stoplist/{id}/on|off` (`functions/src/pos/stopList.ts`). Застосунок ходить через `Poster.makeRequest`: Poster підписує запит секретом застосунку (`X-Poster-Signature = md5(url + body + X-Poster-Time + secret)`), сервер перевіряє підпис тим самим `POSTER_APP_SECRET`, що й для вебхуків. Без правильного секрету — 403.

Підключення (один раз):

1. dev.joinposter.com → застосунок (той самий, що для вебхуків) → увімкнути **POS-платформу**. Взяти `application_id` і секрет.
2. Секрет → `firebase functions:secrets:set POSTER_APP_SECRET` → задеплоїти `qrApi` (і `posterEvent`, якщо вебхуки вже йдуть).
3. Завантажити застосунок у Poster (Cloud Shell, з кореня репозиторію):
   ```bash
   npm --prefix web run build:posapp
   POSTER_APP_ID=<id> POSTER_APP_SECRET="$(gcloud secrets versions access latest --secret POSTER_APP_SECRET)" node scripts/poster-pos-upload.mjs
   ```
4. Підключити застосунок до акаунта Poster і перезапустити касу — з'явиться пункт «Стоп-лист QR-меню».
5. За бажанням: `POSTER_ACCOUNT=<піддомен акаунта>` у `functions/.env` — тоді сервер прийматиме запити лише з нашого акаунта.

## Адміни

```bash
npm ci && npm --prefix functions run build
node scripts/admin-user.mjs evgeniy owner
node scripts/admin-user.mjs barista barista
```

Пароль вводиться приховано, у базі лише scrypt-хеш. Бариста бачить меню (лише перемикач «немає в наявності») і стрічку замовлень.

## Локально

```bash
npm run dev:menu -w web       # http://localhost:5173/menu, /t/demo-table-5, /admin (owner / donuts-admin-demo)
npm test -w functions         # юніт-тести: мапінг, ціни, createIncomingOrder, підпис вебхука, адмінка
npm run e2e:menu              # Playwright: стіл → кава з модифікаторами → замовлення → статус
```

`dev:menu` піднімає справжні обробники `qrApi` над пам'яттю і фейковим Poster (`e2e/qr/mockApi.ts`), який сам «приймає» замовлення через 5 с і «закриває чек» через 15 с.

## Деплой (Cloud Shell)

```bash
firebase functions:secrets:set POSTER_APP_SECRET    # заглушка, доки немає застосунку
firebase deploy --only functions:qrApi,functions:posterEvent,functions:qrTick --project named-vine-322614
npm --prefix web run build
firebase deploy --only hosting:donuts-club-krop --project named-vine-322614
```

Перший запуск: увійти в `/admin` → «Синхронізувати з Poster» → створити розділи → розкласти товари → «Налаштування» → увімкнути «Приймати замовлення».

**Перше справжнє замовлення в бойовий Poster — лише після погодження власника** (спершу тестовий заклад/акаунт).

## Онлайн-оплата (вимкнено)

`payments/monobank.ts`: інвойс (`/api/merchant/invoice/create`, Apple Pay / Google Pay на сторінці monobank), вебхук на `/api/payments/webhook` з перевіркою підпису ECDSA (`X-Sign`) за ключем `/api/merchant/pubkey`. Оплачене замовлення йде в Poster з `payment: { type: 1, sum, currency: "UAH" }`. Увімкнення: `MONOBANK_TOKEN` у Secret Manager + `PAYMENTS_ENABLED=true` + деплой — тільки після згоди власника.
