# Инструкции для агента

- Цель и границы первой версии бери из PROJECT_BRIEF.md.
- Перед изменениями изучи файлы и README.md. Покажи план и способ проверки.
- Заполни здесь основные пути, реальные команды запуска и проверки.
- Сохраняй работающие функции. Вноси небольшие правки и повторяй затронутый сценарий.
- Записывай фактические результаты проверки в ACCEPTANCE.md. Указывай проверки, которые требуют ручного запуска.
- Используй демонстрационные данные. Пароли, ключи и значения .env не выводи и не включай в сдаваемые файлы.
- Публикуй проект и меняй доступы только по отдельной команде пользователя.

## Основные пути

- `CardioFocus.html` — единственный исполняемый файл приложения: HTML + CSS + JS + встроенные изображения/шрифты. Сборка не требуется.
- `PROJECT_BRIEF.md` — паспорт и границы первой версии.
- `README.md` — инструкция запуска, основной сценарий, ограничения.
- `ACCEPTANCE.md` — фактические результаты проверок и открытые замечания.
- `DEMO.md` — разбор скриншотов основного сценария.
- `tests/acceptance.test.mjs` — 11 браузерных проверок; `tests/support.mjs` — запуск локального сервера и системного браузера.
- `tests/timeweb-deploy.test.mjs` — 7 проверок помощника Timeweb Cloud на mock API, реальный ключ не нужен.
- `scripts/capture-demo.mjs` — генерация скриншотов в `docs/screenshots/`.
- `scripts/timeweb-deploy.mjs` — подключение к Timeweb Cloud Public API: `check`, `plan`, `create --yes`, `status`.
- `index.html` — точка входа для Timeweb/статического хостинга, перенаправляет на `CardioFocus.html`.
- `TIMEWEB_DEPLOY.md` — инструкция публикации на Timeweb Cloud; `.env.example` — шаблон локальных переменных без значений.
- Основная живая версия на Timeweb Cloud: https://evgenyleontev-cardiofocus-9808.twc1.net/ (App Platform, приложение id `316791`, автодеплой из `main`). Дополнительная копия на GitHub Pages: https://evgenyleontev.github.io/cardiofocus/ ; её источник — https://github.com/evgenyleontev/evgenyleontev.github.io (файлы `cardiofocus/index.html` и `cardiofocus/CardioFocus.html` — копии `CardioFocus.html`). Просмотр `CardioFocus.html` в GitHub показывает код, а не запускает приложение.

## Реальные команды запуска и проверки

Рабочая папка: `D:\Zerocoder\kvd05` (в другой копии используйте её корень). Приложение открывается как файл `CardioFocus.html` в Chrome/Chromium/Edge, в том числе по `file://`. Для локального HTTP-запуска из корня:

```powershell
python -m http.server 8080
# затем http://localhost:8080/CardioFocus.html
```

Автопроверки (нужны Node.js 20+ и установленный системный Chrome/Chromium/Edge; `playwright-core` не скачивает браузер):

```powershell
npm.cmd install
npm.cmd test
npm.cmd run demo
```

Если браузер не найден, задайте `$env:CARDIOFOCUS_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'` и повторите `npm.cmd test`. `npm test` должен завершиться `11 tests, 11 pass, 0 fail`; `npm run demo` обновляет пять JPEG-скриншотов в `docs/screenshots/`.

Помощник Timeweb (Node.js 20+; сам сайт от Node.js не зависит):

```powershell
npm.cmd run test:timeweb   # 7 mock-тестов, ключ не требуется
npm.cmd run timeweb:check  # нужен локальный TIMEWEB_CLOUD_TOKEN; только чтение
npm.cmd run timeweb:plan   # только чтение, показывает тариф и JSON запроса
# Создание платного ресурса — только после проверки тарифа и решения пользователя:
node scripts/timeweb-deploy.mjs create --yes
```

Ключ хранится только в локальном `.env` или переменной окружения `TIMEWEB_CLOUD_TOKEN`; `.env` игнорируется Git. Скрипт не печатает токен. `check` и `plan` ничего не создают; повторный `create` не создаёт дубликат имени.

## Правила изменений

- Вносите минимальные правки в `CardioFocus.html`, затем повторяйте `npm test` и затронутые ручные/визуальные проверки.
- После изменения интерфейса перегенерируйте скриншоты `npm run demo` и визуально просмотрите их.
- Не публикуйте `demo_repairs.json` и `НАЧНИ_ЗДЕСЬ.md`: это материалы другого учебного шаблона. Секреты и `.env` не добавляйте.
- После публикации сверяйте хэш коммита и SHA-256 `CardioFocus.html` в `ACCEPTANCE.md`; не переписывайте историю уже опубликованной ветки без необходимости.
- После изменения `CardioFocus.html` обновляйте копию в `evgenyleontev/evgenyleontev.github.io` (`cardiofocus/index.html` и `cardiofocus/CardioFocus.html`) и проверяйте живую страницу в браузере: кнопка «Пример» должна строить отчёт без ошибок. GitHub Pages основного репозитория токену недоступен, пользовательский сайт включается автоматически.
- Для Timeweb Cloud не запрашивайте и не выводите API-ключ в переписке. Публикацию с оплатой выполняйте только по явной команде пользователя; перед `create --yes` покажите результат `plan` с выбранным тарифом и получите согласие на списание.
