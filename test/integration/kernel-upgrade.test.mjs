import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createNodeKernel } from '@ai-ecoverse/slicc-kernel/node';
import { fakeUplink } from '@ai-ecoverse/slicc-kernel/testing';
import { expectedVersion, wasm } from './helpers.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const development = /^0(\.0)*$/.test(expectedVersion) || !/^\d+(\.\d+)*$/.test(expectedVersion);
const scoped = 'node_modules/@ai-ecoverse/slicc-jerk';
const pnpmGlobal = `/usr/local/share/pnpm/global/v11/0123abcd/${scoped}`;
const pnpmUpdate =
  'update jerk with `sudo env PATH=/usr/local/share/pnpm/bin:/usr/local/bin:/usr/bin:/bin pnpm add -g @ai-ecoverse/slicc-jerk@latest`';
const neutral = 'update @ai-ecoverse/slicc-jerk the way this jerk was installed';
const web = '/ai-ecoverse/slicc-jerk/releases';
const fakeToken = 'fake-gh-token-never-send-me';
const proxy = '100.64.0.1:3128';

function reply(status, headers, body = '', extra = {}) {
  return {
    ...extra,
    status,
    statusText: 'stub',
    headers,
    body: (async function* () {
      yield new TextEncoder().encode(body);
    })(),
    cancel: async () => {},
  };
}

function page(tag) {
  return `<html><head><meta property="og:url" content="${web}/tag/${tag}" /></head><body><a href="${web}/tag/v0.0.1">old</a></body></html>`;
}

async function seven(pkg, { tag = 'v9.9.9', offline = false, follows = false, api, uplink } = {}) {
  const requests = [];
  const kernel = await createNodeKernel({
    sealed: async () => ({ v: 1, exit: 3 }),
    network: {
      ...(uplink ? { uplink } : {}),
      transport: {
        traits: {
          manualRedirects: !follows,
          encodedBodies: false,
          maxRequestBody: 1024 * 1024,
        },
        async fetch(req) {
          requests.push({ url: req.url, headers: req.headers });
          if (offline) return reply(503, [], 'unavailable');
          if (api) return api(req);
          if (req.url !== `https://github.com${web}/latest`) return reply(404, [], 'missing');
          if (follows)
            return reply(200, [['content-type', 'text/html']], page(tag), {
              url: `https://github.com${web}/tag/${tag}`,
              redirected: true,
            });
          return reply(302, [['location', `https://github.com${web}/tag/${tag}`]]);
        },
      },
    },
  });
  await kernel.writeFile(
    `${pkg}/package.json`,
    JSON.stringify({
      name: '@ai-ecoverse/slicc-jerk',
      slicc: {
        abi: 'wasi',
        commands: { jerk: { wasm: 'bin/jerk.wasm', imports: 'bin/kernel-process.mjs' } },
      },
    })
  );
  await kernel.writeFile(`${pkg}/bin/jerk.wasm`, readFileSync(wasm));
  await kernel.writeFile(
    `${pkg}/bin/kernel-process.mjs`,
    readFileSync(new URL('../../npm/kernel-process.mjs', import.meta.url))
  );
  return { kernel, requests };
}

function rawProxy(answer) {
  return fakeUplink({
    routes: { prefixes: ['100.64.0.1/32'] },
    peers: {
      [proxy]: async (server) => {
        let seen = '';
        while (!seen.includes('\r\n\r\n')) {
          const bytes = await server.read();
          if (bytes === null) return;
          seen += new TextDecoder().decode(bytes);
        }
        await answer(server);
      },
    },
  });
}

const viaRaw = {
  env: {
    https_proxy: `http://${proxy}`,
    HTTPS_PROXY: `http://${proxy}`,
    SLICC_UPDATE_API_BASE: 'https://api.example.test',
  },
};

test('kernel jerk upgrade names the pnpm global install it runs from', { skip }, async () => {
  const { kernel, requests } = await seven(pnpmGlobal);
  try {
    for (const command of ['upgrade', 'update']) {
      const res = await kernel.run(['jerk', command]);
      assert.equal(res.status, 5, res.stderr);
      assert.equal(
        res.stderr,
        `jerk ${command}: not available in the kernel build; ${pnpmUpdate}\n`
      );
      assert.doesNotMatch(res.stderr, /seven updates/);
    }
    assert.deepEqual(requests, []);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check asks for the latest release', { skip }, async () => {
  const { kernel, requests } = await seven(pnpmGlobal);
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, '');
    assert.equal(
      res.stdout,
      development
        ? `latest release: 9.9.9 (this is a development build, ${expectedVersion})\n`
        : `jerk 9.9.9 is available (you have ${expectedVersion}); ${pnpmUpdate}\n`
    );
    assert.deepEqual(
      requests.map((r) => r.url),
      [`https://github.com${web}/latest`]
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check works when the host follows redirects', {
  skip,
}, async () => {
  const { kernel, requests } = await seven(pnpmGlobal, { follows: true, tag: 'v9.9.7' });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, '');
    assert.equal(
      res.stdout,
      development
        ? `latest release: 9.9.7 (this is a development build, ${expectedVersion})\n`
        : `jerk 9.9.7 is available (you have ${expectedVersion}); ${pnpmUpdate}\n`
    );
    assert.deepEqual(
      requests.map((r) => r.url),
      [`https://github.com${web}/latest`]
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check reports an up-to-date release', { skip }, async () => {
  const { kernel } = await seven(pnpmGlobal, { tag: 'v0.0.0' });
  try {
    const res = await kernel.run(['jerk', 'update', '--check']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      res.stdout,
      development
        ? `latest release: 0.0.0 (this is a development build, ${expectedVersion})\n`
        : `jerk ${expectedVersion} is up to date\n`
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check keeps the update command when GitHub is unreachable', {
  skip,
}, async () => {
  const { kernel } = await seven(pnpmGlobal, { offline: true });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /^jerk upgrade: asking GitHub for the latest release: HTTP 503/);
    assert.ok(res.stderr.endsWith(`; ${pnpmUpdate}\n`), res.stderr);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check never sends a GitHub token', { skip }, async () => {
  const { kernel, requests } = await seven(pnpmGlobal, {
    api: () => reply(403, [['x-ratelimit-remaining', '0']], 'limited'),
  });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], {
      env: {
        GH_TOKEN: fakeToken,
        GITHUB_TOKEN: fakeToken,
        SLICC_UPDATE_API_BASE: 'https://api.example.test',
      },
    });
    assert.equal(res.status, 1);
    assert.deepEqual(
      requests.map((r) => r.url),
      ['https://api.example.test/repos/ai-ecoverse/slicc-jerk/releases/latest']
    );
    for (const { headers } of requests) {
      assert.equal(
        headers.some(([name]) => name.toLowerCase() === 'authorization'),
        false
      );
      assert.doesNotMatch(JSON.stringify(headers), new RegExp(fakeToken));
    }
    assert.equal(
      res.stderr,
      `jerk upgrade: SLICC_UPDATE_API_BASE overrides the GitHub API with https://api.example.test\njerk upgrade: asking GitHub for the latest release: HTTP 403 (GitHub's API rate limit is used up); ${pnpmUpdate}\n`
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade prints fixed diagnostics for a malformed answer', {
  skip,
}, async () => {
  const uplink = rawProxy(async (server) => {
    server.write(new TextEncoder().encode('HTTP/1.1 2\x1b[31m00 OK\r\nX: \x07\r\n\r\n'));
    server.end();
  });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
    assert.equal(res.status, 1);
    assert.doesNotMatch(res.stderr, /[\x00-\x08\x0b-\x1f\x7f]/);
    assert.match(res.stderr, /latest release: malformed HTTP response; update jerk/);
    assert.deepEqual(uplink.dialled, [{ host: '100.64.0.1', port: 3128 }]);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade caps the response head', { skip }, async () => {
  const uplink = rawProxy(async (server) => {
    const fields = Array.from({ length: 80 }, (_, i) => `X-Pad-${i}: ${'a'.repeat(1000)}\r\n`);
    const body = JSON.stringify({ tag_name: 'v9.9.9', assets: [] });
    server.write(
      new TextEncoder().encode(
        `HTTP/1.1 200 OK\r\n${fields.join('')}Content-Length: ${body.length}\r\n\r\n${body}`
      )
    );
    server.end();
  });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
    assert.equal(res.status, 1, res.stdout);
    assert.match(res.stderr, /latest release: the response head is over 64 KiB; update jerk/);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade gives up on a head that never ends', {
  skip,
  timeout: 45000,
}, async () => {
  let stop = false;
  const uplink = rawProxy(async (server) => {
    server.write(new TextEncoder().encode('HTTP/1.1 200 OK\r\nX-Slow: '));
    while (!stop) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      server.write(new TextEncoder().encode('a'));
    }
  });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const started = Date.now();
    const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /latest release: no complete answer in time; update jerk/);
    assert.ok(Date.now() - started < 30000);
  } finally {
    stop = true;
    kernel.terminate();
  }
});

test('kernel jerk upgrade never claims that seven updates it', { skip }, async () => {
  for (const pkg of [
    `/${scoped}`,
    `/srv/Shared Projects/lib/${scoped}`,
    `/srv/tool/global/v1/x/${scoped}`,
    `/opt/app/${scoped}/${scoped}`,
  ]) {
    const { kernel } = await seven(pkg);
    try {
      const res = await kernel.run([`${pkg}/bin/jerk.wasm`, 'upgrade']);
      assert.equal(res.status, 5, `${pkg}: ${res.stderr}`);
      assert.equal(res.stderr, `jerk upgrade: not available in the kernel build; ${neutral}\n`);
    } finally {
      kernel.terminate();
    }
  }
});

test('kernel unknown provider names the update', { skip }, async () => {
  const { kernel } = await seven(pnpmGlobal);
  try {
    const res = await kernel.run(['jerk', 'nope', 'get']);
    assert.equal(res.status, 2);
    assert.equal(
      res.stderr,
      `jerk: unknown provider nope; jerk list shows the configured ones, and if nope is a built-in newer than jerk ${expectedVersion}, ${pnpmUpdate}\nRun jerk --help for usage.\n`
    );
  } finally {
    kernel.terminate();
  }
});
