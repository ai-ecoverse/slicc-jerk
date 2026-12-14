import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { stubCdp } from './cdp-stub.mjs';
import { sandbox } from './helpers.mjs';
import { ack, pages, TOKEN } from './sign-in-pages.mjs';

const KEY =
  'eyJhbGciOiJub25lIn0.eyJqdGkiOiJ0ZXN0LWp0aS0xIiwiZXhwIjo5OTk5OTk5OTk5LCJzdWIiOiJvcmcvc2l0ZSJ9.';
const JTI = 'test-jti-1';
const LEAK = 'LEAKY-AEM-OUTPUT';

function aemExt(
  sb,
  { create = true, keys = [{ id: JTI, description: 'jerk', roles: ['admin'] }] } = {}
) {
  sb.script(
    'aem-ext',
    `if (args[0] === 'auth' && args[1] === 'key' && args[2] === 'create') {
  if (!args.includes('--json') || !args.includes('--register')) { process.stderr.write('bad create flags\\n'); process.exit(1); }
  const org = args[args.indexOf('--org') + 1];
  const site = args[args.indexOf('--site') + 1];
  if (!org || !site) { process.stderr.write('missing org/site\\n'); process.exit(1); }
  process.stdout.write(JSON.stringify({
    id: ${JSON.stringify(JTI)},
    subject: org + '/' + site,
    description: 'jerk',
    roles: ['admin'],
    value: ${JSON.stringify(create ? KEY : '')},
    registered: true,
  }));
  process.exit(${create ? 0 : 1});
}
if (args[0] === 'auth' && args[1] === 'key' && args[2] === 'list') {
  process.stdout.write(JSON.stringify({
    org: args[args.indexOf('--org') + 1],
    site: args[args.indexOf('--site') + 1],
    registeredIds: [${JSON.stringify(JTI)}],
    keys: ${JSON.stringify(keys)},
  }));
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'key' && args[2] === 'delete') {
  if (!args.includes('--confirm')) { process.stderr.write('need --confirm\\n'); process.exit(1); }
  process.exit(0);
}
process.stdout.write(${JSON.stringify(`${LEAK}\n`)});
process.exit(1);`
  );
}

test('without aem-ext, create still needs org and site for oauth', () => {
  const sb = sandbox();
  const missing = sb.jerk(['aem', 'create']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /-p org=/);
  assert.doesNotMatch(missing.stdout + missing.stderr, new RegExp(LEAK));
});

test('with aem-ext, create mints a key, list shows it, drop revokes by id', () => {
  const sb = sandbox();
  aemExt(sb);
  const created = sb.jerk(['aem', 'create', '--reveal', '-p', 'org=acme', '-p', 'site=www']);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(created.stdout, `${KEY}\n`);
  assert.match(created.stderr, /created token test-jti-1/);
  assert.doesNotMatch(created.stdout + created.stderr, new RegExp(LEAK));

  const listed = sb.jerk(['aem', 'list', '--json', '-p', 'org=acme', '-p', 'site=www']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout), {
    items: [{ id: JTI, description: 'jerk', roles: ['admin'] }],
  });

  const dropped = sb.jerk(['aem', 'drop', JTI, '--yes', '-p', 'org=acme', '-p', 'site=www']);
  assert.equal(dropped.status, 0, dropped.stderr);
  assert.equal(dropped.stdout, 'aem: dropped\n');

  const runs = sb
    .calls()
    .filter((c) => c.name === 'aem-ext')
    .map((c) => c.args.slice(0, 3));
  assert.deepEqual(runs, [
    ['auth', 'key', 'create'],
    ['auth', 'key', 'list'],
    ['auth', 'key', 'delete'],
  ]);
  const del = sb.calls().find((c) => c.args[2] === 'delete');
  assert.ok(del.args.includes('--confirm'));
  assert.ok(del.args.includes(JTI));
});

test('env AEM_TOKEN wins for get even when aem-ext is present', () => {
  const sb = sandbox();
  aemExt(sb);
  const res = sb.jerk(['aem', 'get', '--json'], { AEM_TOKEN: 'aemenvtokenvalue1234567' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).source, 'env');
  assert.equal(sb.calls().length, 0);
});

test('list --json shows aem-ext then oauth in the chain', () => {
  const sb = sandbox();
  const entry = JSON.parse(sb.jerk(['list', '--json']).stdout).find((p) => p.provider === 'aem');
  assert.deepEqual(entry.steps, [{ cli: 'aem-ext', found: false }, { oauth: true }]);
  assert.deepEqual(entry.env, ['AEM_TOKEN', 'AEM_API_KEY']);
  const listed = sb.jerk(['list']);
  assert.match(listed.stdout, /\naem\s.*\saem-ext \(missing\), oauth\n/);
});

test('config show aem keeps oauth capture and shows the aem-ext create step', () => {
  const sb = sandbox();
  const shown = sb.jerk(['config', 'show', 'aem']);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /\[\[providers\.aem\.create\]\]/);
  assert.match(shown.stdout, /requires = "aem-ext"/);
  assert.match(shown.stdout, /from = "body"/);
  assert.match(shown.stdout, /param = "authToken"/);
});

test('oauth create registers a localhost redirect, which aem-cli requires', {
  skip: process.platform === 'win32' && 'the system browser is rundll32',
}, async () => {
  const sb = sandbox();
  const seen = join(sb.dir, 'authorize-url');
  const ack = join(sb.dir, 'ack.js');
  writeFileSync(
    ack,
    `const u = new URL(process.argv[2]);
require('node:fs').writeFileSync(${JSON.stringify(seen)}, u.href);
const back = new URL(u.searchParams.get('redirect_uri'));
const body = JSON.stringify({ state: u.searchParams.get('state'), siteToken: 'hlxtst_FAKE', authToken: ${JSON.stringify(KEY)} });
const req = require('node:http').request({ host: '127.0.0.1', port: Number(back.port), path: back.pathname, method: 'POST', headers: { Host: back.host, Origin: 'https://admin.hlx.page', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } });
req.on('error', () => {});
req.end(body);`
  );
  const browser = `require('node:child_process').spawn(process.execPath, [${JSON.stringify(ack)}, args[0]], { detached: true, stdio: 'ignore' }).unref();`;
  sb.script('open', browser);
  sb.script('xdg-open', browser);
  const env = { SLICC_JERK_STORE: 'file' };
  const created = await sb.jerkAsync(['aem', 'create', '-p', 'org=acme', '-p', 'site=www'], env);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(created.stdout, 'aem: signed in\n');
  const authorize = new URL(readFileSync(seen, 'utf8'));
  assert.equal(authorize.origin + authorize.pathname, 'https://admin.hlx.page/login/acme/www/main');
  assert.equal(authorize.searchParams.get('client_id'), 'aem-cli');
  const redirect = new URL(authorize.searchParams.get('redirect_uri'));
  assert.equal(redirect.hostname, 'localhost');
  assert.equal(redirect.pathname, '/.aem/cli/login/ack');
  const got = await sb.jerkAsync(['aem', 'get', '--reveal'], env);
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.stdout, `${KEY}\n`);
  assert.doesNotMatch(created.stdout + created.stderr, /hlxtst_FAKE/);
});

test('aem tokens reach both admin.hlx.page and api.aem.live through the fnox proxy', () => {
  const sb = sandbox();
  const shown = sb.jerk(['config', 'fnox', '--proxy', 'aem']);
  assert.equal(shown.status, 0, shown.stderr);
  for (const domain of ['api.aem.live', 'admin.hlx.page']) {
    assert.match(
      shown.stdout,
      new RegExp(
        `secret = "AEM_TOKEN"\\ndomain = "${domain.replaceAll('.', '\\.')}"\\nheader = "authorization"`
      )
    );
  }
});

function relay(sb, cdp) {
  sb.script(
    'slicc',
    `if (args.join(' ') === 'tray --json') console.log(JSON.stringify([{mode:'cdp', state:'connected', cdp:{port:${new URL(cdp.wsUrl).port}}}]));`
  );
}

for (const [name, status] of [
  ['an error page', 401],
  ["the browser's own error page", 503],
]) {
  test(`oauth create stops at once when the sign-in tab ends on ${name}`, {
    timeout: 30000,
  }, async () => {
    const sb = sandbox();
    let state;
    const cdp = await stubCdp({
      navigated: (authorize) => {
        state = new URL(authorize).searchParams.get('state');
        return pages[name](authorize);
      },
    });
    after(() => cdp.close());
    relay(sb, cdp);
    const env = { SLICC_JERK_STORE: 'file', SLICC_CDP_URL: cdp.wsUrl };
    const started = Date.now();
    const res = await sb.jerkAsync(['aem', 'create', '-p', 'org=acme', '-p', 'site=www'], env);
    assert.ok(Date.now() - started < 20000);
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /callback via CDP/);
    assert.match(
      res.stderr,
      new RegExp(`\\njerk: aem: the sign-in page on admin\\.hlx\\.page answered HTTP ${status}\\n$`)
    );
    assert.ok(state);
    assert.doesNotMatch(res.stdout + res.stderr, new RegExp(`${state}|/login/acme|redirect_uri`));
    assert.match(cdp.log(), /Target\.closeTarget/);
    const got = sb.jerk(['aem', 'get', '-p', 'org=acme', '-p', 'site=www'], env);
    assert.equal(got.status, 3, got.stderr);
  });
}

for (const name of [
  'a redirect chain',
  'a subresource 404',
  'an identity provider 401',
  'a challenge 403',
  'an error page that navigates on',
]) {
  test(`oauth create keeps waiting through ${name} and takes the callback`, async () => {
    const sb = sandbox();
    const cdp = await stubCdp({ navigated: pages[name], paused: ack, pausedAfter: 3000 });
    after(() => cdp.close());
    relay(sb, cdp);
    const env = { SLICC_JERK_STORE: 'file', SLICC_CDP_URL: cdp.wsUrl };
    const res = await sb.jerkAsync(['aem', 'create', '-p', 'org=acme', '-p', 'site=www'], env);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, 'aem: signed in\n');
    assert.doesNotMatch(res.stderr, /answered HTTP/);
    const got = sb.jerk(['aem', 'get', '--reveal', '-p', 'org=acme', '-p', 'site=www'], env);
    assert.equal(got.status, 0, got.stderr);
    assert.equal(got.stdout, `${TOKEN}\n`);
  });
}
