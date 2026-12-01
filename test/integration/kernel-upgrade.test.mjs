import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createNodeKernel } from '@ai-ecoverse/slicc-kernel/node';
import { expectedVersion, wasm } from './helpers.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';
const development = /^0(\.0)*$/.test(expectedVersion) || !/^\d+(\.\d+)*$/.test(expectedVersion);
const pnpm = '/usr/local/share/pnpm';
const pnpmGlobal = `${pnpm}/global/v11/0123abcd/node_modules/@ai-ecoverse/slicc-jerk`;
const pnpmUpdate = `sudo env PATH=${pnpm}/bin:/usr/local/bin:/usr/bin:/bin pnpm add -g @ai-ecoverse/slicc-jerk@latest`;
const web = '/ai-ecoverse/slicc-jerk/releases';

function reply(status, headers, body = '') {
  return {
    status,
    statusText: 'stub',
    headers,
    body: (async function* () {
      yield new TextEncoder().encode(body);
    })(),
    cancel: async () => {},
  };
}

async function seven(pkg, { tag = 'v9.9.9', offline = false, users } = {}) {
  const requests = [];
  const kernel = await createNodeKernel({
    ...(users ? { users } : {}),
    sealed: async () => ({ v: 1, exit: 3 }),
    network: {
      transport: {
        traits: { manualRedirects: true, encodedBodies: false, maxRequestBody: 1024 * 1024 },
        async fetch(req) {
          requests.push(req.url);
          if (offline) return reply(503, [], 'unavailable');
          if (req.url === `https://github.com${web}/latest`)
            return reply(302, [['location', `https://github.com${web}/tag/${tag}`]]);
          return reply(404, [], 'missing');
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

test('kernel jerk upgrade names the pnpm global install it runs from', { skip }, async () => {
  const { kernel, requests } = await seven(pnpmGlobal);
  try {
    for (const command of ['upgrade', 'update']) {
      const res = await kernel.run(['jerk', command]);
      assert.equal(res.status, 5, res.stderr);
      assert.equal(
        res.stderr,
        `jerk ${command}: not available in the kernel build; update jerk with \`${pnpmUpdate}\`\n`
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
        : `jerk 9.9.9 is available (you have ${expectedVersion}); update jerk with \`${pnpmUpdate}\`\n`
    );
    assert.deepEqual(requests, [`https://github.com${web}/latest`]);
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
    assert.ok(res.stderr.endsWith(`; update jerk with \`${pnpmUpdate}\`\n`), res.stderr);
  } finally {
    kernel.terminate();
  }
});

test('kernel jerk upgrade says seven updates only the jerk seven ships', { skip }, async () => {
  const { kernel } = await seven('/node_modules/@ai-ecoverse/slicc-jerk');
  try {
    const res = await kernel.run(['jerk', 'upgrade']);
    assert.equal(res.status, 5);
    assert.equal(
      res.stderr,
      'jerk upgrade: not available in the kernel build; seven updates jerk\n'
    );
  } finally {
    kernel.terminate();
  }
});

test('kernel unknown provider names the update', { skip }, async () => {
  const { kernel } = await seven(pnpmGlobal);
  try {
    const res = await kernel.run(['jerk', 'nope', 'get']);
    assert.equal(res.status, 2);
    assert.equal(
      res.stderr,
      `jerk: unknown provider nope; jerk list shows the configured ones, and if nope is a built-in newer than jerk ${expectedVersion}, update jerk with \`${pnpmUpdate}\`\nRun jerk --help for usage.\n`
    );
  } finally {
    kernel.terminate();
  }
});
