import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { stubCdp } from './cdp-stub.mjs';
import { sandbox, wasm } from './helpers.mjs';
import { seven } from './kernel-oauth-harness.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const redirect = 'http://127.0.0.1:43819/callback';
const refused = "slicc: refused: seven's own pages and the vault are out of reach";
const provider = `[providers.demo]
env = ["DEMO_TOKEN"]
store = "file"
[providers.demo.oauth]
mode = "intercept"
flow = "pkce"
authorize_url = "https://idp.example.test/authorize?redirect_uri={redirect_uri}&state={state}&code_challenge={code_challenge}"
token_url = "https://idp.example.test/token"
client_id = "fake-client"
redirect_uri = "${redirect}"
capture = { at = "callback", from = "query", param = "code" }
timeout = "5s"
`;
const closed = () => [
  {
    sessionId: undefined,
    method: 'Target.detachedFromTarget',
    params: { sessionId: 'SESS2', targetId: 'T1' },
  },
  { sessionId: undefined, method: 'Target.targetDestroyed', params: { targetId: 'T1' } },
];

async function create(options) {
  const sb = sandbox();
  sb.writeUser(provider);
  const browser = await stubCdp(options);
  try {
    return await sb.jerkAsync(['demo', 'create', '--force', '--cdp', browser.wsUrl], {
      SLICC_JERK_STORE: 'file',
    });
  } finally {
    await browser.close();
  }
}

test('a sign-in tab closed in the browser is reported as closed', async () => {
  const res = await create({
    navigated: closed,
    refuse: (msg) => (msg.method === 'Fetch.disable' ? refused : null),
  });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /\njerk: demo: the sign-in tab was closed or detached\n$/);
  assert.doesNotMatch(res.stderr, /protected origin|refused/);
});

test('a browser refusal keeps its reason', async () => {
  const res = await create({ refuse: (msg) => (msg.method === 'Page.enable' ? refused : null) });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /\njerk: demo: sign-in blocked by browser: slicc: refused: \S/);
  assert.doesNotMatch(res.stderr, /protected origin/);
});

test('a browser error names its URLs without query, fragment or credentials', async () => {
  const res = await create({
    refuse: (msg) =>
      msg.method === 'Target.createTarget'
        ? `${refused}: "http://user:FAKE-secret@idp.example.test/a?state=FAKE-state#FAKE-frag" https://b.example.test/c#FAKE-frag`
        : null,
  });
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stderr, /"http:\/\/idp\.example\.test\/a" https:\/\/b\.example\.test\/c\n$/);
  assert.doesNotMatch(res.stderr, /FAKE-/);
});

test('a browser error keeps a URL query hidden past an apostrophe', async () => {
  const res = await create({
    refuse: (msg) =>
      msg.method === 'Target.createTarget'
        ? `${refused}: https://idp.example.test/a?label=O'Brien&state=FAKE-state 'https://c.example.test/d?code=FAKE-code'`
        : null,
  });
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stderr, /: https:\/\/idp\.example\.test\/a 'https:\/\/c\.example\.test\/d'\n$/);
  assert.doesNotMatch(res.stderr, /FAKE-|Brien/);
});

test('a kernel sign-in tab closed in the browser is reported as closed', { skip }, async () => {
  const browser = await stubCdp({ navigated: closed });
  const { kernel, run, seals } = await seven('intercept', { config: provider, browser });
  try {
    const res = await run('create');
    assert.equal(res.status, 2, res.stderr);
    assert.match(res.stderr, /\njerk: demo: the sign-in tab was closed or detached\n$/);
    assert.equal(seals.length, 0);
  } finally {
    kernel.terminate();
    await browser.close();
  }
});
