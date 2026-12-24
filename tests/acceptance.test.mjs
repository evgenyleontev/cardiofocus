import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  APP_FILE_URL,
  externalRequests,
  freshSession,
  launchSystemBrowser,
  startStaticServer,
} from './support.mjs';

let server;
let appUrl;
let browser;

before(async () => {
  ({ server, url: appUrl } = await startStaticServer());
  browser = await launchSystemBrowser();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function fresh(t, overrides = {}) {
  const session = await freshSession(browser, appUrl, overrides);
  t.after(() => session.context.close());
  return session;
}

async function expectReport(page) {
  await page.waitForFunction(() => document.querySelector('#resultsPanel')?.classList.contains('has-report'));
}

async function riskSummary(page) {
  return (await page.locator('.summary-risk').innerText()).replace(/\s+/g, ' ').trim();
}

async function metrics(page) {
  return page.locator('.metric').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [
    node.querySelector('h3')?.textContent?.trim(),
    {
      status: node.querySelector('.status-chip')?.textContent?.trim(),
      value: node.querySelector('.metric-value')?.textContent?.replace(/\s+/g, ' ').trim(),
    },
  ])));
}

async function exampleReport(page) {
  await page.locator('#btnExample').click();
  await expectReport(page);
  await page.waitForFunction(() => document.querySelector('.summary-title')?.textContent?.length > 0);
}

test('Свежий запуск: пустая анкета, без ошибок и внешних запросов', async t => {
  const { page, errors, requests } = await fresh(t);

  assert.equal(await page.title(), 'Кардиофокус — расширенный кардиопрофиль');
  assert.equal(await page.locator('h1').innerText(), 'Сердце в деталях');
  assert.equal(await page.locator('#emptyTitle').innerText(), 'Здесь появится ваш кардиопрофиль');
  assert.equal(await page.locator('#resultsPanel').evaluate(el => el.classList.contains('has-report')), false);
  assert.equal(await page.locator('#btnExample').isVisible(), true);
  assert.equal(await page.locator('#profileForm').isVisible(), true);

  await page.locator('#btnClear').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Анкета уже пуста'));

  const duplicateIds = await page.evaluate(() => {
    const seen = new Set();
    const duplicates = new Set();
    for (const element of document.querySelectorAll('[id]')) {
      if (seen.has(element.id)) duplicates.add(element.id);
      seen.add(element.id);
    }
    return [...duplicates];
  });
  assert.deepEqual(duplicateIds, []);

  // index.html — точка входа для Timeweb и статического хостинга.
  await page.goto(new URL('/index.html', appUrl).href, { waitUntil: 'load' });
  await page.waitForURL(url => url.pathname.endsWith('/CardioFocus.html'));
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('h1').innerText(), 'Сердце в деталях');

  assert.deepEqual(externalRequests(requests, appUrl), []);
  assert.deepEqual(errors, []);
});

test('Основной сценарий: «Пример» заполняет анкету и строит отчёт на учебных данных', async t => {
  const { page, errors, requests } = await fresh(t);
  await exampleReport(page);

  assert.equal(await page.locator('body').getAttribute('data-view'), 'results');
  const ids = ['tc', 'ldl', 'hdl', 'tg', 'lpa', 'alt', 'ast', 'age', 'sbp', 'height', 'weight', 'waist'];
  const values = await page.locator(ids.map(id => `#${id}`).join(',')).evaluateAll(els => Object.fromEntries(els.map(el => [el.id, el.value])));
  assert.deepEqual(values, {
    tc: '6,2', ldl: '4,0', hdl: '1,0', tg: '2,1', lpa: '116', alt: '48', ast: '32',
    age: '54', sbp: '136', height: '178', weight: '86', waist: '98',
  });

  assert.equal(await page.locator('.summary-title').innerText(), 'Рекомендуется обсудить профиль с врачом');
  assert.match(await page.locator('.summary-context').innerText(), /Мужчина · 54 года · давление 136 мм рт\. ст\. · ИМТ 27,1/);
  assert.match(await riskSummary(page), /12,0%.*Очень высокий риск · SCORE2/);

  const points = await page.locator('.summary-points li').allInnerTexts();
  assert.equal(points.length, 9);
  assert.ok(points.some(text => /ЛПНП 4,0/.test(text) && /ниже 1,4/.test(text)));
  assert.ok(points.some(text => /Lp\(a\) 116 нмоль\/л/.test(text) && /клинически значимое повышение/.test(text)));
  assert.ok(points.some(text => /АЛТ 48 Ед\/л, АСТ 32 Ед\/л/.test(text) && /выше верхней границы/.test(text)));

  const m = await metrics(page);
  assert.equal(Object.keys(m).length, 11);
  assert.equal(m['Холестерин ЛПНП'].status, 'Значительно выше цели');
  assert.equal(m['Холестерин ЛПНП'].value, '4,0ммоль/л');
  assert.equal(m['Триглицериды'].status, 'Повышены');
  assert.equal(m['ЛПНП по Фридевальду'].status, 'Справочно');
  assert.equal(m['Не-ЛПВП холестерин'].status, 'Значительно выше цели');
  assert.equal(m['АЛТ'].status, 'Выше ВГН');
  assert.equal(m['АСТ'].status, 'В пределах ВГН');
  assert.equal(m['Индекс массы тела'].status, 'Избыточный вес');
  assert.match(await page.locator('.lpa-card').innerText(), /Клинически значимо повышена/);
  assert.match(await page.locator('.risk-hero').innerText(), /Очень высокий риск/);
  assert.match(await page.locator('.recs-card').innerText(), /С чего начать/);
  assert.equal(await page.locator('.rec-item').count(), 6);

  // Копирование заключения: тот же отчёт можно сохранить текстом.
  await page.locator('[data-action="copy"]').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Заключение скопировано'));
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clip, /Кардиофокус — предварительная расшифровка/);
  assert.match(clip, /Очень высокий риск/);
  assert.match(clip, /не заменяет консультацию врача/i);
  assert.match(clip, /Дата: \d{2}\.\d{2}\.\d{4}/);

  assert.deepEqual(externalRequests(requests, appUrl), []);
  assert.deepEqual(errors, []);
});

test('Единицы: мг/дл пересчитываются, Lp(a) не пересчитывается и требует новый ввод', async t => {
  const { page, errors } = await fresh(t);
  await exampleReport(page);

  await page.locator('label:has(input[name="unit"][value="mg"])').click();
  await page.waitForFunction(() => document.querySelector('#tc').value === '240');
  const mgValues = await page.locator('#tc,#ldl,#hdl,#tg').evaluateAll(els => Object.fromEntries(els.map(el => [el.id, el.value])));
  assert.deepEqual(mgValues, { tc: '240', ldl: '155', hdl: '39', tg: '186' });
  assert.match(await riskSummary(page), /11,9%.*Очень высокий риск/);
  const mgUnits = await page.locator('#profileForm [data-unit]').allInnerTexts();
  assert.ok(mgUnits.length > 0 && mgUnits.every(text => text === 'мг/дл'));
  assert.equal((await metrics(page))['Общий холестерин'].value, '240мг/дл');

  await page.locator('label:has(input[name="unit"][value="mmol"])').click();
  await page.waitForFunction(() => document.querySelector('#tc').value === '6,21');
  const back = await page.locator('#tc,#ldl,#hdl,#tg').evaluateAll(els => Object.fromEntries(els.map(el => [el.id, el.value])));
  assert.deepEqual(back, { tc: '6,21', ldl: '4,01', hdl: '1,01', tg: '2,1' });
  assert.match(await riskSummary(page), /Очень высокий риск/);

  await page.locator('label:has(input[name="lpUnit"][value="mg"])').click();
  await page.waitForFunction(() => document.querySelector('#lpa').value === '');
  assert.equal(await page.locator('.lpa-card').count(), 0);
  assert.match(await page.locator('#hint-lpa').innerText(), /Единицы изменены/);
  assert.match(await page.locator('#toast').innerText(), /не пересчитываются/);

  await page.locator('#lpa').fill('60');
  await page.waitForFunction(() => document.querySelectorAll('.lpa-card').length === 1);
  assert.match(await page.locator('.lpa-card').innerText(), /Клинически значимо повышена/);
  assert.match(await page.locator('.lpa-card').innerText(), /60\s*мг\/дл/);
  assert.deepEqual(errors, []);
});

test('Границы классификации: Lp(a), ферменты, пороги SCORE2 и давление в дневнике', async t => {
  const { page, errors } = await fresh(t);
  const result = await page.evaluate(() => {
    const L = window.CardioLogic;
    const D = window.DiaryLogic;
    return {
      lpNmol: [61, 62, 104, 105].map(v => L.lpInfo({ value: v, unit: 'nmol' }).status),
      lpMg: [29.9, 30, 49.9, 50].map(v => L.lpInfo({ value: v, unit: 'mg' }).status),
      enzymes: [39.9, 40, 40.1, 120].map(v => L.classifyEnzyme(v, 40).status),
      thresholds: [49, 50, 69, 70].map(age => L.scoreThresholds(age)),
      bp: [[134, 84], [135, 84], [134, 85], [180, 100], [89, 59], [90, 60]].map(([s, d]) => D.classify(s, d).level),
      diaryMaxOk: D.validateEntry({ date: '2026-12-24', time: '09:00', systolic: 299, diastolic: 109, pulse: 200, note: '' }, new Date('2026-12-24T12:00:00+03:00')).ok,
      diaryTooHigh: D.validateEntry({ date: '2026-12-24', time: '09:00', systolic: 300, diastolic: 110, pulse: 201, note: '' }, new Date('2026-12-24T12:00:00+03:00')).ok,
    };
  });

  assert.deepEqual(result.lpNmol, ['good', 'warn', 'warn', 'bad']);
  assert.deepEqual(result.lpMg, ['good', 'warn', 'warn', 'bad']);
  assert.deepEqual(result.enzymes, ['good', 'good', 'warn', 'bad']);
  assert.deepEqual(result.thresholds, [
    { high: 2.5, veryhigh: 7.5 },
    { high: 5, veryhigh: 10 },
    { high: 5, veryhigh: 10 },
    { high: 7.5, veryhigh: 15 },
  ]);
  assert.deepEqual(result.bp, ['normal', 'high', 'high', 'critical', 'low', 'normal']);
  assert.equal(result.diaryMaxOk, true);
  assert.equal(result.diaryTooHigh, false);
  assert.deepEqual(errors, []);
});

test('Некорректный ввод: текст подсвечивается, не попадает в расчёт, после исправления исчезает', async t => {
  const { page, errors } = await fresh(t);

  for (const bad of ['abc', '1e2', '0x10']) {
    await page.locator('#tc').fill(bad);
    await page.waitForFunction(() => document.querySelector('#tc').classList.contains('is-bad'));
    assert.equal(await page.locator('#tc').getAttribute('aria-invalid'), 'true');
    assert.match(await page.locator('#hint-tc').innerText(), /Проверьте значение/);
    assert.equal(await page.locator('#emptyTitle').count(), 1);
  }

  await page.locator('#tc').fill(' +5,2 ');
  await page.waitForFunction(() => !document.querySelector('#tc').classList.contains('is-bad'));
  assert.equal(await page.locator('#tc').getAttribute('aria-invalid'), null);
  await expectReport(page);
  assert.match(await page.locator('.summary-points').innerText(), /не хватает/);

  await page.locator('#tc').fill('5.2');
  await page.waitForFunction(() => !document.querySelector('#tc').classList.contains('is-bad'));
  assert.doesNotMatch(await page.locator('#hint-tc').innerText(), /Проверьте/);
  assert.match(await page.locator('#hint-tc').innerText(), /201 мг\/дл/);

  await page.locator('.step-tab[data-step-target="3"]').click();
  await page.locator('#age').fill('abc');
  await page.waitForFunction(() => document.querySelector('#age').classList.contains('is-bad'));
  assert.equal(await page.locator('#age').getAttribute('aria-invalid'), 'true');
  assert.match(await page.locator('#age').locator('xpath=..').locator('.hint').innerText(), /Проверьте значение/);
  assert.doesNotMatch(await page.locator('.summary-context').innerText(), /abc/);
  assert.deepEqual(errors, []);
});

test('Частичные данные: только ИМТ показывается как расчётный показатель', async t => {
  const { page, errors } = await fresh(t);
  await page.locator('.step-tab[data-step-target="3"]').click();
  await page.locator('#height').fill('178');
  await page.locator('#weight').fill('86');
  await expectReport(page);

  assert.match(await page.locator('.summary-context').innerText(), /ИМТ 27,1/);
  assert.match(await page.locator('.summary-points').innerText(), /ИМТ 27,1 — избыточный вес/);
  assert.match(await riskSummary(page), /недостаточно данных/);
  const heading = page.locator('.report-card h2').filter({ hasText: 'Расчётные показатели' });
  assert.equal(await heading.count(), 1);
  assert.equal((await metrics(page))['Индекс массы тела'].status, 'Избыточный вес');
  assert.deepEqual(errors, []);
});

test('Частичные данные: ХБП, высокое давление и сидячий образ жизни дают отчёт', async t => {
  const ckd = await freshSession(browser, appUrl);
  t.after(() => ckd.context.close());
  await ckd.page.locator('.step-tab[data-step-target="3"]').click();
  await ckd.page.locator('#conditionsDetails > summary').click();
  await ckd.page.locator('label.check-row:has(#ckd)').click();
  await expectReport(ckd.page);
  assert.match(await riskSummary(ckd.page), /Высокий/);
  assert.match(await ckd.page.locator('.risk-copy').innerText(), /Хроническая болезнь почек со СКФ 30–59/);
  assert.deepEqual(ckd.errors, []);

  const pressure = await freshSession(browser, appUrl);
  t.after(() => pressure.context.close());
  await pressure.page.locator('.step-tab[data-step-target="3"]').click();
  await pressure.page.locator('#sbp').fill('185');
  await expectReport(pressure.page);
  assert.match(await riskSummary(pressure.page), /Высокий/);
  assert.match(await pressure.page.locator('.risk-copy').innerText(), /один из показателей выраженно повышен/i);
  assert.match(await pressure.page.locator('.summary-points').innerText(), /Группа риска: высокий/);
  assert.deepEqual(pressure.errors, []);

  const lifestyle = await freshSession(browser, appUrl);
  t.after(() => lifestyle.context.close());
  await lifestyle.page.locator('.step-tab[data-step-target="4"]').click();
  await lifestyle.page.locator('label.choice:has(input[name="lifestyle"][value="sedentary"])').click();
  await expectReport(lifestyle.page);
  assert.match(await riskSummary(lifestyle.page), /недостаточно данных/);
  assert.match(await lifestyle.page.locator('.summary-points').innerText(), /Сидячий образ жизни — самостоятельный фактор риска/);
  assert.match(await lifestyle.page.locator('.recs-card').innerText(), /10–15 минут/);
  assert.deepEqual(lifestyle.errors, []);
});

test('Повторный запуск и состояние: черновик сохраняется, «Очистить» отменяется, повреждённый регион не ломает отчёт', async t => {
  const { page, errors } = await fresh(t);
  await exampleReport(page);

  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await expectReport(page);
  assert.equal(await page.locator('#tc').inputValue(), '6,2');
  assert.match(await riskSummary(page), /12,0%.*Очень высокий риск/);

  await page.locator('#btnClear').click();
  await page.waitForFunction(() => document.querySelector('#emptyTitle'));
  assert.equal(await page.locator('#tc').inputValue(), '');
  assert.match(await page.locator('#toast').innerText(), /Анкета очищена/);
  await page.locator('.toast-action').click();
  await expectReport(page);
  assert.equal(await page.locator('#tc').inputValue(), '6,2');
  assert.match(await riskSummary(page), /12,0%/);

  // Имитируем повреждённый/устаревший черновик: неизвестный регион раньше
  // приводил к TypeError и пустому отчёту, теперь безопасно заменяется.
  await page.evaluate(() => {
    const key = 'cardiofocus:draft:v2';
    const draft = JSON.parse(localStorage.getItem(key));
    draft.fields.region = '__invalid_region__';
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await expectReport(page);
  assert.equal(await page.locator('#region').inputValue(), 'veryhigh');
  assert.match(await riskSummary(page), /12,0%/);
  assert.deepEqual(errors, []);

  await page.evaluate(() => localStorage.setItem('cardiofocus:draft:v2', '{broken json'));
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('#emptyTitle').count(), 1);
  assert.deepEqual(errors, []);
});

test('Дневник давления: добавление, валидация, изменение, удаление с отменой, CSV и сохранение', async t => {
  const { page, errors } = await fresh(t);
  await page.locator('.section-tab[data-section-target="diary"]').click();
  await page.waitForFunction(() => document.body.dataset.view === 'diary');

  assert.equal(await page.locator('#btnDiaryCsv').isDisabled(), true);
  assert.equal(await page.locator('#btnDiaryClear').isDisabled(), true);
  assert.match(await page.locator('#diaryList').innerText(), /Дневник пока пуст/);

  await page.locator('#diaryAdd').click();
  await page.waitForFunction(() => document.querySelector('#diaryEditor').open);
  await page.locator('#diarySubmit').click();
  await page.waitForFunction(() => !document.querySelector('#diaryFormError').hidden);
  assert.match(await page.locator('#diaryFormError').innerText(), /Укажите верхнее давление/);
  assert.match(await page.locator('#diaryFormError').innerText(), /Укажите нижнее давление/);

  for (const digit of ['1', '2', '0', '8', '0', '7', '2']) {
    await page.locator(`#diaryKeypad [data-key="${digit}"]`).click();
  }
  assert.equal(await page.locator('#diarySys').inputValue(), '120');
  assert.equal(await page.locator('#diaryDia').inputValue(), '80');
  assert.equal(await page.locator('#diaryPulse').inputValue(), '72');
  await page.locator('#diaryNote').fill('Утро, до таблеток; тестовые показатели');
  await page.locator('#diarySubmit').click();
  await page.waitForFunction(() => !document.querySelector('#diaryEditor').open && document.querySelectorAll('.journal-row').length === 1);

  assert.match(await page.locator('#toast').innerText(), /Измерение добавлено/);
  assert.match(await page.locator('#diaryStats').innerText(), /120\/80/);
  assert.match(await page.locator('#diaryStats').innerText(), /72/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cardiofocus:bp-diary:v1')));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].systolic, 120);
  assert.equal(stored[0].diastolic, 80);
  assert.equal(stored[0].pulse, 72);
  assert.match(stored[0].note, /Утро, до таблеток/);

  // Повторный запуск: запись остаётся в localStorage и восстанавливается.
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.journal-row').count(), 1);
  await page.locator('.section-tab[data-section-target="diary"]').click();
  await page.waitForFunction(() => document.body.dataset.view === 'diary');

  // Редактируем только пульс: 72 → 66.
  await page.locator('[data-diary-edit]').first().click();
  await page.waitForFunction(() => document.querySelector('#diaryEditor').open);
  assert.match(await page.locator('#diaryEditorTitle').innerText(), /Изменить запись/i);
  await page.locator('#diaryFieldPulse').click();
  await page.locator('#diaryBackspace').click();
  await page.locator('#diaryBackspace').click();
  await page.locator('#diaryKeypad [data-key="6"]').click();
  await page.locator('#diaryKeypad [data-key="6"]').click();
  assert.equal(await page.locator('#diaryPulse').inputValue(), '66');
  await page.locator('#diarySubmit').click();
  await page.waitForFunction(() => !document.querySelector('#diaryEditor').open);
  await page.waitForFunction(() => document.querySelector('.journal-row')?.textContent.includes('пульс 66'));
  assert.match(await page.locator('#toast').innerText(), /Запись обновлена/);
  assert.match(await page.locator('#diaryStats').innerText(), /66/);

  await page.locator('[data-diary-delete]').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.journal-row').length === 0);
  assert.match(await page.locator('#toast').innerText(), /Запись удалена/);
  await page.locator('.toast-action').click();
  await page.waitForFunction(() => document.querySelectorAll('.journal-row').length === 1);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#btnDiaryCsv').click(),
  ]);
  assert.match(download.suggestedFilename(), /^davlenie-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, /^\uFEFFДата;Время;Верхнее, мм рт\. ст\.;Нижнее, мм рт\. ст\.;Пульс, уд\/мин;Заметка\r\n/);
  assert.match(csv, /120;80;66;"Утро, до таблеток; тестовые показатели"/);

  // Будущая дата отклоняется, диалог не закрывается, поле подсвечено.
  await page.locator('#diaryAdd').click();
  await page.waitForFunction(() => document.querySelector('#diaryEditor').open);
  for (const digit of ['1', '2', '0', '8', '0']) {
    await page.locator(`#diaryKeypad [data-key="${digit}"]`).click();
  }
  await page.locator('#diaryDate').fill('2099-01-01');
  await page.locator('#diaryTime').fill('10:00');
  await page.locator('#diarySubmit').click();
  await page.waitForFunction(() => !document.querySelector('#diaryFormError').hidden);
  assert.match(await page.locator('#diaryFormError').innerText(), /не могут быть в будущем/);
  assert.equal(await page.locator('#diaryDate').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('#diaryEditor').evaluate(dialog => dialog.open), true);
  await page.locator('#diaryEditorClose').click();
  await page.waitForFunction(() => !document.querySelector('#diaryEditor').open);
  assert.equal(await page.locator('.journal-row').count(), 1);

  // Повреждённые данные дневника игнорируются, приложение не падает.
  await page.evaluate(() => localStorage.setItem('cardiofocus:bp-diary:v1', '{broken'));
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.journal-row').count(), 0);
  assert.deepEqual(errors, []);
});

test('Автономный запуск: файл открывается напрямую по file:// без сети', async t => {
  const session = await freshSession(browser, APP_FILE_URL);
  t.after(() => session.context.close());
  await exampleReport(session.page);
  assert.match(await riskSummary(session.page), /12,0%.*Очень высокий риск/);
  assert.equal(await session.page.evaluate(() => localStorage.getItem('cardiofocus:draft:v2') !== null), true);
  assert.deepEqual(externalRequests(session.requests, ''), []);
  assert.deepEqual(session.errors, []);
});

test('Мобильный экран 390×844: нет горизонтальной прокрутки, доступны пример, результат и дневник', async t => {
  const { page, errors } = await fresh(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  const width = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok((await width()) <= 0);
  assert.equal(await page.locator('#btnExample').isVisible(), true);
  assert.equal(await page.locator('.mobile-dock').isVisible(), true);

  await exampleReport(page);
  assert.equal(await page.locator('body').getAttribute('data-view'), 'results');
  assert.equal(await page.locator('.summary-title').isVisible(), true);
  assert.ok((await width()) <= 0);

  await page.locator('.dock-btn[data-view-target="diary"]').click();
  await page.waitForFunction(() => document.body.dataset.view === 'diary');
  assert.equal(await page.locator('#diaryAdd').isVisible(), false);
  assert.equal(await page.locator('#diaryFab').isVisible(), true);
  await page.locator('#diaryFab').click();
  await page.waitForFunction(() => document.querySelector('#diaryEditor').open);
  assert.equal(await page.locator('#diaryEditor').evaluate(el => Math.round(el.getBoundingClientRect().width)), 390);
  assert.ok((await width()) <= 0);
  assert.deepEqual(errors, []);
});
