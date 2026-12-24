import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP_FILE = path.join(ROOT, 'CardioFocus.html');
export const APP_FILE_URL = pathToFileURL(APP_FILE).href;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

/** Небольшой статический сервер для проверки страницы по HTTP. */
export async function startStaticServer() {
  const server = http.createServer((req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const relative = pathname.replace(/^\/+/, '') || 'CardioFocus.html';
      const file = path.resolve(ROOT, relative);
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    } catch (error) {
      res.writeHead(500);
      res.end('Server error');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}/CardioFocus.html` };
}

/** Ищем установленный Chrome/Chromium/Edge: playwright-core не скачивает браузер. */
export function findSystemBrowser() {
  const candidates = [];
  if (process.env.CARDIOFOCUS_BROWSER) candidates.push(process.env.CARDIOFOCUS_BROWSER);
  if (process.platform === 'win32') {
    candidates.push(
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
    );
  }
  const found = candidates.find(candidate => candidate && fs.existsSync(candidate));
  if (!found) {
    throw new Error(
      'Не найден Chrome/Chromium/Edge. Укажите путь к браузеру в переменной окружения CARDIOFOCUS_BROWSER.',
    );
  }
  return found;
}

export async function launchSystemBrowser() {
  return chromium.launch({ executablePath: findSystemBrowser(), headless: true });
}

export function defaultContextOptions(overrides = {}) {
  return {
    viewport: { width: 1440, height: 1000 },
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
    ...overrides,
  };
}

/** Открыть страницу и собирать ошибки JS/консоли и сетевые запросы. */
export async function openTrackedPage(context, url) {
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('request', request => requests.push(request.url()));
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { page, errors, requests };
}

/** Чистый контекст с пустым localStorage для каждого сценария. */
export async function freshSession(browser, url, contextOverrides = {}) {
  const context = await browser.newContext(defaultContextOptions(contextOverrides));
  const session = await openTrackedPage(context, url);
  await session.page.evaluate(() => localStorage.clear());
  await session.page.reload({ waitUntil: 'load' });
  await session.page.evaluate(() => document.fonts.ready);
  return { context, ...session };
}

export function externalRequests(requests, baseUrl) {
  const origin = baseUrl ? new URL(baseUrl).origin : null;
  return requests.filter(url => {
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('file:')) return false;
    if (origin && new URL(url).origin === origin) return false;
    return true;
  });
}
