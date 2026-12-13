// Runs the part of YouTube's player that unscrambles a stream link (lib/youtube.js), away from the server: a node of its
// own, started for this one answer with Node's permission model (no writing files, no network, no programs, no workers),
// no environment, an empty working folder, and inside it a fresh vm context with a time limit.
// stdin: {"code": "...", "n": "...", "sp": "...", "sig": "..."}   stdout: {"ok": true, "sig": "...", "n": "..."} | {"ok": false, "error": "..."}
import vm from 'node:vm';

const chunks = [];
process.stdin.on('data', (d) => chunks.push(d));
process.stdin.on('end', () => {
  let out;
  try {
    const job = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const q = (v) => JSON.stringify(String(v || ''));
    const r = vm.runInNewContext(`(() => {\n${String(job.code)}\nreturn process(${q(job.n)}, ${q(job.sp)}, ${q(job.sig)});\n})()`, Object.create(null), { timeout: 4000 });
    const str = (v) => (typeof v === 'string' ? v : undefined);
    out = { ok: true, sig: str(r && r.sig), n: str(r && r.n) };
  } catch (e) { out = { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
  process.stdout.write(JSON.stringify(out));
});
