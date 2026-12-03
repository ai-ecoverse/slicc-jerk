import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { stubCdp } from './cdp-stub.mjs';
import { sandbox, wasm } from './helpers.mjs';
import { seven } from './kernel-oauth-harness.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const authorize = 'https://login.example.test/start?request=abc';
const callback = 'http://127.0.0.1:3333/return';
const redirect = `${callback}?state=x%2By&code=private-fixture`;
const definition = `[providers.example]
requires = "account-tool"
env = ["EXAMPLE_TOKEN"]
params = { profile = "default" }
get = { run = ["account-tool", "token"], parse = "text" }
create = { run = ["account-tool", "native-login"], interactive = true }
[providers.example.kernel_login]
args = ["login", "--user", "{name}", "--profile", "{profile}"]
authorize_prefix = "https://login.example.test/start"
timeout = "5s"
`;

for (const mode of ['device', 'redirect']) {
  test(`an explicit TOML provider drives ${mode} login in seven`, { skip }, async () => {
    const browser = await stubCdp({
      paused: mode === 'device' ? [] : [{ request: { method: 'GET', url: redirect, headers: {} } }],
    });
    const config = `${definition}mode = "${mode}"\n${mode === 'redirect' ? `redirect_uri = "${callback}"` : ''}`;
    const { kernel, requests, posts, run } = await seven(null, {
      config,
      browser,
      provider: 'example',
      providerCli: 'account-tool',
      providerScript: `export default async function(ctx) {
        if (ctx.argv.slice(1).join(' ') !== 'login --user alice --profile work') return 41;
        await ctx.write(1, 'Authorize here:\\n  ${authorize}\\n');
        const input = await new Response(ctx.stdin).text();
        if (input !== ${JSON.stringify(mode === 'redirect' ? `${redirect}\n` : '')}) return 42;
        await ctx.write(1, 'CLI finished\\n');
        return 0;
      }`,
    });
    try {
      const res = await run('create', '--name', 'alice', '-p', 'profile=work');
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /CLI finished/);
      assert.doesNotMatch(res.stdout + res.stderr, /private-fixture/);
      assert.deepEqual(requests, []);
      assert.deepEqual(posts, []);
      assert.ok(browser.log().includes(authorize));
      assert.match(browser.log(), /Target.closeTarget/);
      assert.equal(browser.log().includes('Fetch.fulfillRequest'), mode === 'redirect');
    } finally {
      kernel.terminate();
      await browser.close();
    }
  });
}

test('a device login closes its own tab when the configured wait expires', { skip }, async () => {
  const browser = await stubCdp({});
  const { kernel, run } = await seven(null, {
    config: `${definition.replace('"5s"', '"200ms"')}mode = "device"`,
    browser,
    provider: 'example',
    providerCli: 'account-tool',
    providerScript: `export default async function(ctx) {
      await ctx.write(1, '${authorize}\\n');
      await ctx.write(1, 'Enter the fixture code in your browser.\\n');
      await new Promise(resolve => setTimeout(resolve, 7000));
      return 0;
    }`,
  });
  try {
    const res = await run('create');
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stdout, /Enter the fixture code/);
    assert.match(res.stderr, /login timed out/);
    assert.match(browser.log(), /Target.closeTarget/);
  } finally {
    kernel.terminate();
    await browser.close();
  }
});

test('config check rejects ambiguous or unsafe kernel login configurations before running the CLI', () => {
  const sb = sandbox();
  const check = (toml, message) => {
    sb.writeUser(toml);
    const res = sb.jerk(['config', 'check']);
    assert.equal(res.status, 2, res.stdout);
    assert.match(res.stderr, message);
  };
  const device = `${definition}mode = "device"\n`;
  check(device.replace('requires = "account-tool"', ''), /kernel_login needs a CLI provider/);
  check(device.replace('{profile}', '{unknown}'), /kernel_login.args: unknown placeholder/);
  check(
    device.replace('https://login.example.test/start', 'https://login.example.test'),
    /authorize_prefix/
  );
  check(device.replace('5s', '0s'), /kernel_login.timeout/);
  check(`${device}redirect_uri = "${callback}"`, /not used in device mode/);
  check(`${definition}mode = "redirect"`, /exact loopback callback/);
  check(
    `${definition}mode = "redirect"\nredirect_uri = "https://elsewhere.example.test/"`,
    /exact loopback callback/
  );
  assert.deepEqual(sb.calls(), []);
});
