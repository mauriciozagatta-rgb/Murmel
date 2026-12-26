// Holt die Ringdaten bei Ultrahuman und schreibt eine kleine ring.json fuer Murmel.
// Gespeichert werden nur Tageswerte und der Puls waehrend gestarteter Workouts, keine Bettzeiten.
import fs from 'node:fs';
const API = 'https://partner.ultrahuman.com/api/v1/partner/daily_metrics', STEP = 5;
const med = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
const n = (v, d = 0) => typeof v === 'number' && isFinite(v) ? +v.toFixed(d) : null;
export const dayKey = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(t);

export function compact(json) {
  const m = {}; for (const x of Object.values((json.data && json.data.metrics) || {}).flat()) if (x && x.type) m[x.type.toLowerCase()] = x.object || {};
  const s = m.sleep || {}, stage = k => { const q = (s.sleep_stages || []).find(x => x.type === k); return q ? n(q.stage_time / 60) : null; };
  const d = {
    sl: n(s.total_sleep && s.total_sleep.minutes), sc: n(s.sleep_score && s.sleep_score.score), deep: stage('deep_sleep'), light: stage('light_sleep'), rem: stage('rem_sleep'), awake: stage('awake'),
    hrv: n(m.avg_sleep_hrv && m.avg_sleep_hrv.value), rhr: n(m.sleep_rhr && m.sleep_rhr.value), rec: n(m.recovery_index && m.recovery_index.value),
    temp: n(s.average_body_temperature && s.average_body_temperature.celsius, 2), steps: n(m.steps && m.steps.total), act: n(m.active_minutes && m.active_minutes.value), vo2: n(m.vo2_max && m.vo2_max.value, 1),
  };
  for (const k of Object.keys(d)) if (d[k] == null) delete d[k];
  if (!d.sl) for (const k of ['sl', 'sc', 'deep', 'light', 'rem', 'awake', 'hrv', 'rhr', 'rec', 'temp']) delete d[k];
  // Im gestarteten Workout misst der Ring alle paar Sekunden, sonst nur alle paar Minuten.
  const v = ((m.hr && m.hr.values) || []).filter(x => x.value > 0).sort((a, b) => a.timestamp - b.timestamp), runs = []; let c = [];
  const end = () => { if (c.length > 100 && c[c.length - 1].timestamp - c[0].timestamp >= 600) runs.push(c); c = []; };
  for (const x of v) { if (c.length && x.timestamp - c[c.length - 1].timestamp > 90) end(); c.push(x); }
  end();
  return { last: v.length ? v[v.length - 1].timestamp : 0, d, runs: runs.map(r => {
    const s0 = r[0].timestamp, b = []; for (const x of r) (b[Math.floor((x.timestamp - s0) / STEP)] ||= []).push(x.value);
    return { s: s0, hr: Array.from(b, q => q ? Math.round(med(q)) : 0) };
  }) };
}
export function merge(old, key, c) {
  if (c.last > (old.sync || 0)) old.sync = c.last; // letzter Puls: so weit hat der Ring synchronisiert
  if (Object.keys(c.d).length) old.days[key] = { ...old.days[key], ...c.d };
  for (const r of c.runs) { const e = r.s + r.hr.length * STEP; old.runs = old.runs.filter(q => q.s >= e || q.s + q.hr.length * STEP <= r.s); old.runs.push(r); }
  old.runs.sort((a, b) => a.s - b.s);
}
async function main() {
  const token = (process.env.ULTRAHUMAN_TOKEN || '').trim(); if (!token) throw new Error('Das Secret ULTRAHUMAN_TOKEN fehlt.');
  const file = process.argv[2] || 'ring.json'; let out = { v: 1, step: STEP, days: {}, runs: [] };
  if (fs.existsSync(file)) out = JSON.parse(fs.readFileSync(file, 'utf8'));
  const back = Object.keys(out.days).length ? 4 : 45, now = Date.now(); let ok = 0;
  for (let i = back - 1; i >= 0; i--) {
    const key = dayKey(now - i * 864e5), r = await fetch(API + '?date=' + key, { headers: { Authorization: token } });
    if (r.status === 401 || r.status === 403) throw new Error('Ultrahuman lehnt den Token ab (' + r.status + ').');
    if (!r.ok) { console.log(key, 'Fehler', r.status); continue; }
    merge(out, key, compact(await r.json())); ok++;
  }
  if (!ok) throw new Error('Kein Tag konnte geladen werden.');
  const cut = now / 1000 - 180 * 86400, lim = dayKey(now - 400 * 864e5);
  out.runs = out.runs.filter(r => r.s > cut); for (const k of Object.keys(out.days)) if (k < lim) delete out.days[k];
  out.updated = now; fs.writeFileSync(file, JSON.stringify(out)); console.log(ok, 'Tage geladen,', Object.keys(out.days).length, 'Tage und', out.runs.length, 'Workouts gespeichert.');
}
if (process.argv[1] && import.meta.url === 'file://' + fs.realpathSync(process.argv[1])) main().catch(e => { console.error(e.message); process.exit(1); });
