import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { stubCdp } from './cdp-stub.mjs';
import { sandbox, wasm } from './helpers.mjs';
import { seven } from './kernel-oauth-harness.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const redirect = 'http://127.0.0.1:43819/callback';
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
capture = { at = "request", from = "query", param = "code" }
timeout = "2s"
`;

function stopped(res, started, browser) {
  const took = Date.now() - started;
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stderr, /timed out waiting for sign-in/);
  assert.ok(took < 15000, `took ${took} ms`);
  assert.match(browser.log(), /"method":"Page\.navigate"/);
}

test('a sign-in timeout ends jerk when the browser stops answering', async () => {
  const sb = sandbox();
  sb.writeUser(provider);
  const browser = await stubCdp({ silent: true });
  try {
    const started = Date.now();
    const res = await sb.jerkAsync(['demo', 'create', '--force', '--cdp', browser.wsUrl], {
      SLICC_JERK_STORE: 'file',
    });
    stopped(res, started, browser);
  } finally {
    await browser.close();
  }
});

test('a kernel sign-in timeout ends jerk when the browser stops answering', {
  skip,
  timeout: 30000,
}, async () => {
  const browser = await stubCdp({ silent: true });
  const { kernel, run, seals } = await seven('intercept', { config: provider, browser });
  try {
    const started = Date.now();
    const res = await run('create');
    stopped(res, started, browser);
    assert.equal(seals.length, 0);
  } finally {
    kernel.terminate();
    await browser.close();
  }
});

test('a kernel CLI login says it timed out when the browser stops answering', {
  skip,
  timeout: 30000,
}, async () => {
  const browser = await stubCdp({ silent: true });
  const authorize = 'https://login.example.test/start?request=abc';
  const { kernel, run } = await seven(null, {
    config: `[providers.example]
requires = "account-tool"
env = ["EXAMPLE_TOKEN"]
get = { run = ["account-tool", "token"], parse = "text" }
create = { run = ["account-tool", "native-login"], interactive = true }
[providers.example.kernel_login]
args = ["login"]
authorize_prefix = "https://login.example.test/start"
timeout = "2s"
mode = "redirect"
redirect_uri = "${redirect}"
`,
    browser,
    provider: 'example',
    providerCli: 'account-tool',
    providerScript: `export default async function(ctx) {
      await ctx.write(1, '${authorize}\\n');
      await new Response(ctx.stdin).text();
      return 0;
    }`,
  });
  try {
    const started = Date.now();
    const res = await run('create');
    stopped(res, started, browser);
    assert.match(res.stderr, /could not complete the account-tool browser sign-in/);
  } finally {
    kernel.terminate();
    await browser.close();
  }
});
