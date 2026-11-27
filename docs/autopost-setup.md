# Автопостинг із Telegram-каналу зі схваленням власника

```
Іра → Telegram-канал ──бот-приймальник──▶ Mac: telegram-bot-api (локально, файли до 2 ГБ)
                                              │
                                   content-planner ingest  → бібліотека відео + превʼю-листи (ffmpeg)
                                              │
              щодня 09:00 (launchd) content-planner plan
                 ├─ socialAction: recent (історія), sales (зведення Poster)
                 ├─ команда планування → JSON-план → перевірка правил
                 └─ перекодування → бакет → socialAction: propose (статус «чекає схвалення»)
                                              │
              Firebase: картка в Telegram-боті власника + вкладка «Схвалення» в Donuts Post
                                              │  ✅ Схвалити / ❌ Відхилити / ✏️ Текст / 🕒 Час
              socialPublisher щохвилини публікує ЛИШЕ схвалені пости (офіційні API Meta)
```

## Що гарантує безпеку акаунта

- Публікація лише через офіційні Instagram Graph API і Threads API нашим опублікованим застосунком Meta з правами тільки на публікацію. Жодних лайків, підписок, коментарів, директу, парсингу.
- **Без схвалення власника нічого не виходить**: публікатор бере тільки статус «заплановано», а чернетка планувальника має статус «чекає схвалення». Схвалити може лише власник (у застосунку або в Telegram). Чернетка, яку не схвалили вчасно, стає «прострочена» і не виходить.
- Роль «Планувальник» може лише пропонувати чернетки: не публікує, не змінює, не видаляє, не бачить команду й акаунти.
- Ліміти, які перевіряє сервер під час схвалення: до 1 Reels і 4 сторіс на день, **не більше 1 публікації на день** (обережний старт; щоб підняти, змініть `postsPerDay` у `functions/src/social/approval.ts` і `POSTS_PER_DAY` у `planner/.env`), щонайменше 30 хвилин між публікаціями, лише 08:00–22:00 за Києвом.
- Перевірки планувальника: Reels лише вертикальні 7–60 с; одне відео не повторюється 14 днів; до 5 хештегів; відео з дітьми — тільки з `#згода` у підписі Іри.
- Відео перекодовується під вимоги Meta (H.264, AAC, 30 к/с, до 1080 px, faststart); сторіс до 59 с, Reels до 90 с.

## Правила для Іри

- Надсилати відео в канал **файлом** (без стиснення Telegram), вертикально 9:16.
- У підписі коротко: що на відео (продукт, процес). Це головна підказка для плану.
- **Без чужої музики** у відео — лише живий звук. Музику з бібліотеки Instagram додають вручну в застосунку Instagram.
- Діти в кадрі — лише за згодою батьків, і тоді в підписі `#згода`.

## 1. Telegram (один раз)

1. @BotFather → `/newbot` → **бот-приймальник** (наприклад «Donuts Video Inbox»). Додайте його **адміністратором** у канал Іри (достатньо права читати повідомлення).
2. @BotFather → `/newbot` → **бот схвалення** (наприклад «Donuts Approve»). Відкрийте його і натисніть **Start**.
3. Ваш chat_id: напишіть @userinfobot — він покаже число `Id`.
4. https://my.telegram.org → API development tools → створіть застосунок → `api_id` і `api_hash` (для локального сервера Bot API).

## 2. Firebase (Cloud Shell)

```bash
firebase functions:secrets:set TG_APPROVAL_TOKEN --project=named-vine-322614   # токен бота схвалення
```

`TG_OWNER_CHAT=<ваш chat_id>` — у `functions/.env`. Потім розгортання:

```bash
firebase deploy --only functions:socialAction,functions:socialPublisher,functions:approvalBot --project=named-vine-322614
```

Вебхук бота схвалення встановлюється сам (з першою чернеткою або щогодини).

## 3. Donuts Post

Налаштування → «Команда і PIN-коди» → «+» → імʼя «Планувальник», роль **Планувальник** → PIN у `planner/.env` як `PLANNER_PIN`.

## 4. Mac

```bash
brew install ffmpeg cmake
git clone --recursive https://github.com/tdlib/telegram-bot-api.git ~/.local/src/telegram-bot-api
cd ~/.local/src/telegram-bot-api && mkdir -p build && cd build
cmake -DCMAKE_BUILD_TYPE=Release -DOPENSSL_ROOT_DIR=$(brew --prefix openssl@3) -DCMAKE_INSTALL_PREFIX:PATH=$HOME/.local ..
cmake --build . --target install -j 8
```

```bash
cd planner && cp .env.example .env   # заповніть
npm run build
bash scripts/install-launchd.sh      # сервер Bot API, приймальник, щоденний план о PLAN_AT
```

`PLANNER_CMD` — команда headless-моделі, яка читає інструкцію зі stdin, має право читати файли в папці запуску й друкує відповідь. Значення беріть у лапки.

Щоб Mac прокидався до планування (потрібен пароль адміністратора):

```bash
sudo pmset repeat wakeorpoweron MTWRFSU 08:55:00
```

Якщо Mac спав о 09:00, launchd запустить план одразу після пробудження.

## Команди

```bash
cd planner
node lib/cli.js status              # бібліотека відео
node lib/cli.js ingest --once       # забрати нові відео зараз
node lib/cli.js import ~/Videos/ira # додати старі відео з папки (підпис — однойменний .txt)
node lib/cli.js plan --dry-run      # план без надсилання — показує, що було б запропоновано
node lib/cli.js plan                # план і чернетки на схвалення
node lib/cli.js whoami              # перевірити PIN планувальника
```

Кожен запуск — у `~/Library/Application Support/DonutsPlanner/runs/<час>/`: `input.json`, `answer.txt`, `report.md`. Логи — у `…/DonutsPlanner/logs/`.

Обмеження Bot API: бот бачить лише нові пости каналу після того, як його додали. Старі відео додавайте через `import`.

Вимкнути все: `bash scripts/uninstall-launchd.sh`.
