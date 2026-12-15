# Проектор (Android, `projector/`)

Застосунок «Donuts Club Screen» на проекторі HY300Pro: екран очікування, перемикання PlayStation 4 (HDMI) / MEGOGO / очікування, підказка «Увімкніть PlayStation», якщо на HDMI немає сигналу, і пульт для гостей.

## Як це пов'язано з сайтом

- `/staff` → вкладка «Проектор» → callable `staffAction` (`projector`, `projectorSet`) пише `command` у Firestore `projector/main`.
- `/pult` → callable `remoteAction` пише натискання в `remote` того ж документа (лише коли на проекторі «Кіно»).
- Застосунок входить як `projector@donutsclub.kr.ua` (Email/Password), кожні 5 с читає документ (у режимі «Кіно» — кожні 0,7–2 с), виконує команди й пише свій `status`. Правила в `firestore.rules` дозволяють йому лише читати документ і змінювати поле `status`.

## Збірка

```bash
cd projector
cp cloud.properties.example app/src/main/assets/cloud.properties   # вписати apiKey= (з web/src/config.ts) і password=
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
./gradlew assembleDebug
```

`cloud.properties` з паролем не комітиться. Без нього застосунок працює лише локально (без `/staff` і `/pult`).

## Встановлення (ADB по Wi-Fi)

Адреса проектора в мережі кафе — `192.168.0.211` (MAC `58:ae:55:80:72:d1`). Вона може змінитися після зміни Wi-Fi чи роутера: тоді знайдіть пристрій із відкритим портом 8080 і цим MAC у `arp -a`.

Після перезавантаження проектор іноді забуває дозвіл ADB для Mac: запустіть `adb connect` кілька разів поспіль і натисніть «Дозволити» на екрані проектора.

```bash
ADB="$HOME/platform-tools/adb -s 192.168.0.211:5555"
~/platform-tools/adb connect 192.168.0.211:5555
$ADB install -r app/build/outputs/apk/debug/app-debug.apk
$ADB shell appops set ua.donutsclub.screen SYSTEM_ALERT_WINDOW allow
$ADB shell ime enable ua.donutsclub.screen/.RemoteIme
$ADB shell ime set ua.donutsclub.screen/.RemoteIme
$ADB shell settings put secure enabled_accessibility_services ua.donutsclub.screen/ua.donutsclub.screen.RemoteService
$ADB shell settings put secure accessibility_enabled 1
$ADB shell am start -n ua.donutsclub.screen/.IdleActivity
```

Останні кроки потрібні один раз (переживають перевстановлення й перезавантаження). Через ~8 с після `install -r` застосунок сам переходить в «Очікування».

## Пульт для гостей

- `RemoteIme` — власна клавіатура без розкладки на екрані: надсилає в MEGOGO справжні натискання стрілок, OK, паузи, перемотки й вписує текст у пошук. Через неї звичайним ІЧ-пультом текст у MEGOGO не набрати.
- `RemoteService` (спеціальні можливості) — «Назад», гучність через систему і захист: не натискає «Закрити MEGOGO», «Акаунт», «Тарифи», «Увійти», вибір профілю, кнопки з ціною чи «Купити/Оплатити»; не вписує текст у поля телефону, пошти й пароля; повертає MEGOGO, якщо його закрили в режимі «Кіно»; виходить з екрана оплати.

## Перевірка

```bash
curl http://192.168.0.211:8080/status     # "cloud":"ok", "hdmi": true/false/null
curl http://192.168.0.211:8080/mode/kino   # idle | ps | kino
curl http://192.168.0.211:8080/remote/down # клавіші пульта (лише в «Кіно»)
```

## Режим «Лише телеканали» і проблеми

- На /staff у вкладці «Проектор» баристи перемикають «Що можна гостям на ТБ»: «Усе MEGOGO» або «Лише телеканали» (`projector/main.access`). У другому режимі проектор тримає вкладку «Телеканали», закриває сторінки фільмів і пошук, пульт гостей не перемикає вкладки й не вписує текст.
- Поки MEGOGO вантажиться, гості бачать «Вмикаємо ТБ…». Рекламу передплати проектор закриває сам. Якщо MEGOGO не завантажився за 45 секунд, вийшов з акаунта чи просить профіль, гості бачать «Щось пішло не так, попросіть баристу допомогти», а причина з підказкою з'являється на /staff і в Deck.

