import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createNodeKernel } from '@ai-ecoverse/slicc-kernel/node';
import { fakeUplink } from '@ai-ecoverse/slicc-kernel/testing';
import { expectedVersion, wasm } from './helpers.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const development = /^0(\.0)*$/.test(expectedVersion) || !/^\d+(\.\d+)*$/.test(expectedVersion);
const scoped = 'node_modules/@ai-ecoverse/slicc-jerk';
const pnpmGlobal = `/usr/local/share/pnpm/global/v11/3f2a-19bc4d5e6f7/${scoped}`;
const pnpmUpdate =
  'update jerk with `sudo env PATH=/usr/local/share/pnpm/bin:/usr/local/bin:/usr/bin:/bin pnpm add -g @ai-ecoverse/slicc-jerk@latest`';
const neutral = 'update @ai-ecoverse/slicc-jerk the way this jerk was installed';
const api = 'https://api.github.com/repos/ai-ecoverse/slicc-jerk/releases';
const fakeToken = 'fake-gh-token-never-send-me';
const proxy = '100.64.0.1:3128';
const mirror = 'https://api.example.test';

const release = (tag, url = `${api}/123`) => JSON.stringify({ url, tag_name: tag, assets: [] });
const available = (tag) =>
  development
    ? `latest release: ${tag} (this is a development build, ${expectedVersion})\n`
    : `jerk ${tag} is available (you have ${expectedVersion}); ${pnpmUpdate}\n`;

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

async function seven(pkg, { answer, follows = false, uplink } = {}) {
  const requests = [];
  const kernel = await createNodeKernel({
    sealed: async () => ({ v: 1, exit: 3 }),
    network: {
      ...(uplink ? { uplink } : {}),
      transport: {
        traits: { manualRedirects: !follows, encodedBodies: false, maxRequestBody: 1 << 20 },
        async fetch(req) {
          requests.push({ url: req.url, headers: req.headers });
          if (answer) return answer(req);
          if (req.url !== `${api}/latest`) return reply(404, [], 'missing');
          return reply(200, [['content-type', 'application/json']], release('v9.9.9'));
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

const raw = (server, text) => server.write(new TextEncoder().encode(text));
const viaRaw = {
  env: {
    https_proxy: `http://${proxy}`,
    HTTPS_PROXY: `http://${proxy}`,
    SLICC_UPDATE_API_BASE: mirror,
  },
};
const mirrored = (text) =>
  `jerk upgrade: SLICC_UPDATE_API_BASE overrides the GitHub API with ${mirror}\njerk upgrade: asking GitHub for the latest release: ${text}; ${pnpmUpdate}\n`;
const mirrorRelease = release('v9.9.9', `${mirror}/repos/ai-ecoverse/slicc-jerk/releases/1`);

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
    }
    assert.deepEqual(requests, []);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check asks the release API once', { skip }, async () => {
  const { kernel, requests } = await seven(pnpmGlobal);
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, '');
    assert.equal(res.stdout, available('9.9.9'));
    assert.deepEqual(
      requests.map((r) => r.url),
      [`${api}/latest`]
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check works when the host follows redirects', {
  skip,
}, async () => {
  const { kernel, requests } = await seven(pnpmGlobal, {
    follows: true,
    answer: () =>
      reply(200, [['content-type', 'application/json']], release('v9.9.7'), {
        url: `${api}/latest`,
      }),
  });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, available('9.9.7'));
    assert.equal(requests.length, 1);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check refuses a release of another repository', {
  skip,
}, async () => {
  const other = 'https://api.github.com/repos/someone/else/releases/9';
  const { kernel } = await seven(pnpmGlobal, {
    follows: true,
    answer: () =>
      reply(200, [['content-type', 'application/json']], release('v9.9.9', other), {
        url: other,
        redirected: true,
      }),
  });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.equal(
      res.stderr,
      `jerk upgrade: asking GitHub for the latest release: the answer is not a release of ai-ecoverse/slicc-jerk; ${pnpmUpdate}\n`
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check refuses a redirect with a fixed message', {
  skip,
}, async () => {
  const { kernel, requests } = await seven(pnpmGlobal, {
    answer: () => reply(302, [['location', 'https://elsewhere.test/secret-path?x=1']]),
  });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 1);
    assert.equal(
      res.stderr,
      `jerk upgrade: asking GitHub for the latest release: refusing a redirect; ${pnpmUpdate}\n`
    );
    assert.equal(requests.length, 1);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check reports an up-to-date release', { skip }, async () => {
  const { kernel } = await seven(pnpmGlobal, {
    answer: () => reply(200, [], release('v0.0.0')),
  });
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
  const { kernel } = await seven(pnpmGlobal, { answer: () => reply(503, [], 'unavailable') });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check']);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.equal(
      res.stderr,
      `jerk upgrade: asking GitHub for the latest release: HTTP 503; ${pnpmUpdate}\n`
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check never sends a GitHub token', { skip }, async () => {
  const { kernel, requests } = await seven(pnpmGlobal, {
    answer: () => reply(403, [['x-ratelimit-remaining', '0']], 'limited'),
  });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], {
      env: { GH_TOKEN: fakeToken, GITHUB_TOKEN: fakeToken, SLICC_UPDATE_API_BASE: mirror },
    });
    assert.equal(res.status, 1);
    assert.deepEqual(
      requests.map((r) => r.url),
      [`${mirror}/repos/ai-ecoverse/slicc-jerk/releases/latest`]
    );
    for (const { headers } of requests) {
      assert.equal(
        headers.some(([name]) => name.toLowerCase() === 'authorization'),
        false
      );
      assert.doesNotMatch(JSON.stringify(headers), new RegExp(fakeToken));
    }
    assert.equal(res.stderr, mirrored("HTTP 403 (GitHub's API rate limit is used up)"));
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade prints fixed diagnostics for a malformed answer', {
  skip,
}, async () => {
  const uplink = rawProxy(async (server) => {
    raw(server, 'HTTP/1.1 2\x1b[31m00 OK\r\nX: \x07\r\n\r\n');
    server.end();
  });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
    assert.equal(res.status, 1);
    assert.equal(res.stderr, mirrored('malformed HTTP response'));
    assert.deepEqual(uplink.dialled, [{ host: '100.64.0.1', port: 3128 }]);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade refuses ambiguous lengths and bad field names', {
  skip,
}, async () => {
  const n = mirrorRelease.length;
  for (const head of [
    `Content-Length: +${n}`,
    `Content-Length: ${n}\r\nContent-Length: ${n}`,
    `Content-Length: ${n}\r\nContent-Length: ${n + 1}`,
    `Content-Length: ${n}, ${n}`,
    `Content-Length: ${n}\r\nBad(Name): x`,
  ]) {
    const uplink = rawProxy(async (server) => {
      raw(server, `HTTP/1.1 200 OK\r\n${head}\r\n\r\n${mirrorRelease}`);
      server.end();
    });
    const { kernel } = await seven(pnpmGlobal, { uplink });
    try {
      const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
      assert.equal(res.status, 1, `${head}: ${res.stdout}`);
      assert.equal(res.stderr, mirrored('malformed HTTP response'), head);
    } finally {
      kernel.terminate();
    }
  }
  const uplink = rawProxy(async (server) => {
    raw(server, `HTTP/1.1 200 OK\r\nContent-Length: ${n}\r\n\r\n${mirrorRelease}`);
    server.end();
  });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, available('9.9.9'));
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade caps the response head', { skip }, async () => {
  const uplink = rawProxy(async (server) => {
    const fields = Array.from({ length: 80 }, (_, i) => `X-Pad-${i}: ${'a'.repeat(1000)}\r\n`);
    raw(
      server,
      `HTTP/1.1 200 OK\r\n${fields.join('')}Content-Length: ${mirrorRelease.length}\r\n\r\n${mirrorRelease}`
    );
    server.end();
  });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
    assert.equal(res.status, 1, res.stdout);
    assert.equal(res.stderr, mirrored('the response head is over 64 KiB'));
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade --check has one 10 second budget', {
  skip,
  timeout: 90000,
}, async () => {
  let stop = false;
  const trickle = async (server, first, next) => {
    raw(server, first);
    for (let i = 0; !stop && i < next.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      raw(server, next[i]);
    }
  };
  const answers = [
    (server) => trickle(server, 'HTTP/1.1 200 OK\r\nX-Slow: ', 'a'.repeat(200)),
    (server) =>
      trickle(
        server,
        `HTTP/1.1 200 OK\r\nContent-Length: ${mirrorRelease.length}\r\n\r\n`,
        mirrorRelease.slice(0, 40)
      ),
  ];
  try {
    for (const answer of answers) {
      const { kernel } = await seven(pnpmGlobal, { uplink: rawProxy(answer) });
      try {
        const started = Date.now();
        const res = await kernel.run(['jerk', 'upgrade', '--check'], viaRaw);
        const took = Date.now() - started;
        assert.equal(res.status, 1, res.stdout);
        assert.equal(res.stderr, mirrored('no complete answer in time'));
        assert.ok(took >= 9000 && took < 11900, `took ${took} ms`);
      } finally {
        kernel.terminate();
      }
    }
  } finally {
    stop = true;
  }
});

test('kernel jerk upgrade never resolves a named proxy', { skip }, async () => {
  const uplink = fakeUplink({ routes: { exit: true }, names: {} });
  const { kernel } = await seven(pnpmGlobal, { uplink });
  try {
    const res = await kernel.run(['jerk', 'upgrade', '--check'], {
      env: { ...viaRaw.env, https_proxy: 'http://proxy.example.test:3128', HTTPS_PROXY: '' },
    });
    assert.equal(res.status, 1);
    assert.equal(res.stderr, mirrored("the kernel's fetch proxy is not an http:// IP address"));
    assert.deepEqual(uplink.asked, []);
    assert.deepEqual(uplink.dialled, []);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade gives sudo only for the exact pnpm global layout', {
  skip,
}, async () => {
  const system = '/usr/local/share/pnpm/global';
  const cases = [
    [`${system}/v11/${'a1'.repeat(32)}/${scoped}`, pnpmUpdate],
    [`${system}/v11/1f-19bc4d5e6f7-0/${scoped}`, pnpmUpdate],
    [`/${scoped}`, neutral],
    [`/srv/Shared Projects/lib/${scoped}`, neutral],
    [`/srv/tool/global/v1/x/${scoped}`, neutral],
    [`/opt/app/${scoped}/${scoped}`, neutral],
    [`${system}/v11/Backup Copy/${scoped}`, neutral],
    [`${system}/backup/3f2a-19bc4d5e6f7/${scoped}`, neutral],
    [`${system}/v11/3f2a-19bc4d5e6f7/${scoped}/${scoped}`, neutral],
    [`${system}/v11/3F2A-19BC4D5E6F7/${scoped}`, neutral],
    [`${system}/v11/"x"/${scoped}`, neutral],
  ];
  for (const [pkg, advice] of cases) {
    const { kernel } = await seven(pkg);
    try {
      const res = await kernel.run([`${pkg}/bin/jerk.wasm`, 'upgrade']);
      assert.equal(res.status, 5, `${pkg}: ${res.stderr}`);
      assert.equal(res.stderr, `jerk upgrade: not available in the kernel build; ${advice}\n`, pkg);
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
