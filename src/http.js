// HTTPS-Abruf mit Host-Allowlist, ohne Redirects, mit Timeout, Grössenlimit und Wiederholung.
const STATIC_HOSTS = ['data.geo.admin.ch', 'rgw.cscs.ch', 'api3.geo.admin.ch'];
const MAX_BYTES = 60 * 1024 * 1024;

// Ziele der Ingest-URLs kommen aus der Umgebung und werden zusätzlich erlaubt
const hosts = new Set(STATIC_HOSTS);
function allowUrl(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('nur HTTPS erlaubt: ' + u.hostname);
  hosts.add(u.hostname);
}

async function once(url, opt) {
  const res = await fetch(url, { ...opt, redirect: 'error', signal: AbortSignal.timeout(opt.timeout || 60000) });
  const chunks = [];
  let size = 0;
  for await (const c of res.body) {
    size += c.length;
    if (size > MAX_BYTES) throw new Error('Antwort zu gross');
    chunks.push(c);
  }
  const body = Buffer.concat(chunks);
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status}: ${body.toString('utf8', 0, 300)}`);
    e.status = res.status;
    throw e;
  }
  return body;
}

// body als Funktion: wird bei jeder Wiederholung neu erzeugt (FormData ist nur einmal lesbar)
async function request(url, opt = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !hosts.has(u.hostname)) throw new Error('Host nicht erlaubt: ' + u.hostname);
  for (let i = 0; ; i++) {
    try {
      const body = typeof opt.body === 'function' ? opt.body() : opt.body;
      return await once(url, { ...opt, body });
    } catch (e) {
      // 4xx wiederholen bringt nichts; Query weglassen, sie enthält Signaturen
      if (i >= 3 || (e.status >= 400 && e.status < 500)) throw new Error(`${u.hostname}${u.pathname}: ${e.message}${e.cause ? ` (${e.cause.message})` : ''}`);
      await new Promise(r => setTimeout(r, 1000 * 2 ** i));
    }
  }
}

module.exports = { request, allowUrl };
