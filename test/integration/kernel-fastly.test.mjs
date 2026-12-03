import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { stubCdp } from './cdp-stub.mjs';
import { wasm } from './helpers.mjs';
import { fake, placeholder, seven } from './kernel-oauth-harness.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const authorize =
  'https://accounts.fastly.com/authorize?response_type=code&code_challenge=from-cli&state=s%2B1';
const callback = 'http://localhost:8080/callback';
const redirect = `${callback}?state=s%2B1&code=private-fixture%2Fcode`;
const provider = { provider: 'fastly', providerCli: 'fastly', config: '' };

for (const [name, status] of [
  ['sso', 0],
  ['work', 37],
]) {
  test(`seven passes the full redirect privately to the ${name} Fastly login (exit ${status})`, {
    skip,
  }, async () => {
    const browser = await stubCdp({
      paused: [
        { request: { method: 'GET', url: `${callback}-other?code=wrong`, headers: {} } },
        { request: { method: 'GET', url: redirect, headers: {} } },
      ],
    });
    const providerScript = `export default async function(ctx) {
      if (ctx.argv.slice(1).join(' ') === 'profile token --quiet') {
        await ctx.write(1, await ctx.fs.readFile('/tmp/sso-result')); return 0;
      }
      if (ctx.argv.slice(1).join(' ') !== 'auth login --sso --token ${name}' || ctx.env.FASTLY_API_TOKEN || ctx.env.FASTLY_DEBUG_MODE) return 41;
      await ctx.write(2, 'starting SSO\\n');
      await ctx.write(1, 'Open the following URL in your web browser:\\n  https://accounts.fastly.com.invalid/ignored\\n');
      await ctx.write(1, '    ${authorize.slice(0, 18)}');
      await ctx.write(1, '${authorize.slice(18)}  \\r\\nRedirect URL or code: ');
      const input = await new Response(ctx.stdin).text();
      if (input !== ${JSON.stringify(`${redirect}\n`)}) return 42;
      await ctx.fs.writeFile('/tmp/sso-result', '${fake}');
      await ctx.write(1, 'login finished\\n');
      return ${status};
    }`;
    const { kernel, requests, posts, seals } = await seven(null, {
      ...provider,
      browser,
      providerScript,
    });
    try {
      const args = name === 'sso' ? [] : ['--name', name, '--cdp', '9222'];
      const res = await kernel.run(['jerk', 'fastly', 'create', ...args], {
        env: { FASTLY_API_TOKEN: 'fake-env-must-not-pass', FASTLY_DEBUG_MODE: 'true' },
      });
      assert.equal(res.status, status, res.stderr);
      assert.doesNotMatch(res.stdout + res.stderr, /private-fixture|fnox_proxy_/);
      assert.match(res.stdout, /Open the following URL/);
      assert.match(res.stdout, /Redirect URL or code: login finished/);
      assert.match(res.stderr, /starting SSO/);
      assert.deepEqual(requests, []);
      assert.deepEqual(posts, []);
      const commands = browser
        .log()
        .split('\n')
        .filter((s) => s.startsWith('>> '))
        .map((s) => JSON.parse(s.slice(3)));
      const params = (method) => commands.find((c) => c.method === method)?.params;
      assert.equal(params('Target.createTarget').url, 'about:blank');
      assert.equal(params('Page.navigate').url, authorize);
      assert.ok(
        commands.some(
          (c) =>
            c.method === 'Fetch.enable' &&
            c.params.patterns.some((p) => p.urlPattern === `${callback}*`)
        )
      );
      assert.equal(params('Fetch.failRequest').requestId, 'REQ1');
      const signedIn = params('Fetch.fulfillRequest');
      assert.equal(signedIn.requestId, 'REQ2');
      assert.match(Buffer.from(signedIn.body, 'base64').toString(), /signed in/i);
      assert.equal(params('Target.closeTarget').targetId, 'T1');
      if (status === 0) {
        const get = await kernel.run(['jerk', 'fastly', 'get']);
        assert.equal(get.status, 0, get.stderr);
        assert.equal(get.stdout, `${placeholder}\n`);
        assert.equal(seals[0].name, 'FASTLY_API_TOKEN');
        assert.equal(seals[0].value, fake);
      }
    } finally {
      kernel.terminate();
      await browser.close();
    }
  });
}

test('a CLI waiting on stdin without printing an authorization URL is stopped', {
  skip,
  timeout: 45000,
}, async (t) => {
  const { kernel, run } = await seven(null, {
    ...provider,
    providerScript: `export default async function(ctx) {
    await ctx.write(1, 'waiting for input\\n');
    await ctx.read(0, 1);
    return 0;
  }`,
  });
  t.after(() => kernel.terminate());
  const res = await run('create');
  assert.notEqual(res.status, 0);
  assert.match(res.stdout, /waiting for input/);
  assert.match(res.stderr, /authorization URL.*@ai-ecoverse\/wasi-fastly 17\.2\.0-2/);
});

test('a wasi-fastly that refuses SSO keeps its diagnostic and gets the minimum version hint', {
  skip,
}, async () => {
  const { kernel, run, requests } = await seven(null, {
    ...provider,
    providerScript: `export default async function(ctx) {
    await ctx.write(2, 'SSO unavailable on wasip1\\n'); return 29;
  }`,
  });
  try {
    const res = await run('create');
    assert.equal(res.status, 29, res.stderr);
    assert.match(res.stderr, /SSO unavailable on wasip1/);
    assert.match(res.stderr, /authorization URL.*@ai-ecoverse\/wasi-fastly 17\.2\.0-2/);
    assert.deepEqual(requests, []);
  } finally {
    kernel.terminate();
  }
});
