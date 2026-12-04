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

    try {
      const signal = AbortSignal.timeout(25000);
      const upstream = await fetch(env.APPS_SCRIPT_URL, {
        method: 'POST',
        body: request.body,
        headers: {'Content-Type': 'text/plain;charset=utf-8'},
        redirect: 'manual',
        signal,
      });
      let response = upstream;
      if (upstream.status === 302 || upstream.status === 303) {
        const location = new URL(upstream.headers.get('Location'));
        if (location.origin !== 'https://script.googleusercontent.com' || location.pathname !== '/macros/echo') {
          return error(502, 'Apps Script returned an unexpected redirect.');
        }
        response = await fetch(location, {redirect:'error',signal});
      }
      if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get('Content-Type') || '')) {
        return error(502, 'Apps Script did not return JSON.');
      }
      return Response.json(await response.json(), {headers});
    } catch {
      return error(502, 'The relay could not complete the Apps Script request.');
    }
  },
};
