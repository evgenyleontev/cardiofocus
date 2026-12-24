import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'timeweb-deploy.mjs');
const FAKE_TOKEN = 'test-token-should-never-appear-in-output';
const COMPUTED_COMMIT = 'c0ffee7777777777777777777777777777777777';

let server;
let baseUrl;
let state;

function resetState() {
  state = { requests: [], posts: [], apps: [] };
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function handler(req, res) {
  const url = new URL(req.url, baseUrl);
  let body = '';
  for await (const chunk of req) body += chunk;
  if (body && req.method === 'POST') {
    try {
      state.posts.push(JSON.parse(body));
    } catch {
      state.posts.push(body);
    }
  }
  state.requests.push({ method: req.method, path: url.pathname, search: url.search, authorization: req.headers.authorization || '' });

  if (req.method === 'GET' && url.pathname === '/api/v1/projects') {
    return send(res, 200, { projects: [{ id: 77, name: 'Общий проект', is_default: true }], meta: { total: 1 } });
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/apps') {
    return send(res, 200, { apps: state.apps, meta: { total: state.apps.length } });
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/vcs-provider') {
    return send(res, 200, { providers: [{ provider_id: 'prov-1', login: 'evgenyleontev', provider: 'github' }] });
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/vcs-provider/prov-1') {
    return send(res, 200, { repositories: [{ id: 'repo-1', name: 'cardiofocus', full_name: 'evgenyleontev/cardiofocus', url: 'https://github.com/evgenyleontev/cardiofocus' }] });
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/vcs-provider/prov-1/repository/repo-1') {
    return send(res, 200, { branches: [{ name: 'main' }, { name: 'old-branch' }] });
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/vcs-provider/prov-1/repository/repo-1/branch') {
    if (url.searchParams.get('name') !== 'main') return send(res, 404, { message: 'branch not found' });
    return send(res, 200, {
      commits: [
        { sha: 'a'.repeat(40), created_at: '2026-12-24T10:00:00Z', message: 'старый коммит' },
        { sha: COMPUTED_COMMIT, created_at: '2026-12-24T17:00:00Z', message: 'feat: add root index redirect for static hosting' },
      ],
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/v1/presets/apps') {
    return send(res, 200, {
      frontend_presets: [
        { id: 101, location: 'ru-3', price: 1, disk: 2048, description_short: 'Frontend app request preset MSK' },
        { id: 102, location: 'ru-3', price: 2, disk: 4096, description_short: 'Frontend app request preset MSK' },
        { id: 103, location: 'ru-1', price: 0, disk: 1024, description_short: 'Frontend app request preset' },
      ],
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/v2/apps') {
    const submitted = state.posts.at(-1);
    const app = { id: 555, name: submitted.name, status: 'new', domains: [] };
    state.apps.push(app);
    return send(res, 201, { app, response_id: 'test-response-id' });
  }
  if (req.method === 'GET' && url.pathname === '/api/v2/apps/555') {
    return send(res, 200, { app: { id: 555, name: 'Cardiofocus', status: 'success', domains: [{ fqdn: 'cardiofocus-555.twc1.net', is_technical: true }] } });
  }
  return send(res, 404, { message: 'not found' });
}

before(async () => {
  resetState();
  server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

beforeEach(resetState);

function run(args, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      env: {
        ...process.env,
        TIMEWEB_API_BASE: baseUrl,
        TIMEWEB_CLOUD_TOKEN: FAKE_TOKEN,
        TIMEWEB_TOKEN: '',
        TIMEWEB_PROJECT_ID: '',
        TIMEWEB_PRESET_ID: '',
        TIMEWEB_APP_NAME: 'Cardiofocus',
        TIMEWEB_REPO_FULL_NAME: 'evgenyleontev/cardiofocus',
        TIMEWEB_BRANCH: 'main',
        TIMEWEB_PROVIDER_ID: '',
        TIMEWEB_REPOSITORY_ID: '',
        ...envOverrides,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

function assertNoToken(result) {
  assert.ok(!result.stdout.includes(FAKE_TOKEN), 'токен не должен попадать в stdout');
  assert.ok(!result.stderr.includes(FAKE_TOKEN), 'токен не должен попадать в stderr');
}

test('check: проверяет токен, показывает проекты и провайдеров, ничего не меняет', async () => {
  const result = await run(['check']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Ключ принят Timeweb Cloud API/);
  assert.match(result.stdout, /Проектов: 1; приложений: 0; подключённых VCS-провайдеров: 1/);
  assert.match(result.stdout, /github: evgenyleontev/);
  assert.equal(state.posts.length, 0);
  assert.ok(state.requests.every(request => request.authorization === `Bearer ${FAKE_TOKEN}`));
  assertNoToken(result);
});

test('plan: выбирает свежий коммит, дешёвый тариф Москвы и не создаёт приложение', async () => {
  const result = await run(['plan']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(COMPUTED_COMMIT));
  assert.match(result.stdout, /101 \| 1 ₽\/мес \| 2048 МБ \| ru-3 \| Frontend app request preset MSK ← выбран/);
  assert.match(result.stdout, /"framework": "static-nobuild"/);
  assert.match(result.stdout, /"language": "javascript"/);
  assert.match(result.stdout, /"index_dir": "\/"/);
  assert.match(result.stdout, /"build_cmd": ""/);
  assert.match(result.stdout, /Ресурсы не создавались/);
  assert.equal(state.posts.length, 0);
  assertNoToken(result);
});

test('create без --yes останавливается и ничего не отправляет', async () => {
  const result = await run(['create']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /НЕ выполнено/);
  assert.equal(state.posts.length, 0);
  assertNoToken(result);
});

test('create --yes отправляет корректный POST /api/v2/apps для HTML/CSS/JS', async () => {
  const result = await run(['create', '--yes']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(state.posts.length, 1);
  assert.deepEqual(state.posts[0], {
    type: 'frontend',
    provider_id: 'prov-1',
    repository_id: 'repo-1',
    branch_name: 'main',
    commit_sha: COMPUTED_COMMIT,
    build_cmd: '',
    is_auto_deploy: true,
    name: 'Cardiofocus',
    comment: 'Учебный проект CardioFocus - кардиопрофиль и дневник давления',
    preset_id: 101,
    language: 'javascript',
    framework: 'static-nobuild',
    index_dir: '/',
    build_entry_path: '',
    envs: {},
    project_id: 77,
  });
  assert.match(result.stdout, /Timeweb Cloud принял запрос на создание приложения/);
  assert.match(result.stdout, /id: 555/);
  assert.match(result.stdout, /status: new/);
  assertNoToken(result);
});

test('повторный create не создаёт дубликат приложения с тем же именем', async () => {
  state.apps.push({ id: 999, name: 'Cardiofocus', status: 'success', domains: ['old.example'] });
  const result = await run(['create', '--yes']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /уже есть/);
  assert.equal(state.posts.length, 0);
  assertNoToken(result);
});

test('status показывает состояние и домены приложения', async () => {
  const result = await run(['status', '555']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /name: Cardiofocus/);
  assert.match(result.stdout, /status: success/);
  assert.match(result.stdout, /cardiofocus-555\.twc1\.net/);
  assert.equal(state.posts.length, 0);
  assertNoToken(result);
});

test('без токена скрипт завершается с понятной ошибкой до сетевых запросов', async () => {
  const result = await run(['check'], { TIMEWEB_CLOUD_TOKEN: '', TIMEWEB_TOKEN: '' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Не найден API-ключ/);
  assert.match(result.stderr, /не вставляйте ключ в чат/i);
  assert.equal(state.requests.length, 0);
});
