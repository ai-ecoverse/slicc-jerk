const frame = 'T1';

function request(id, url, redirectResponse) {
  return {
    method: 'Network.requestWillBeSent',
    params: {
      requestId: id,
      loaderId: id,
      type: 'Document',
      frameId: frame,
      documentURL: url,
      request: { url, method: 'GET', headers: {} },
      ...(redirectResponse ? { redirectResponse } : {}),
    },
  };
}

function response(id, url, status, type = 'Document', headers = {}) {
  return {
    method: 'Network.responseReceived',
    params: {
      requestId: id,
      loaderId: id,
      type,
      frameId: frame,
      response: { url, status, headers: { 'content-type': 'text/plain', ...headers } },
    },
  };
}

function commit(id, url) {
  return {
    method: 'Page.frameNavigated',
    params: { frame: { id: frame, loaderId: id, url, securityOrigin: new URL(url).origin } },
  };
}

const load = { method: 'Page.loadEventFired', params: {} };

function page(id, url, status, headers) {
  return [request(id, url), response(id, url, status, 'Document', headers), commit(id, url), load];
}

function redirected(id, from, to) {
  return request(id, to, { url: from, status: 302, headers: { Location: to } });
}

const idp = 'https://ims.example.test/authorize';

export const pages = {
  'an error page': (authorize) => page('D1', authorize, 401),
  "the browser's own error page": (authorize) => [
    request('D1', authorize),
    response('D1', authorize, 503),
    {
      method: 'Page.frameNavigated',
      params: {
        frame: {
          id: frame,
          loaderId: 'D2',
          url: 'chrome-error://chromewebdata/',
          securityOrigin: '://',
          unreachableUrl: authorize,
        },
      },
    },
    load,
  ],
  'a redirect chain': (authorize) => {
    const hop = `${new URL(authorize).origin}/login/hop`;
    return [
      request('D1', authorize),
      redirected('D1', authorize, hop),
      redirected('D1', hop, idp),
      response('D1', idp, 200),
      commit('D1', idp),
      load,
    ];
  },
  'a subresource 404': (authorize) => {
    const asset = `${new URL(authorize).origin}/favicon.ico`;
    return [...page('D1', authorize, 200), response('R1', asset, 404, 'Image')];
  },
  'an identity provider 401': (authorize) => [
    request('D1', authorize),
    redirected('D1', authorize, idp),
    response('D1', idp, 401),
    commit('D1', idp),
    load,
  ],
  'a challenge 403': (authorize) => page('D1', authorize, 403, { 'cf-mitigated': 'challenge' }),
  'an error page that navigates on': (authorize) => [
    ...page('D1', authorize, 401),
    ...page('D2', idp, 200),
  ],
};

export function ack(authorize) {
  const url = new URL(authorize);
  return [
    {
      request: {
        url: url.searchParams.get('redirect_uri'),
        method: 'POST',
        headers: { Origin: url.origin, 'Content-Type': 'application/json' },
        postData: JSON.stringify({ state: url.searchParams.get('state'), authToken: TOKEN }),
      },
    },
  ];
}

export const TOKEN =
  'eyJhbGciOiJub25lIn0.eyJqdGkiOiJ0ZXN0LWp0aS0yIiwiZXhwIjo5OTk5OTk5OTk5LCJzdWIiOiJvcmcvc2l0ZSJ9.';
