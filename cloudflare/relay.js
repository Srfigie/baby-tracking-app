export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const headers = new Headers({
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'Vary': 'Origin',
    });
    const error = (status, message) => Response.json({ok:false,error:message}, {status,headers});

    if (new URL(request.url).pathname !== '/') return error(404, 'Relay endpoint not found.');
    if (origin && origin !== env.APP_ORIGIN) return error(403, 'Origin is not allowed.');
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    if (request.method !== 'POST') return error(405, 'Send a POST request.');
    if (!/^text\/plain(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
      return error(415, 'Expected a text/plain request.');
    }
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(env.APPS_SCRIPT_URL || '')) {
      return error(503, 'The relay is missing its Apps Script deployment URL.');
    }

    const body = await request.text();
    let readOnly = false;
    try {
      readOnly = JSON.parse(body)?.action === 'read';
    } catch {}

    const response = await forward(env.APPS_SCRIPT_URL, body, readOnly ? 8000 : 25000, headers, error);
    if (readOnly && response.status === 502) {
      return forward(env.APPS_SCRIPT_URL, body, 15000, headers, error);
    }
    return response;
  },
};

async function forward(url, body, timeout, headers, error) {
  let stage = 'send the request to Apps Script';
  try {
    const signal = AbortSignal.timeout(timeout);
    const upstream = await fetch(url, {
      method: 'POST',
      body,
      headers: {'Content-Type': 'text/plain;charset=utf-8'},
      redirect: 'manual',
      signal,
    });
    let response = upstream;
    if (upstream.status === 302 || upstream.status === 303) {
      stage = 'follow the Apps Script response redirect';
      const redirectUrl = upstream.headers.get('Location');
      if (!redirectUrl) return error(502, 'Apps Script did not include a response redirect URL.');
      const location = new URL(redirectUrl);
      if (location.origin !== 'https://script.googleusercontent.com' || location.pathname !== '/macros/echo') {
        return error(502, 'Apps Script returned an unexpected redirect.');
      }
      response = await fetch(location.href, {redirect:'manual',signal});
      if (response.status >= 300 && response.status < 400) {
        return error(502, 'The Apps Script response host returned an additional redirect.');
      }
    }
    if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get('Content-Type') || '')) {
      return error(502, 'Apps Script did not return JSON.');
    }
    stage = 'read the Apps Script response';
    return Response.json(await response.json(), {headers});
  } catch {
    return error(502, `The relay could not ${stage}.`);
  }
}
