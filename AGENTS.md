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
- `scripts/capture-demo.mjs` — генерация скриншотов в `docs/screenshots/`.
- Живая версия: https://evgenyleontev.github.io/cardiofocus/ ; её источник — https://github.com/evgenyleontev/evgenyleontev.github.io (файлы `cardiofocus/index.html` и `cardiofocus/CardioFocus.html` — копии `CardioFocus.html`). Просмотр `CardioFocus.html` в GitHub показывает код, а не запускает приложение.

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

## Правила изменений

- Вносите минимальные правки в `CardioFocus.html`, затем повторяйте `npm test` и затронутые ручные/визуальные проверки.
- После изменения интерфейса перегенерируйте скриншоты `npm run demo` и визуально просмотрите их.
- Не публикуйте `demo_repairs.json` и `НАЧНИ_ЗДЕСЬ.md`: это материалы другого учебного шаблона. Секреты и `.env` не добавляйте.
- После публикации сверяйте хэш коммита и SHA-256 `CardioFocus.html` в `ACCEPTANCE.md`; не переписывайте историю уже опубликованной ветки без необходимости.
- После изменения `CardioFocus.html` обновляйте копию в `evgenyleontev/evgenyleontev.github.io` (`cardiofocus/index.html` и `cardiofocus/CardioFocus.html`) и проверяйте живую страницу в браузере: кнопка «Пример» должна строить отчёт без ошибок. GitHub Pages основного репозитория токену недоступен, пользовательский сайт включается автоматически.
