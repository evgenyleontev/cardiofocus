#!/usr/bin/env node
// Подготовка публикации CardioFocus в Timeweb Cloud App Platform через Public API.
// Токен читается только из окружения или локального .env и никогда не печатается.
// Команды check и plan — только чтение; create требует явного флага --yes.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(ROOT, '.env');

if (fs.existsSync(ENV_FILE) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(ENV_FILE);
  } catch (error) {
    console.error(`Не удалось прочитать .env: ${error.message}`);
    process.exitCode = 1;
  }
}

const API_BASE = (process.env.TIMEWEB_API_BASE || 'https://api.timeweb.cloud').replace(/\/+$/, '');
const TOKEN = (process.env.TIMEWEB_CLOUD_TOKEN || process.env.TIMEWEB_TOKEN || '').trim();
const REPO_FULL_NAME = (process.env.TIMEWEB_REPO_FULL_NAME || 'evgenyleontev/cardiofocus').trim().toLowerCase();
const APP_NAME = (process.env.TIMEWEB_APP_NAME || 'Cardiofocus').trim();
const BRANCH = (process.env.TIMEWEB_BRANCH || 'main').trim();
const COMMENT = 'Учебный проект CardioFocus - кардиопрофиль и дневник давления';
const PRESET_ID = (process.env.TIMEWEB_PRESET_ID || '').trim();
const PROJECT_ID = (process.env.TIMEWEB_PROJECT_ID || '').trim();
const PROVIDER_ID = (process.env.TIMEWEB_PROVIDER_ID || '').trim();
const REPOSITORY_ID = (process.env.TIMEWEB_REPOSITORY_ID || '').trim();

function redact(value) {
  let result = String(value == null ? '' : value);
  if (TOKEN) result = result.split(TOKEN).join('[REDACTED]');
  return result;
}

function fail(message) {
  console.error(`\nОшибка: ${redact(message)}`);
}

function domainNames(app) {
  return (Array.isArray(app?.domains) ? app.domains : [])
    .map(domain => typeof domain === 'string' ? domain : domain?.fqdn)
    .filter(Boolean);
}

function listFrom(payload, key) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.[key])) return payload[key];
  if (Array.isArray(payload?.data?.[key])) return payload.data[key];
  return [];
}

async function api(method, pathname, { query, body } = {}) {
  const url = new URL(`${API_BASE}${pathname}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
  }
  const headers = { Accept: 'application/json', Authorization: `Bearer ${TOKEN}` };
  const init = { method, headers, signal: AbortSignal.timeout(30000) };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new Error(`Timeweb API недоступен: ${error.name}: ${error.message}`);
  }
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    // Текст ошибки может быть не-JSON; ниже используем его безопасный фрагмент.
  }
  if (!response.ok) {
    let detail = payload?.message ?? payload?.error_code ?? payload?.error ?? response.statusText ?? text.slice(0, 300);
    if (Array.isArray(detail)) detail = detail.join('; ');
    const requestId = payload?.response_id ? ` (response_id: ${payload.response_id})` : '';
    throw new Error(`Timeweb API ${method} ${pathname} → HTTP ${response.status}: ${detail}${requestId}`);
  }
  return payload;
}

function pickProject(projects) {
  if (PROJECT_ID) {
    const explicit = projects.find(project => String(project.id) === PROJECT_ID || String(project.name) === PROJECT_ID);
    if (!explicit) throw new Error(`Проект из TIMEWEB_PROJECT_ID=${PROJECT_ID} не найден среди доступных: ${projects.map(p => `${p.id} (${p.name})`).join(', ')}`);
    return explicit;
  }
  const chosen = projects.find(project => project.is_default === true)
    || projects.find(project => /общий|default/i.test(String(project.name)))
    || projects[0];
  if (!chosen) throw new Error('В аккаунте Timeweb Cloud нет ни одного проекта. Создайте проект в панели управления.');
  return chosen;
}

async function getAllApps() {
  const apps = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const payload = await api('GET', '/api/v1/apps', { query: { limit: 100, offset } });
    const batch = listFrom(payload, 'apps');
    apps.push(...batch);
    const total = Number(payload?.meta?.total);
    if (batch.length === 0 || batch.length < 100 || (Number.isFinite(total) && apps.length >= total)) break;
  }
  return apps;
}

async function findRepository() {
  const providersPayload = await api('GET', '/api/v1/vcs-provider');
  let providers = listFrom(providersPayload, 'providers');
  if (PROVIDER_ID) providers = providers.filter(provider => String(provider.provider_id) === PROVIDER_ID || String(provider.id) === PROVIDER_ID);
  if (!providers.length) {
    throw new Error('В аккаунте не найден подключённый провайдер GitHub/GitLab/Bitbucket. Подключите его в App Platform → Добавить аккаунт.');
  }

  for (const provider of providers) {
    const providerId = provider.provider_id ?? provider.id;
    if (!providerId) continue;
    const repositoriesPayload = await api('GET', `/api/v1/vcs-provider/${encodeURIComponent(providerId)}`);
    const repositories = listFrom(repositoriesPayload, 'repositories');
    const repository = repositories.find(repo => {
      if (REPOSITORY_ID) return String(repo.id) === REPOSITORY_ID;
      const fullName = String(repo.full_name || repo.name || '').toLowerCase();
      return fullName === REPO_FULL_NAME || fullName.endsWith(`/${REPO_FULL_NAME}`);
    });
    if (repository) return { provider, repository, repositories };
  }
  throw new Error(`Репозиторий ${REPO_FULL_NAME} не найден среди подключённых VCS-провайдеров. Подключите его в Timeweb Cloud → App Platform → Добавить аккаунт.`);
}

function presetPrice(preset) {
  const price = Number(preset.price ?? preset.cost);
  return Number.isFinite(price) ? price : Infinity;
}

function presetMoscow(preset) {
  const location = String(preset.location || preset.location_name || '').toLowerCase();
  const description = String(preset.description_short || preset.description || '');
  // По документации Timeweb Cloud локация ru-3 — это Москва (MSK-1);
  // ru-1 — Санкт-Петербург. В названии тарифа также бывает MSK.
  return location === 'ru-3' || /москв/i.test(location) || /(^|[^a-z])(msk|moscow)([^a-z]|$)|москв/i.test(description);
}

function pickPreset(presets) {
  if (!presets.length) throw new Error('API не вернул доступные тарифы frontend_presets.');
  if (PRESET_ID) {
    const explicit = presets.find(preset => String(preset.id) === PRESET_ID);
    if (!explicit) {
      throw new Error(`Тариф TIMEWEB_PRESET_ID=${PRESET_ID} не найден. Доступные id: ${presets.map(p => p.id).join(', ')}`);
    }
    return explicit;
  }
  const moscow = presets.filter(presetMoscow);
  const pool = moscow.length ? moscow : presets;
  return [...pool].sort((a, b) => presetPrice(a) - presetPrice(b) || Number(b.disk || 0) - Number(a.disk || 0))[0];
}

function printPresets(presets, selectedId) {
  console.log('\nДоступные frontend-тарифы (id, цена, диск, локация):');
  for (const preset of presets) {
    const mark = String(preset.id) === String(selectedId) ? ' ← выбран' : '';
    const details = preset.description_short || preset.description || '';
    console.log(`  ${preset.id} | ${presetPrice(preset)} ₽/мес | ${preset.disk ?? '?'} МБ | ${preset.location ?? '?'} | ${details}${mark}`);
  }
}

function printContext(context) {
  const { project, provider, repository, branch, commit, preset, presets, apps, existingApp } = context;
  console.log(`API: ${API_BASE}`);
  console.log(`Проект: ${project.name} (id ${project.id})`);
  console.log(`VCS: ${provider.provider_type ?? provider.provider ?? provider.type ?? 'provider'} / ${provider.login ?? '—'} (provider_id ${provider.provider_id ?? provider.id})`);
  console.log(`Репозиторий: ${repository.full_name || repository.name} (id ${repository.id})`);
  console.log(`Ветка: ${branch}`);
  console.log(`Последний коммит: ${commit.sha}`);
  console.log(`  ${commit.message || '(без сообщения)'}`);
  printPresets(presets, preset.id);
  if (existingApp) {
    console.log(`\nВНИМАНИЕ: приложение «${APP_NAME}» уже существует: id ${existingApp.id}, status ${existingApp.status ?? '—'}.`);
    console.log('Команда create не будет создавать дубликат. Измените TIMEWEB_APP_NAME или проверьте приложение в панели.');
  }
  const otherNamed = apps.filter(app => app.id !== existingApp?.id && String(app.name) === APP_NAME);
  if (otherNamed.length) console.log(`Найдено приложений с именем ${APP_NAME}: ${otherNamed.length}.`);
}

function buildPayload(context) {
  const payload = {
    type: 'frontend',
    provider_id: context.provider.provider_id ?? context.provider.id,
    repository_id: context.repository.id,
    branch_name: context.branch,
    commit_sha: context.commit.sha,
    build_cmd: '',
    is_auto_deploy: true,
    name: APP_NAME,
    comment: COMMENT,
    preset_id: context.preset.id,
    language: 'javascript',
    framework: 'static-nobuild',
    index_dir: '/',
    build_entry_path: '',
    envs: {},
  };
  if (context.project?.id != null) payload.project_id = context.project.id;
  return payload;
}

async function resolveContext() {
  if (!fs.existsSync(path.join(ROOT, 'index.html')) || !fs.existsSync(path.join(ROOT, 'CardioFocus.html'))) {
    throw new Error('В корне репозитория нужны index.html и CardioFocus.html. Запускайте скрипт из полной копии проекта.');
  }
  const [projectsPayload, apps, providersAndRepo] = await Promise.all([
    api('GET', '/api/v1/projects'),
    getAllApps(),
    findRepository(),
  ]);
  const projects = listFrom(projectsPayload, 'projects');
  const project = pickProject(projects);

  const { provider, repository } = providersAndRepo;
  const providerId = provider.provider_id ?? provider.id;
  const repositoryId = repository.id;

  const branchesPayload = await api('GET', `/api/v1/vcs-provider/${encodeURIComponent(providerId)}/repository/${encodeURIComponent(repositoryId)}`);
  const branchNames = listFrom(branchesPayload, 'branches').map(branch => typeof branch === 'string' ? branch : branch?.name).filter(Boolean);
  if (!branchNames.includes(BRANCH)) {
    throw new Error(`Ветка ${BRANCH} не найдена. Доступные: ${branchNames.join(', ') || '(список пуст)'}`);
  }

  const commitsPayload = await api('GET', `/api/v1/vcs-provider/${encodeURIComponent(providerId)}/repository/${encodeURIComponent(repositoryId)}/branch`, { query: { name: BRANCH } });
  const commits = listFrom(commitsPayload, 'commits').slice();
  if (!commits.length) throw new Error(`В ветке ${BRANCH} не найдено коммитов.`);
  commits.sort((a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0));
  const commit = commits[0];
  if (!commit?.sha) throw new Error('API не вернул SHA последнего коммита.');

  const presetsPayload = await api('GET', '/api/v1/presets/apps');
  const presets = listFrom(presetsPayload, 'frontend_presets');
  const preset = pickPreset(presets);
  const existingApp = apps.find(app => String(app.name || '').toLowerCase() === APP_NAME.toLowerCase()) || null;
  return { project, apps, provider, repository, branch: BRANCH, commit, presets, preset, existingApp };
}

async function commandCheck() {
  const [projectsPayload, apps, providersPayload] = await Promise.all([
    api('GET', '/api/v1/projects'),
    getAllApps(),
    api('GET', '/api/v1/vcs-provider'),
  ]);
  const projects = listFrom(projectsPayload, 'projects');
  const providers = listFrom(providersPayload, 'providers');
  console.log('Ключ принят Timeweb Cloud API.');
  console.log(`Проектов: ${projects.length}; приложений: ${apps.length}; подключённых VCS-провайдеров: ${providers.length}.`);
  for (const project of projects) console.log(`  проект ${project.id}: ${project.name}${project.is_default ? ' (по умолчанию)' : ''}`);
  for (const provider of providers) console.log(`  VCS ${provider.provider_type ?? provider.provider ?? provider.type ?? '—'}: ${provider.login ?? '—'} (${provider.provider_id ?? provider.id})`);
  for (const app of apps) console.log(`  приложение ${app.id}: ${app.name} — ${app.status ?? '—'}`);
  console.log('\nДальше: node scripts/timeweb-deploy.mjs plan');
}

async function commandPlan() {
  const context = await resolveContext();
  printContext(context);
  const payload = buildPayload(context);
  console.log('\nПлан создания приложения (POST /api/v2/apps):');
  console.log(JSON.stringify(payload, null, 2));
  console.log('\nЭто только предварительный просмотр. Ресурсы не создавались.');
  console.log('Если состав и тариф подходят, выполните: node scripts/timeweb-deploy.mjs create --yes');
  if (context.existingApp) console.log('Сейчас create остановится, поскольку приложение с таким именем уже есть.');
}

async function commandCreate(args) {
  if (!args.includes('--yes')) {
    throw new Error('Создание платного ресурса НЕ выполнено: сначала проверьте plan и затем добавьте флаг --yes. Команда: node scripts/timeweb-deploy.mjs create --yes');
  }
  const context = await resolveContext();
  printContext(context);
  if (context.existingApp) {
    throw new Error(`Приложение «${APP_NAME}» уже есть (id ${context.existingApp.id}). Новый ресурс не создан.`);
  }
  const payload = buildPayload(context);
  console.log('\nОтправляю POST /api/v2/apps …');
  const response = await api('POST', '/api/v2/apps', { body: payload });
  const app = response?.app ?? response;
  console.log('Timeweb Cloud принял запрос на создание приложения.');
  console.log(`id: ${app?.id ?? '—'}`);
  console.log(`status: ${app?.status ?? '—'} (создание и первый деплой выполняются асинхронно)`);
  console.log(`домены: ${domainNames(app).join(', ') || '(появятся после деплоя)'}`);
  console.log('Проверьте статус и деплой в Timeweb Cloud → App Platform → ваше приложение.');
  console.log('После появления домена откройте его в браузере и проверьте кнопку «Пример».');
}

async function commandStatus(args) {
  const appId = args.find(arg => !arg.startsWith('--')) || process.env.TIMEWEB_APP_ID;
  if (!appId) throw new Error('Укажите id приложения: node scripts/timeweb-deploy.mjs status <app_id>');
  const response = await api('GET', `/api/v2/apps/${encodeURIComponent(appId)}`);
  const app = response?.app ?? response;
  console.log(`id: ${app?.id ?? appId}`);
  console.log(`name: ${app?.name ?? '—'}`);
  console.log(`status: ${app?.status ?? '—'}`);
  console.log(`домены: ${domainNames(app).join(', ') || '(пока нет)'}`);
}

function printHelp() {
  console.log(`Timeweb Cloud App Platform для CardioFocus

Подготовьте токен в переменной TIMEWEB_CLOUD_TOKEN (или в локальном .env, см. .env.example).
Токен не печатается и не отправляется никуда, кроме https://api.timeweb.cloud.

Команды:
  check           проверить ключ и показать проекты, приложения и VCS-провайдеры (только чтение)
  plan            показать репозиторий, последний коммит, тариф и JSON будущего приложения (только чтение)
  create --yes    создать frontend-приложение и запустить первый деплой (платный ресурс)
  status <app_id> показать статус приложения и его домены
  help            эта справка

Переменные окружения (все необязательные, кроме токена):
  TIMEWEB_CLOUD_TOKEN       API-ключ Timeweb Cloud
  TIMEWEB_PROJECT_ID        проект; иначе будет выбран проект по умолчанию
  TIMEWEB_PRESET_ID         id frontend-тарифа; иначе самый дешёвый тариф в Москве
  TIMEWEB_APP_NAME          имя приложения, по умолчанию Cardiofocus
  TIMEWEB_REPO_FULL_NAME    по умолчанию evgenyleontev/cardiofocus
  TIMEWEB_BRANCH            по умолчанию main
  TIMEWEB_PROVIDER_ID       id VCS-провайдера (обычно не нужен)
  TIMEWEB_REPOSITORY_ID     id репозитория (обычно не нужен)

Подробная инструкция: TIMEWEB_DEPLOY.md`);
}

async function main() {
  const [command = 'help', ...args] = process.argv.slice(2);
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return 0;
  }
  if (!TOKEN) {
    console.error('Не найден API-ключ. Задайте TIMEWEB_CLOUD_TOKEN в окружении или в локальном .env (см. .env.example).');
    console.error('Не вставляйте ключ в чат и не коммитьте .env.');
    return 2;
  }
  switch (command) {
    case 'check':
      await commandCheck();
      return 0;
    case 'plan':
      await commandPlan();
      return 0;
    case 'create':
      await commandCreate(args);
      return 0;
    case 'status':
      await commandStatus(args);
      return 0;
    default:
      printHelp();
      return 2;
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  fail(error?.message || error);
  process.exitCode = 1;
}
