// On a phone, FronkChain runs in Termux, and a phone restarts whenever it likes. So there it's one word to start it again: fronk.
// Termux says so each time it's opened, too. Both are little files of our own in Termux, and nothing else is touched.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const OURS = '# made by FronkChain', quote = s => `'${s.replaceAll("'", "'\\''")}'`;
export const onPhone = (env = process.env) => !!env.PREFIX && /com\.termux/.test(env.PREFIX);
/** Writes the word and the reminder. Returns whether the word works. Leaves a command of that name alone if it isn't ours. */
export function oneWord(root, env = process.env) {
  if (!onPhone(env)) return false; const word = path.join(env.PREFIX, 'bin', 'fronk'), hint = path.join(env.PREFIX, 'etc', 'profile.d', 'fronk.sh');
  const put = (file, text, mode) => { const was = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null; if (was !== null && !was.includes(OURS)) return false; if (was !== text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); fs.chmodSync(file, mode); } return true; };
  try {
    if (!put(word, `#!${path.join(env.PREFIX, 'bin', 'sh')}\n${OURS}: starts it, or does what you type behind it\ncd ${quote(root)} || exit 1\n[ $# -eq 0 ] && termux-wake-lock 2>/dev/null\nexec node fronk.js "$@"\n`, 0o755)) return false;
    put(hint, `${OURS}: a reminder when Termux opens\ncase $- in *i*) [ -f ${quote(path.join(root, 'fronk.js'))} ] && ! pgrep -f 'fronk[.]js' >/dev/null 2>&1 && printf '\\nTo start FronkChain, type  fronk  and press Enter.\\n\\n' ;; esac\ntrue\n`, 0o644);
    return true;
  } catch { return false; }
}

const HOW = { fronk: 'Open Termux, type <code>fronk</code> and press Enter.', phone: 'Open Termux and enter<br><code>cd ~/fronkchain &amp;&amp; termux-wake-lock; node fronk.js</code>', win32: 'Open “Start FronkChain (Windows)” in the FronkChain folder.', darwin: 'Open “Start FronkChain (Mac)” in the FronkChain folder.' };
const LOOK = "const look=()=>fetch('/app.webmanifest').then(r=>{if(r.ok)location.reload()}).catch(()=>{});setInterval(look,3000);addEventListener('visibilitychange',look)";
/** With the node off, a browser would only say "connection refused". So it keeps this one small page, and shows it then.
 *  It changes nothing else: it holds no data, keeps no answers, and lets everything through that the node still answers. */
export const away = starts => `const page=${JSON.stringify(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>FronkChain isn’t running</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:30em;margin:18vh auto 0;padding:0 24px}h1{font-size:26px;line-height:1.2}code{font-size:1.1em;font-weight:700}</style><h1>FronkChain isn’t running</h1><p>${HOW[starts] ?? 'Start it again with <code>node fronk.js</code> in the FronkChain folder.'}</p><p>This page comes back by itself then. If it asks for a code, you’ll find it where FronkChain runs.</p><p>Your wallets are safe.</p><script>${LOOK}</script></html>`)};
addEventListener('install',()=>skipWaiting());addEventListener('activate',e=>e.waitUntil(clients.claim()));
addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>new Response(page,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${crypto.createHash('sha256').update(LOOK).digest('base64')}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}})))});
`;
