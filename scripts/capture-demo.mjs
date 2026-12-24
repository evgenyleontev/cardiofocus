// Генерирует скриншоты для DEMO.md из настоящих проходов по интерфейсу.
// Запуск: npm run demo (нужен установленный Chrome/Chromium/Edge).
import fs from 'node:fs';
import path from 'node:path';

import {
  ROOT,
  defaultContextOptions,
  launchSystemBrowser,
  openTrackedPage,
  startStaticServer,
} from '../tests/support.mjs';

const OUT = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

const { server, url } = await startStaticServer();
const browser = await launchSystemBrowser();
const errors = [];

function watch(page) {
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
}

async function freshPage(contextOptions = {}) {
  const context = await browser.newContext(defaultContextOptions({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
    ...contextOptions,
  }));
  const tracked = await openTrackedPage(context, url);
  watch(tracked.page);
  await tracked.page.evaluate(() => localStorage.clear());
  await tracked.page.reload({ waitUntil: 'load' });
  await tracked.page.evaluate(() => document.fonts.ready);
  return { context, ...tracked };
}

async function screenshot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
  console.log('Сохранён', path.relative(ROOT, file));
}

async function scrollTo(page, selector, offset = 80) {
  await page.locator(selector).first().evaluate((el, off) => {
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - off);
  }, offset);
  await page.waitForTimeout(120);
}

async function waitForReport(page) {
  await page.waitForFunction(() => document.querySelector('#resultsPanel')?.classList.contains('has-report'));
}

async function waitForDialog(page, open) {
  await page.waitForFunction(expected => document.querySelector('#diaryEditor').open === expected, open);
}

async function addDiaryEntry(page, entry, expectedRows) {
  await page.locator('#diaryAdd').click();
  await waitForDialog(page, true);
  for (const digit of entry.digits) {
    await page.locator(`#diaryKeypad [data-key="${digit}"]`).click();
  }
  await page.locator('#diaryDate').fill(entry.date);
  await page.locator('#diaryTime').fill(entry.time);
  await page.locator('#diaryNote').fill(entry.note);
  await page.locator('#diarySubmit').click();
  await page.waitForFunction(count => (
    !document.querySelector('#diaryEditor').open && document.querySelectorAll('.journal-row').length === count
  ), expectedRows);
}

try {
  // 01 → стартовый экран и кнопка «Пример».
  {
    const { context, page } = await freshPage();
    await page.evaluate(() => window.scrollTo(0, 0));
    await screenshot(page, '01-start.jpg');
    await context.close();
  }

  // 02, 03 → основной сценарий на встроенных учебных данных.
  {
    const { context, page } = await freshPage({ viewport: { width: 1440, height: 1160 } });
    await page.locator('#btnExample').click();
    await waitForReport(page);
    await page.waitForFunction(() => document.querySelector('.summary-title')?.textContent?.length > 0);
    await scrollTo(page, '.workspace', 82);
    await screenshot(page, '02-example-summary.jpg');

    await page.setViewportSize({ width: 1440, height: 1000 });
    await scrollTo(page, '.risk-card', 82);
    await screenshot(page, '03-example-risk.jpg');
    await context.close();
  }

  // 04 → дневник с тремя правдоподобными учебными измерениями за последние дни.
  {
    const { context, page } = await freshPage({ viewport: { width: 1440, height: 1080 } });
    await page.locator('.section-tab[data-section-target="diary"]').click();
    await page.waitForFunction(() => document.body.dataset.view === 'diary');

    const dates = await page.evaluate(() => {
      const pad = n => String(n).padStart(2, '0');
      const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const now = new Date();
      const latest = new Date(now.getTime() - 20 * 60 * 1000);
      const previous = new Date(now);
      previous.setDate(previous.getDate() - 1);
      previous.setHours(19, 40, 0, 0);
      const earlier = new Date(now);
      earlier.setDate(earlier.getDate() - 2);
      earlier.setHours(8, 5, 0, 0);
      return { latest: { date: ymd(latest), time: hm(latest) }, previous: { date: ymd(previous), time: hm(previous) }, earlier: { date: ymd(earlier), time: hm(earlier) } };
    });

    const entries = [
      { digits: ['1', '3', '1', '8', '4', '7', '0'], ...dates.latest, note: 'Утро, до таблеток' },
      { digits: ['1', '4', '2', '9', '1', '7', '6'], ...dates.previous, note: 'Вечер, после работы' },
      { digits: ['1', '2', '8', '8', '2', '6', '8'], ...dates.earlier, note: 'Утро, до таблеток' },
    ];
    for (const [index, entry] of entries.entries()) {
      await addDiaryEntry(page, entry, index + 1);
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#toast').classList.contains('is-visible'));
    await scrollTo(page, '#diarySection', 76);
    await screenshot(page, '04-diary.jpg');
    await context.close();
  }

  // 05 → показательный некорректный ввод: поле подсвечено, значение не попало в расчёт.
  {
    const { context, page } = await freshPage();
    await page.locator('#tc').fill('abc');
    await page.waitForFunction(() => document.querySelector('#tc').classList.contains('is-bad'));
    await scrollTo(page, '.workspace', 82);
    await screenshot(page, '05-invalid-input.jpg');
    await context.close();
  }

  if (errors.length) throw new Error(`Ошибки в браузере:\n${errors.join('\n')}`);
  console.log('Готово: скриншоты лежат в docs/screenshots.');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
