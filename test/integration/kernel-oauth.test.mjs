import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { createdTargets, stubCdp } from './cdp-stub.mjs';
import { sandbox, wasm } from './helpers.mjs';
import { callback, fake, placeholder, refresh, seven } from './kernel-oauth-harness.mjs';
import { ack, pages } from './sign-in-pages.mjs';

const skip = !existsSync(wasm) && 'run npm run build:wasm first';

test('kernel OAuth create bypasses unsealed CLI minting even with --reveal', { skip }, async () => {
  const { kernel, run, seals } = await seven('device', { cli: true });
  try {
    const res = await run('create', '--reveal');
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, 'demo: signed in\n');
    assert.doesNotMatch(res.stdout + res.stderr, /access-FAKE|refresh-FAKE/);
    assert.equal(seals.length, 1);
    await assert.rejects(kernel.readFile('/tmp/minter-call'), { code: 'ENOENT' });
  } finally {
    kernel.terminate();
  }
});

for (const provider of ['aem', 'linkedin']) {
  for (const configured of [false, true]) {
    test(`kernel OAuth runs ${configured ? 'configured' : 'built-in'} ${provider} locally with parameters`, {
      skip,
    }, async () => {
      const sb = sandbox();
      const shown = sb.jerk(['config', 'show', provider]);
      assert.equal(shown.status, 0, shown.stderr);
      const browser = await stubCdp({
        paused: (authorize) => {
          const url = new URL(authorize);
          const redirect = url.searchParams.get('redirect_uri');
          const state = url.searchParams.get('state');
          return [
            {
              request:
                provider === 'aem'
                  ? {
                      url: redirect,
                      method: 'POST',
                      headers: { Origin: url.origin },
                      postData: JSON.stringify({ authToken: fake, state }),
                    }
                  : {
                      url: redirect + '?code=fake-code&state=' + state,
                      method: 'GET',
                      headers: {},
                    },
            },
          ];
        },
      });
      const { kernel, run, posts, requests, seals } = await seven('intercept', {
        provider,
        browser,
        config: configured ? shown.stdout : undefined,
      });
      try {
        const params =
          provider === 'aem'
            ? ['-p', 'org=fake-org', '-p', 'site=fake-site']
            : ['-p', 'client_id=fake-client', '-p', 'client_secret=fake-secret'];
        const res = await run('create', ...params);
        assert.equal(res.status, 0, res.stderr);
        assert.equal(res.stdout, provider + ': signed in\n');
        assert.deepEqual(createdTargets(browser.log()), [
          { url: 'about:blank', background: false },
        ]);
        assert.equal(
          requests.some((req) => req.kind === 'oauth' || req.jop === 'create'),
          false
        );
        if (provider === 'linkedin') {
          const form = new URLSearchParams(posts[0].body);
          assert.equal(form.get('client_id'), 'fake-client');
          assert.equal(form.get('client_secret'), 'fake-secret');
        } else {
          assert.match(browser.log(), /fake-org\/fake-site/);
          assert.match(
            browser.log(),
            /redirect_uri=http%3A%2F%2Flocalhost%3A56122%2F\.aem%2Fcli%2Flogin%2Fack/
          );
          assert.deepEqual(
            seals.map((req) => [req.op, req.name, req.value]),
            [['seal', 'AEM_TOKEN', fake]]
          );
          const got = await run('get', '--reveal', '-p', 'org=fake-org', '-p', 'site=fake-site');
          assert.equal(got.status, 0, got.stderr);
          assert.equal(got.stdout, `${placeholder}\n`);
        }
      } finally {
        kernel.terminate();
        await browser.close();
      }
    });
  }
}

test('kernel aem create stops at once when the sign-in tab ends on an error page', {
  skip,
  timeout: 30000,
}, async () => {
  const browser = await stubCdp({
    navigated: pages['an error page'],
    paused: ack,
    pausedAfter: 15000,
  });
  const { kernel, run, seals } = await seven('intercept', { provider: 'aem', browser });
  try {
    const started = Date.now();
    const res = await run('create', '-p', 'org=fake-org', '-p', 'site=fake-site');
    assert.ok(Date.now() - started < 12000);
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /callback via CDP/);
    assert.match(
      res.stderr,
      /\njerk: aem: the sign-in page on admin\.hlx\.page answered HTTP 401\n$/
    );
    assert.doesNotMatch(res.stderr, /fake-org|redirect_uri|state=/);
    assert.match(browser.log(), /Target\.closeTarget/);
    assert.equal(seals.length, 0);
  } finally {
    kernel.terminate();
    await browser.close();
  }
});

for (const [provider, name] of [
  ['gcloud', 'CLOUDSDK_AUTH_ACCESS_TOKEN'],
  ['linkedin', 'LINKEDIN_ACCESS_TOKEN'],
  ['cloudflare', 'CLOUDFLARE_API_TOKEN'],
  ['adobe-aio', 'AEM_EDGE_FUNCTIONS_TOKEN'],
  ['firefly', 'ADOBE_IMS_TOKEN'],
  ['aem', 'AEM_API_KEY'],
]) {
  test(`kernel ${provider} get uses its named vault record before CLI or OAuth config`, {
    skip,
  }, async () => {
    const { kernel, run, requests, posts } = await seven('device', {
      provider,
      records: { [name]: { placeholder, state: 'active' } },
      env: { [name]: '' },
      refused: true,
      providerCli: provider === 'cloudflare' ? 'wrangler' : undefined,
    });
    try {
      const res = await run('get', '--json', '--reveal');
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(JSON.parse(res.stdout), { provider, source: 'sealed', placeholder });
      assert.ok(requests.some((req) => req.op === 'placeholder' && req.name === name));
      assert.equal(
        requests.some((req) => req.op === 'seal' || req.jop === 'status'),
        false
      );
      assert.equal(posts.length, 0);
      await assert.rejects(kernel.readFile('/tmp/minter-call'), { code: 'ENOENT' });
    } finally {
      kernel.terminate();
    }
  });
}

test('kernel OAuth get skips removed named records', { skip }, async () => {
  const { kernel, run, requests } = await seven('device', {
    records: { DEMO_TOKEN: { placeholder, state: 'removed' } },
  });
  try {
    const res = await run('get');
    assert.equal(res.status, 3, res.stderr);
    assert.equal(res.stdout, '');
    assert.ok(requests.some((req) => req.jop === 'status'));
  } finally {
    kernel.terminate();
  }
});

test('kernel OAuth nonempty env still beats a named vault record', { skip }, async () => {
  const envPlaceholder = 'fnox_proxy_999999999999999999999999';
  const { kernel, run, requests } = await seven('device', {
    env: { DEMO_TOKEN: envPlaceholder },
    records: { DEMO_TOKEN: { placeholder, state: 'active' } },
  });
  try {
    const res = await run('get');
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, envPlaceholder + '\n');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].op, 'placeholder');
  } finally {
    kernel.terminate();
  }
});

test('kernel device interval zero still expires a pending authorization', { skip }, async () => {
  const { kernel, run, posts } = await seven('device', { pending: true });
  const start = performance.now();
  try {
    const res = await run('create');
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /device code expired/);
    assert.equal(posts.length, 3);
    assert.ok(performance.now() - start >= 2000);
  } finally {
    kernel.terminate();
  }
});

for (const error of ['invalid_scope', 'fake-sensitive-error-code']) {
  test(`kernel capture keeps only a recognized IdP error code: ${error}`, { skip }, async () => {
    const browser = await stubCdp({
      paused: [
        {
          request: {
            url: callback + '?error=' + error + '&error_description=' + fake,
            method: 'GET',
            headers: {},
          },
        },
      ],
    });
    const { kernel, run, seals } = await seven('intercept', { browser });
    try {
      const res = await run('create');
      assert.equal(res.status, 1, res.stderr);
      assert.match(
        res.stderr,
        error === 'invalid_scope' ? /IdP error: invalid_scope/ : /IdP denied sign-in/
      );
      assert.doesNotMatch(res.stderr, /access-FAKE|fake-sensitive-error-code/);
      assert.equal(seals.length, 0);
    } finally {
      kernel.terminate();
      await browser.close();
    }
  });
}

test('kernel OAuth get preserves pre-existing vault-backed sign-ins', { skip }, async () => {
  const { kernel, run, requests, posts } = await seven('device', {
    sealed: (req) => {
      if (req.op === 'placeholder') return { v: 1, error: { code: 'ENOENT' } };
      assert.equal(req.jop, 'status');
      return { v: 1, exit: 0, placeholder };
    },
  });
  try {
    const res = await run('get', '--json', '--reveal');
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout), { provider: 'demo', source: 'sealed', placeholder });
    assert.equal(requests.filter((req) => req.jop === 'status').length, 1);
    assert.equal(posts.length, 0);
  } finally {
    kernel.terminate();
  }
});

test('kernel OAuth preserves a custom env placeholder only when the vault confirms it', {
  skip,
}, async () => {
  const custom = 'sealed:demo:placeholder';
  const { kernel, run, requests } = await seven('device', {
    env: { DEMO_TOKEN: custom },
    sealed: (req) => {
      assert.equal(req.op, 'placeholder');
      assert.equal(req.name, 'DEMO_TOKEN');
      return { v: 1, placeholder: custom, state: 'active' };
    },
  });
  try {
    const res = await run('get', '--reveal');
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, `${custom}\n`);
    assert.equal(requests.length, 1);
  } finally {
    kernel.terminate();
  }
});

for (const expired of [false, true]) {
  test(`kernel client credentials get seals before storing, expired=${expired}`, {
    skip,
  }, async () => {
    const config = `[providers.demo]
env = ["DEMO_TOKEN"]
[providers.demo.oauth]
mode = "client_credentials"
flow = "client_credentials"
client_id = "fake-client"
client_secret = "fake-secret"
token_url = "https://idp.example.test/token"
`;
    const { kernel, run, posts, seals } = await seven('client_credentials', { config, expired });
    try {
      const first = await run('get', '--reveal');
      assert.equal(first.status, 0, first.stderr);
      assert.equal(first.stdout, `${placeholder}\n`);
      const next = await run('get');
      assert.equal(next.status, 0, next.stderr);
      assert.equal(next.stdout, `${placeholder}\n`);
      assert.equal(posts.length, expired ? 2 : 1);
      assert.equal(seals.length, posts.length);
      assert.equal(new URLSearchParams(posts[0].body).get('grant_type'), 'client_credentials');
      assert.doesNotMatch(
        first.stdout + first.stderr + next.stdout + next.stderr,
        /access-FAKE|refresh-FAKE/
      );
    } finally {
      kernel.terminate();
    }
  });
}

for (const dropDenied of [false, true]) {
  test(`kernel OAuth drop invalidates its local grant only on success, denied=${dropDenied}`, {
    skip,
  }, async () => {
    const { kernel, run } = await seven('device', { dropDenied });
    try {
      assert.equal((await run('create')).status, 0);
      const dropped = await run('drop', '--yes');
      assert.equal(dropped.status, dropDenied ? 1 : 0, dropped.stderr);
      const get = await run('get', '--reveal');
      assert.equal(get.status, dropDenied ? 0 : 3, get.stderr);
      const create = await run('create');
      assert.equal(create.status, 0, create.stderr);
      assert.equal(create.stdout.includes('already signed in'), dropDenied);
    } finally {
      kernel.terminate();
    }
  });
}

for (const mode of ['loopback', 'auto']) {
  for (const wrongState of [false, true]) {
    test(`kernel ${mode} captures callback JSON with CORS and state checking, wrongState=${wrongState}`, {
      skip,
    }, async () => {
      const browser = await stubCdp({
        paused: (authorize) => {
          const state = new URL(authorize).searchParams.get('state');
          const request = (method, origin, url = callback) => ({
            request: {
              url,
              method,
              headers: { Origin: origin },
              postData: JSON.stringify({ authToken: fake, state: wrongState ? 'wrong' : state }),
            },
          });
          return [
            request('POST', 'https://evil.example.test'),
            request('POST', 'https://idp.example.test', `${callback}-wrong`),
            request('OPTIONS', 'https://idp.example.test'),
            {
              request: {
                url: callback,
                method: 'POST',
                headers: { Origin: 'https://idp.example.test' },
                postData: 'x'.repeat(65537),
              },
            },
            request('POST', 'https://idp.example.test'),
          ];
        },
      });
      const config = `[providers.demo]
env = ["DEMO_TOKEN"]
cors_origins = ["https://idp.example.test"]
[providers.demo.oauth]
mode = "${mode}"
flow = "implicit"
authorize_url = "https://idp.example.test/authorize?redirect_uri={redirect_uri}&state={state}"
client_id = "fake-client"
redirect_uri = "${callback}"
capture = { at = "callback", from = "body", param = "authToken" }
timeout = "3s"
`;
      const { kernel, run, seals } = await seven(mode, { browser, config });
      try {
        const res = await run('create');
        assert.equal(res.status, wrongState ? 1 : 0, res.stderr);
        assert.equal(seals.length, wrongState ? 0 : 1);
        if (wrongState) assert.match(res.stderr, /state mismatch/);
        else assert.equal(seals[0].value, fake);
        assert.doesNotMatch(res.stdout + res.stderr, /access-FAKE|refresh-FAKE/);
        const commands = browser
          .log()
          .split('\n')
          .filter((line) => line.startsWith('>> '))
          .map((line) => JSON.parse(line.slice(3)));
        const replies = commands.filter((msg) => msg.method === 'Fetch.fulfillRequest');
        assert.deepEqual(
          replies.map((msg) => msg.params.responseCode),
          [204, 200]
        );
        assert.ok(
          replies[0].params.responseHeaders.some(
            (h) =>
              h.name === 'Access-Control-Allow-Origin' && h.value === 'https://idp.example.test'
          )
        );
        assert.equal(commands.filter((msg) => msg.method === 'Fetch.failRequest').length, 3);
        assert.match(browser.log(), /Target.closeTarget/);
      } finally {
        kernel.terminate();
        await browser.close();
      }
    });
  }
}

test('kernel device flow uses outbound HTTPS and persists only a sealed grant', {
  skip,
}, async () => {
  const { kernel, posts, seals, run } = await seven('device');
  try {
    const created = await run('create');
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, 'demo: signed in\n');
    assert.match(created.stderr, /CODE-FAKE/);
    assert.doesNotMatch(created.stdout + created.stderr, /access-FAKE|refresh-FAKE/);
    assert.equal(posts.length, 3);
    assert.equal(seals[0].name, 'DEMO_TOKEN');
    assert.equal(seals[0].accessToken, fake);
    assert.equal(seals[0].refreshToken, refresh);
    const tmp = await kernel.root.getDirectoryHandle('tmp');
    const state = await tmp.getDirectoryHandle('oauth-state');
    const managed = await state.getDirectoryHandle('oauth-managed');
    const grants = await managed.getDirectoryHandle('grants');
    for await (const handle of grants.values()) {
      const metadata = await (await handle.getFile()).text();
      assert.doesNotMatch(metadata, /access-FAKE|refresh-FAKE/);
      assert.match(metadata, /fnox_proxy_/);
    }
    const get = await run('get', '--json', '--reveal');
    assert.equal(get.status, 0, get.stderr);
    assert.deepEqual(JSON.parse(get.stdout), {
      provider: 'demo',
      source: 'oauth',
      placeholder,
      expires_at: seals[0].expiresAt / 1000,
      state: 'ready',
      refreshable: true,
    });
    assert.equal(
      (await run('create')).stdout,
      'demo: already signed in; use --force to sign in again\n'
    );
    assert.equal(posts.length, 3);
  } finally {
    kernel.terminate();
  }
});

for (const mode of ['loopback', 'auto', 'intercept']) {
  test(`kernel OAuth ${mode} captures the browser redirect without a kernel listener`, {
    skip,
  }, async () => {
    const browser = await stubCdp({
      paused: (authorize) => {
        const state = new URL(authorize).searchParams.get('state');
        return [
          {
            request: {
              url: `${callback}?code=fake-code&state=${state}`,
              method: 'GET',
              headers: {},
            },
          },
        ];
      },
    });
    const { kernel, posts, run } = await seven(mode, { browser });
    try {
      const res = await run('create');
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout, 'demo: signed in\n');
      assert.doesNotMatch(res.stdout + res.stderr, /access-FAKE|refresh-FAKE|fake-code/);
      const form = new URLSearchParams(posts[0].body);
      assert.equal(form.get('redirect_uri'), callback);
      assert.equal(form.get('code'), 'fake-code');
      assert.ok(form.get('code_verifier'));
      assert.match(browser.log(), /Fetch.fulfillRequest|Fetch.failRequest/);
      assert.match(browser.log(), /Target.closeTarget/);
      assert.equal((await run('get')).stdout, `${placeholder}\n`);
    } finally {
      kernel.terminate();
      await browser.close();
    }
  });
}

for (const options of [{ refused: true }, { denied: true }, { expired: true }]) {
  test(`kernel OAuth fails safely: ${JSON.stringify(options)}`, { skip }, async () => {
    const { kernel, run } = await seven('device', options);
    try {
      const res = await run('create', '--force');
      assert.equal(res.status, options.expired ? 0 : 1, res.stderr);
      assert.doesNotMatch(res.stdout + res.stderr, /access-FAKE|refresh-FAKE/);
      const get = await run('get', '--reveal');
      assert.equal(get.status, 3, get.stderr);
      assert.equal(get.stdout, '');
    } finally {
      kernel.terminate();
    }
  });
}
