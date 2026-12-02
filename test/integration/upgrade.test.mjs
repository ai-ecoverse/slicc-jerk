import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { binary, expectedVersion, sandbox } from './helpers.mjs';

const development = /^0(\.0)*$/.test(expectedVersion) || !/^\d+(\.\d+)*$/.test(expectedVersion);
const os = { darwin: 'darwin', linux: 'linux' }[process.platform];
const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
const asset = `jerk-${os}-${arch}`;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const refusal =
  'releases are fetched over https, or plain http only from 127.0.0.1, ::1 or localhost';
const script = (reported) => Buffer.from(`#!/bin/sh\necho "jerk ${reported}"\n`);
const skip = !os || !arch ? `no release asset for ${process.platform} ${process.arch}` : false;

function fresh() {
  return {
    tag: 'v9.9.9',
    payload: script('9.9.9'),
    sums: null,
    assetUrl: null,
    sumsUrl: null,
    status: 200,
    rateLimited: false,
    noWeb: false,
    downloads: 0,
    requests: [],
  };
}

async function fakeGitHub(t) {
  const state = fresh();
  const server = createServer((req, res) => {
    state.requests.push({
      url: req.url,
      agent: req.headers['user-agent'],
      auth: req.headers.authorization,
    });
    if (state.status !== 200) {
      const limit = state.rateLimited && req.url.startsWith('/repos/');
      res.writeHead(state.status, limit ? { 'x-ratelimit-remaining': '0' } : {}).end('unavailable');
      return;
    }
    const base = `http://127.0.0.1:${server.address().port}`;
    const web = '/ai-ecoverse/slicc-jerk/releases';
    if (req.url === `${web}/latest` && !state.noWeb) {
      res.writeHead(302, { location: `${base}${web}/tag/${state.tag}` }).end();
      return;
    }
    if (req.url === `${web}/download/${state.tag}/${asset}`) {
      res.writeHead(302, { location: `/objects/${asset}` }).end();
      return;
    }
    if (req.url === `${web}/download/${state.tag}/SHA256SUMS`) {
      res.writeHead(302, { location: '/dl/SHA256SUMS' }).end();
      return;
    }
    if (req.url === '/repos/ai-ecoverse/slicc-jerk/releases/latest') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          tag_name: state.tag,
          assets: [
            { name: 'jerk.wasm', browser_download_url: `${base}/dl/jerk.wasm` },
            { name: asset, browser_download_url: state.assetUrl ?? `${base}/dl/${asset}` },
            { name: 'SHA256SUMS', browser_download_url: state.sumsUrl ?? `${base}/dl/SHA256SUMS` },
          ],
        })
      );
      return;
    }
    if (req.url === `/dl/${asset}`) {
      res.writeHead(302, { location: `/objects/${asset}` }).end();
      return;
    }
    if (req.url === `/objects/${asset}`) {
      state.downloads += 1;
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(state.payload);
      return;
    }
    if (req.url === '/dl/SHA256SUMS') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(state.sums ?? `${'0'.repeat(64)}  jerk.wasm\n${sha256(state.payload)}  ${asset}\n`);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { state, base: `http://127.0.0.1:${server.address().port}` };
}

function setup() {
  const sb = sandbox();
  let n = 0;
  return {
    sb,
    install(dir = join(sb.dir, `bin-${++n}`)) {
      mkdirSync(dir, { recursive: true });
      const bin = join(dir, 'jerk');
      copyFileSync(binary, bin);
      chmodSync(bin, 0o755);
      return bin;
    },
  };
}

function runAt(bin, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

const notice = (command, base) =>
  `jerk ${command}: SLICC_UPDATE_API_BASE overrides the GitHub API with ${base}\n`;

function after(result, command, base) {
  assert.ok(result.stderr.startsWith(notice(command, base)), result.stderr);
  return result.stderr.slice(notice(command, base).length);
}

function untouched(bin) {
  assert.equal(sha256(readFileSync(bin)), sha256(readFileSync(binary)));
  assert.deepEqual(readdirSync(join(bin, '..')), ['jerk']);
}

test('jerk upgrade replaces the binary with the verified latest release', { skip }, async (t) => {
  const fake = await fakeGitHub(t);
  const { sb, install } = setup();
  const run = (bin, args, base = fake.base, extra = {}) => {
    const env = { ...sb.env, ...extra };
    if (base !== null) env.SLICC_UPDATE_API_BASE = base;
    return runAt(bin, args, env);
  };
  const reset = () => Object.assign(fake.state, fresh());

  await t.test('--check reports the latest release and changes nothing', async () => {
    reset();
    const bin = install();
    const result = await run(bin, ['upgrade', '--check']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, notice('upgrade', fake.base));
    assert.equal(
      result.stdout,
      development
        ? `latest release: 9.9.9 (this is a development build, ${expectedVersion})\n`
        : `jerk 9.9.9 is available (you have ${expectedVersion}); run \`jerk upgrade\`\n`
    );
    assert.equal(fake.state.downloads, 0);
    assert.match(fake.state.requests[0].agent, /^jerk\//);
    untouched(bin);
  });

  await t.test('update is an alias of upgrade', async () => {
    reset();
    const bin = install();
    const result = await run(bin, ['update', '--check']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, notice('update', fake.base));
    assert.match(result.stdout, /9\.9\.9/);
    untouched(bin);
  });

  await t.test(
    'a development build is not replaced without --force',
    { skip: development ? false : 'this build has a release version' },
    async () => {
      reset();
      const bin = install();
      const result = await run(bin, ['upgrade']);
      assert.equal(result.status, 2);
      assert.equal(
        after(result, 'upgrade', fake.base),
        `jerk upgrade: refusing to replace a development build (${expectedVersion}) with release 9.9.9; pass --force to replace it\n`
      );
      assert.equal(fake.state.downloads, 0);
      untouched(bin);
    }
  );

  await t.test('update downloads through a redirect and swaps in place', async () => {
    reset();
    const bin = install();
    const result = await run(bin, ['update', '--force']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, notice('update', fake.base));
    assert.equal(
      result.stdout,
      `upgrading jerk ${expectedVersion} to 9.9.9\nupgraded ${realpathSync(bin)} to jerk 9.9.9 (SHA256SUMS verified)\n`
    );
    assert.equal(fake.state.downloads, 1);
    assert.ok(fake.state.requests.some((r) => r.url === `/objects/${asset}`));
    assert.equal(readFileSync(bin, 'utf8'), script('9.9.9').toString());
    assert.ok(statSync(bin).mode & 0o100);
    assert.deepEqual(readdirSync(join(bin, '..')), ['jerk']);
  });

  await t.test('a real release binary passes the version gate', async () => {
    reset();
    fake.state.tag = `v${expectedVersion}`;
    fake.state.payload = readFileSync(binary);
    const bin = install();
    const before = statSync(bin).ino;
    const result = await run(bin, ['upgrade', '--force']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fake.state.downloads, 1);
    assert.notEqual(statSync(bin).ino, before);
    untouched(bin);
  });

  await t.test('a checksum mismatch replaces nothing', async () => {
    reset();
    fake.state.sums = `${'ab'.repeat(32)}  ${asset}\n`;
    const bin = install();
    const result = await run(bin, ['upgrade', '--force']);
    assert.equal(result.status, 1);
    assert.equal(
      after(result, 'upgrade', fake.base),
      `jerk upgrade: ${asset} does not match its SHA-256 in SHA256SUMS\n`
    );
    untouched(bin);
  });

  await t.test('an asset missing from SHA256SUMS is refused before it is downloaded', async () => {
    reset();
    fake.state.sums = `${'0'.repeat(64)}  jerk.wasm\n`;
    const bin = install();
    const result = await run(bin, ['upgrade', '--force']);
    assert.equal(result.status, 1);
    assert.equal(
      after(result, 'upgrade', fake.base),
      `jerk upgrade: SHA256SUMS has no entry for ${asset}\n`
    );
    assert.equal(fake.state.downloads, 0);
    untouched(bin);
  });

  await t.test('a binary that reports another version replaces nothing', async () => {
    reset();
    fake.state.payload = script('9.9.8');
    const bin = install();
    const result = await run(bin, ['upgrade', '--force']);
    assert.equal(result.status, 1);
    assert.equal(
      after(result, 'upgrade', fake.base),
      'jerk upgrade: the downloaded binary reports "jerk 9.9.8", expected "jerk 9.9.9"\n'
    );
    untouched(bin);
  });

  await t.test('a binary that does not run replaces nothing', async () => {
    reset();
    fake.state.payload = Buffer.from('not a binary');
    const bin = install();
    const result = await run(bin, ['upgrade', '--force']);
    assert.equal(result.status, 1);
    assert.match(
      after(result, 'upgrade', fake.base),
      /^jerk upgrade: the downloaded binary failed to run --version/
    );
    untouched(bin);
  });

  await t.test(
    'a binary or directory that is not writable is not downloaded or replaced',
    { skip: process.getuid?.() === 0 ? 'root can write anything' : false },
    async () => {
      reset();
      const bin = install();
      chmodSync(bin, 0o555);
      const file = await run(bin, ['upgrade', '--force']);
      assert.equal(file.status, 1);
      assert.equal(
        after(file, 'upgrade', fake.base),
        `jerk upgrade: ${realpathSync(bin)} is not writable; rerun with permission to write it, or reinstall with install.sh\n`
      );
      chmodSync(bin, 0o755);
      const dir = join(bin, '..');
      chmodSync(dir, 0o555);
      try {
        const locked = await run(bin, ['upgrade', '--force']);
        assert.equal(locked.status, 1);
        assert.equal(
          after(locked, 'upgrade', fake.base),
          `jerk upgrade: ${realpathSync(dir)} is not writable, so ${realpathSync(bin)} can't be replaced; rerun with permission to write it, or reinstall with install.sh\n`
        );
        const check = await run(bin, ['upgrade', '--check']);
        assert.equal(check.status, 0, check.stderr);
      } finally {
        chmodSync(dir, 0o755);
      }
      assert.equal(fake.state.downloads, 0);
      untouched(bin);
    }
  );

  await t.test('managed installs are left to their tool', async () => {
    reset();
    const cargoHome = join(sb.dir, 'cargo-home');
    const cargo = install(join(cargoHome, 'bin'));
    const cargoAdvice =
      'jerk upgrade: jerk was installed with cargo; update it with `cargo install --git https://github.com/ai-ecoverse/slicc-jerk jerk`\n';
    const overridden = await run(cargo, ['upgrade'], fake.base, { CARGO_HOME: cargoHome });
    assert.equal(overridden.status, 2);
    assert.equal(overridden.stderr, notice('upgrade', fake.base) + cargoAdvice);
    const plain = await run(cargo, ['upgrade', '--check'], null, { CARGO_HOME: cargoHome });
    assert.equal(plain.status, 2);
    assert.equal(plain.stderr, cargoAdvice);
    const home = install(join(sb.env.HOME, '.cargo', 'bin'));
    const fromHome = await run(home, ['upgrade', '--force'], null);
    assert.equal(fromHome.stderr, cargoAdvice);

    const npmAdvice =
      'jerk upgrade: jerk was installed with npm; update it with `npm install -g @ai-ecoverse/slicc-jerk@latest`, or in the project that depends on it\n';
    const npm = install(
      join(
        sb.dir,
        'lib',
        'node_modules',
        '@ai-ecoverse',
        `slicc-jerk-${process.platform}-${process.arch}`,
        'bin'
      )
    );
    const fromNpm = await run(npm, ['upgrade', '--force'], null);
    assert.equal(fromNpm.status, 2);
    assert.equal(fromNpm.stderr, npmAdvice);
    const launched = await run(install(), ['upgrade', '--force'], null, { JERK_LAUNCHER: 'npm' });
    assert.equal(launched.status, 2);
    assert.equal(launched.stderr, npmAdvice);
    const npx = install(join(sb.dir, 'cache', '_npx', 'abc', 'node_modules', '.bin'));
    const fromNpx = await run(npx, ['upgrade'], null);
    assert.equal(
      fromNpx.stderr,
      'jerk upgrade: jerk runs from npx; run `npx @ai-ecoverse/slicc-jerk@latest` for the latest\n'
    );

    const data =
      process.platform === 'darwin'
        ? join(sb.env.HOME, 'Library', 'Application Support')
        : join(sb.dir, 'data');
    const slicc = install(join(data, 'slicc', 'bin'));
    const fromSlicc = await run(slicc, ['update', '--force'], null, {
      XDG_DATA_HOME: join(sb.dir, 'data'),
    });
    assert.equal(fromSlicc.status, 2);
    assert.equal(
      fromSlicc.stderr,
      'jerk update: jerk was installed by the slicc CLI; update it with `slicc install jerk`\n'
    );
    assert.equal(fake.state.requests.length, 0);
  });

  await t.test('a non-loopback http API base is refused before it is dialled', async () => {
    reset();
    const bin = install();
    const base = 'http://api.example.com';
    const result = await run(bin, ['upgrade', '--check'], base);
    assert.equal(result.status, 1);
    assert.equal(
      after(result, 'upgrade', base),
      `jerk upgrade: asking GitHub for the latest release: refusing http://api.example.com: ${refusal}\n`
    );
    untouched(bin);
  });

  await t.test('http download URLs on another host are refused', async () => {
    reset();
    fake.state.assetUrl = `http://downloads.example.com/dl/${asset}`;
    const bin = install();
    const result = await run(bin, ['upgrade', '--force']);
    assert.equal(result.status, 1);
    assert.equal(
      after(result, 'upgrade', fake.base),
      `jerk upgrade: downloading ${asset}: refusing http://downloads.example.com: ${refusal}\n`
    );
    reset();
    fake.state.sumsUrl = 'http://downloads.example.com/dl/SHA256SUMS';
    const sums = await run(bin, ['update', '--force']);
    assert.equal(sums.status, 1);
    assert.equal(
      after(sums, 'update', fake.base),
      `jerk update: downloading SHA256SUMS: refusing http://downloads.example.com: ${refusal}\n`
    );
    assert.equal(fake.state.downloads, 0);
    untouched(bin);
  });

  await t.test('a GitHub API failure is reported', async () => {
    reset();
    fake.state.status = 403;
    const bin = install();
    const result = await run(bin, ['upgrade', '--check']);
    assert.equal(result.status, 1);
    assert.equal(
      after(result, 'upgrade', fake.base),
      'jerk upgrade: asking GitHub for the latest release: HTTP 403\n'
    );
    untouched(bin);
  });

  const webNotice = (command, base) =>
    `jerk ${command}: SLICC_UPDATE_WEB_BASE overrides github.com with ${base}\n`;
  const both = (command) => notice(command, fake.base) + webNotice(command, fake.base);
  const viaWeb = (bin, args, extra = {}) =>
    run(bin, args, fake.base, { SLICC_UPDATE_WEB_BASE: fake.base, ...extra });
  const api = () => fake.state.requests.filter((r) => r.url.startsWith('/repos/'));

  await t.test('the latest release comes from github.com, without the API', async () => {
    reset();
    const bin = install();
    const check = await viaWeb(bin, ['upgrade', '--check']);
    assert.equal(check.status, 0, check.stderr);
    assert.equal(check.stderr, both('upgrade'));
    assert.match(check.stdout, /9\.9\.9/);
    const result = await viaWeb(bin, ['update', '--force']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      `upgrading jerk ${expectedVersion} to 9.9.9\nupgraded ${realpathSync(bin)} to jerk 9.9.9 (SHA256SUMS verified)\n`
    );
    assert.equal(readFileSync(bin, 'utf8'), script('9.9.9').toString());
    assert.ok(
      fake.state.requests.some(
        (r) => r.url === `/ai-ecoverse/slicc-jerk/releases/download/v9.9.9/${asset}`
      )
    );
    assert.deepEqual(api(), []);
  });

  await t.test('the API is the fallback when github.com names no release', async () => {
    reset();
    fake.state.noWeb = true;
    const bin = install();
    const result = await viaWeb(bin, ['upgrade', '--force']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(bin, 'utf8'), script('9.9.9').toString());
    assert.equal(api().length, 1);
  });

  await t.test('a failure on both names both', async () => {
    reset();
    fake.state.status = 403;
    const bin = install();
    const result = await viaWeb(bin, ['upgrade', '--check']);
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr.slice(both('upgrade').length),
      `jerk upgrade: asking GitHub for the latest release: HTTP 403 (and the latest release page on ${fake.base}: HTTP 403)\n`
    );
    untouched(bin);
  });

  await t.test('GH_TOKEN or GITHUB_TOKEN goes to the API only', async () => {
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN']) {
      reset();
      fake.state.noWeb = true;
      const bin = install();
      const result = await viaWeb(bin, ['upgrade', '--force'], { [key]: 'fake-token-0001' });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(fake.state.requests.length > 2);
      for (const r of fake.state.requests) {
        const want = r.url.startsWith('/repos/') ? 'Bearer fake-token-0001' : undefined;
        assert.equal(r.auth, want, `${key} ${r.url}`);
      }
      assert.equal(api().length, 1);
      assert.doesNotMatch(result.stdout + result.stderr, /fake-token/);
    }
  });

  await t.test('a used-up API rate limit is named', async () => {
    reset();
    fake.state.status = 403;
    fake.state.rateLimited = true;
    const bin = install();
    const bare = await run(bin, ['upgrade', '--check']);
    assert.equal(bare.status, 1);
    assert.equal(
      after(bare, 'upgrade', fake.base),
      "jerk upgrade: asking GitHub for the latest release: HTTP 403 (GitHub's API rate limit is used up; set GH_TOKEN or GITHUB_TOKEN for a higher one)\n"
    );
    const token = await run(bin, ['upgrade', '--check'], fake.base, {
      GH_TOKEN: 'fake-token-0001',
    });
    assert.equal(
      after(token, 'upgrade', fake.base),
      "jerk upgrade: asking GitHub for the latest release: HTTP 403 (GitHub's API rate limit is used up)\n"
    );
    untouched(bin);
  });

  await t.test('unknown arguments exit 2 and --help documents both names', async () => {
    reset();
    const bin = install();
    const bad = await run(bin, ['upgrade', '--nope']);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /jerk upgrade: unexpected --nope/);
    for (const name of ['upgrade', 'update']) {
      const help = await run(bin, [name, '--help']);
      assert.equal(help.status, 0);
      assert.match(help.stdout, new RegExp(`^jerk ${name} \\[--check\\] \\[--force\\]\\n`));
    }
    const global = await run(bin, ['--help']);
    assert.match(global.stdout, /jerk upgrade \[--check\] \[--force\] +\(alias: jerk update\)/);
    assert.equal(fake.state.requests.length, 0);
    untouched(bin);
  });
});

test('native jerk upgrade --check ignores a release page served without a redirect', {
  skip,
}, async (t) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/ai-ecoverse/slicc-jerk/releases/latest') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<meta property="og:url" content="/ai-ecoverse/slicc-jerk/releases/tag/v9.9.9" />');
      return;
    }
    res.writeHead(503).end('unavailable');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { sb, install } = setup();
  const bin = install();
  const result = await runAt(bin, ['upgrade', '--check'], {
    ...sb.env,
    SLICC_UPDATE_API_BASE: base,
    SLICC_UPDATE_WEB_BASE: base,
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(
    result.stderr,
    `${notice('upgrade', base)}jerk upgrade: SLICC_UPDATE_WEB_BASE overrides github.com with ${base}\njerk upgrade: asking GitHub for the latest release: HTTP 503 (and the latest release page on ${base}: HTTP 200)\n`
  );
  assert.deepEqual(seen, [
    '/ai-ecoverse/slicc-jerk/releases/latest',
    '/repos/ai-ecoverse/slicc-jerk/releases/latest',
  ]);
  untouched(bin);
});

test('native jerk upgrade shows only the origin of the update URLs', { skip }, async (t) => {
  const secrets = ['p4th-s3cret', 'qu3ry-s3cret', 'fr4g-s3cret'];
  const [path, query, fragment] = secrets;
  const state = { api: 200, web: 'tag', downloads: 0 };
  let payload = script('9.9.9');
  const server = createServer((req, res) => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (req.url.startsWith(`/${path}-api`)) {
      if (state.api !== 200) {
        res.writeHead(state.api).end('unavailable');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          tag_name: 'v9.9.9',
          assets: [
            { name: asset, browser_download_url: `${origin}/dl/${asset}` },
            { name: 'SHA256SUMS', browser_download_url: `${origin}/dl/SHA256SUMS` },
          ],
        })
      );
      return;
    }
    if (req.url.startsWith(`/${path}-web`)) {
      if (state.web === 'page') {
        res.writeHead(200).end('page');
        return;
      }
      const target =
        state.web === 'tag'
          ? `/${path}-mirror/releases/tag/v9.9.9?sig=${query}#${fragment}`
          : `/${path}-elsewhere?sig=${query}#${fragment}`;
      res.writeHead(302, { location: `${origin}${target}` }).end();
      return;
    }
    if (req.url === `/dl/${asset}`) {
      state.downloads += 1;
      res.writeHead(200).end(payload);
      return;
    }
    if (req.url === '/dl/SHA256SUMS') {
      res.writeHead(200).end(`${sha256(payload)}  ${asset}\n`);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const api = `${origin}/${path}-api?k=${query}#${fragment}`;
  const web = `${origin}/${path}-web?k=${query}#${fragment}`;
  const apiNotice = (base) =>
    `jerk upgrade: SLICC_UPDATE_API_BASE overrides the GitHub API with ${base}\n`;
  const webNotice = `jerk upgrade: SLICC_UPDATE_WEB_BASE overrides github.com with ${origin}\n`;
  const { sb, install } = setup();
  const run = async (args, extra) => {
    const result = await runAt(install(), args, { ...sb.env, ...extra });
    for (const secret of secrets) {
      assert.doesNotMatch(result.stdout, new RegExp(secret));
      assert.doesNotMatch(result.stderr, new RegExp(secret));
    }
    return result;
  };

  await t.test('a successful check through the API', async () => {
    Object.assign(state, { api: 200 });
    const result = await run(['upgrade', '--check'], { SLICC_UPDATE_API_BASE: api });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, apiNotice(origin));
    assert.match(result.stdout, /9\.9\.9/);
  });

  await t.test('a successful upgrade through the API', async () => {
    Object.assign(state, { api: 200, downloads: 0 });
    const result = await run(['upgrade', '--force'], { SLICC_UPDATE_API_BASE: api });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, apiNotice(origin));
    assert.match(result.stdout, /^upgrading jerk .* to 9\.9\.9\nupgraded .* to jerk 9\.9\.9/);
    assert.equal(state.downloads, 1);
  });

  await t.test('a binary that echoes the override is not quoted', async () => {
    Object.assign(state, { api: 200, downloads: 0 });
    payload = Buffer.from('#!/bin/sh\necho "jerk $SLICC_UPDATE_API_BASE"\n');
    try {
      const result = await run(['upgrade', '--force'], { SLICC_UPDATE_API_BASE: api });
      assert.equal(result.status, 1);
      assert.equal(
        result.stderr,
        `${apiNotice(origin)}jerk upgrade: the downloaded binary does not report "jerk 9.9.9"\n`
      );
      assert.equal(state.downloads, 1);
    } finally {
      payload = script('9.9.9');
    }
  });

  await t.test('a refused base without a web origin keeps its scheme, host and port', async () => {
    const result = await run(['upgrade', '--check'], {
      SLICC_UPDATE_API_BASE: `ssh://example.invalid:2222/${path}?k=${query}#${fragment}`,
    });
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr,
      `${apiNotice('ssh://example.invalid:2222')}jerk upgrade: asking GitHub for the latest release: refusing ssh://example.invalid:2222: ${refusal}\n`
    );
  });

  await t.test('a successful check through the release page', async () => {
    Object.assign(state, { api: 503, web: 'tag' });
    const result = await run(['upgrade', '--check'], {
      SLICC_UPDATE_API_BASE: api,
      SLICC_UPDATE_WEB_BASE: web,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, apiNotice(origin) + webNotice);
    assert.match(result.stdout, /9\.9\.9/);
  });

  await t.test('a failed API and release page', async () => {
    Object.assign(state, { api: 503, web: 'page' });
    const result = await run(['upgrade', '--check'], {
      SLICC_UPDATE_API_BASE: api,
      SLICC_UPDATE_WEB_BASE: web,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(
      result.stderr,
      `${apiNotice(origin)}${webNotice}jerk upgrade: asking GitHub for the latest release: HTTP 503 (and the latest release page on ${origin}: HTTP 200)\n`
    );
  });

  await t.test('a release page that redirects elsewhere', async () => {
    Object.assign(state, { api: 503, web: 'elsewhere' });
    const result = await run(['upgrade', '--check'], {
      SLICC_UPDATE_API_BASE: api,
      SLICC_UPDATE_WEB_BASE: web,
    });
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr,
      `${apiNotice(origin)}${webNotice}jerk upgrade: asking GitHub for the latest release: HTTP 503 (and the latest release page on ${origin}: redirected to ${origin}, not to a release tag)\n`
    );
  });

  await t.test('a refused API base', async () => {
    const base = `http://user:${query}@api.example.com:8080/${path}?k=${query}#${fragment}`;
    const result = await run(['upgrade', '--check'], { SLICC_UPDATE_API_BASE: base });
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr,
      `${apiNotice('http://api.example.com:8080')}jerk upgrade: asking GitHub for the latest release: refusing http://api.example.com:8080: release URLs can't carry credentials\n`
    );
  });
});

test('upgrade and update are reserved, so no provider can use them', () => {
  const sb = sandbox();
  sb.writeUser(
    '[providers.upgrade]\nenv = ["UPGRADE_TOKEN"]\nget = { run = ["x"] }\n[providers.update]\nenv = ["UPDATE_TOKEN"]\nget = { run = ["x"] }\n'
  );
  const res = sb.jerk(['config', 'check']);
  assert.equal(res.status, 2);
  assert.match(
    res.stderr,
    /upgrade: upgrade is a jerk command, so no provider can use it as its id/
  );
  assert.match(res.stderr, /update: update is a jerk command, so no provider can use it as its id/);
});
