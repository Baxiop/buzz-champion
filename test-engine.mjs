// Parties complètes jouées par des robots, en temps simulé
import { Engine, newState, getQ, optionsOf } from './engine.js';
import { THEMES, RIDDLES } from './questions.js';
let bad = 0;
const all = THEMES.flatMap((t, i) => t.q.map((q, j) => [i + '-' + j, q[0]])).concat(RIDDLES.map((r, i) => ['r' + i, r.a]));
for (const [id, t] of all) { const o = optionsOf(id); if (o.length !== 4 || new Set(o).size !== 4 || o.some(x => !x)) { bad++; console.log('question', t, o); } }
for (const r of RIDDLES) if (r.c.length !== 4) { bad++; console.log('indices', r.a); }
for (const t of THEMES) for (const q of t.q) if (![1, 2, 3].includes(q[5]) || q.length !== 6) { bad++; console.log('niveau', q[0]); }
if (new Set(all.map(x => x[1])).size !== all.length) { bad++; console.log('doublon'); }
console.log(all.length - RIDDLES.length, 'questions,', RIDDLES.length, 'énigmes, niveaux', [1, 2, 3].map(d => THEMES.flatMap(t => t.q).filter(q => q[5] === d).length));
const stat = {};
for (let run = 0; run < 1200; run++) {
  const n = 2 + run % 5, drop = run % 4 === 3, skill = .35 + Math.random() * .55, lazy = run % 50 === 0;
  let now = 1e6; const e = new Engine(newState('c0'), now), gone = new Set();
  for (let i = 0; i < n; i++) e.join('c' + i, 'J', now);
  if (e.join('x', 'z', now) !== (n < 6)) { bad++; console.log('max 6 KO'); }
  e.leave('x'); e.act('c1', { a: 'start', ph: e.S.P.id }, now); if (e.S.P.k !== 'lobby') { bad++; console.log('start par un non-chef'); }
  e.act('c0', { a: 'start', ph: e.S.P.id }, now); const start = now, ks = new Set();
  while (e.S.P.k !== 'end' && now - start < 4e6) {
    now += 100; const P = e.S.P; ks.add(P.k);
    for (let i = 0; i < n; i++) {
      const c = 'c' + i; if (gone.has(c)) continue; e.alive(c, now);
      if (drop && i && Math.random() < .0004) { gone.add(c); continue; }
      if (lazy) continue;
      const v = Math.random() < skill ? 0 : 1 + Math.floor(Math.random() * 3), ph = P.id;
      if ('qf'.includes(P.k) && Math.random() < .012) e.act(c, { a: 'buzz', ph, e: e.el(now) }, now);
      if ((P.k === 'ans' && Math.random() < .05)) e.act(c, { a: 'choose', ph, v }, now);
      if (P.k === 'run' && Math.random() < .035) e.act(c, { a: 'choose', ph, v, i: P.i }, now);
      if (P.k === 'pick' && Math.random() < .03) e.act(c, { a: 'theme', ph, v: P.opts[0] }, now);
    }
    e.tick(now);
    e.S = JSON.parse(JSON.stringify(e.S)); // comme après un changement de chef
  }
  if (e.S.P.k !== 'end' || !e.pl(e.S.P.win)) { bad++; console.log('partie bloquée', n, e.S.P); }
  if (!drop && !lazy) (stat[n] ??= []).push((now - start) / 60000);
  if (!drop && ![...'intro q ans rev rank pick run ran f'.split(' ')].every(k => ks.has(k)) && !lazy) { bad++; console.log('phase manquante', [...ks]); }
}
for (const n in stat) { const a = stat[n].sort((x, y) => x - y); console.log(n, 'joueurs : durée médiane', a[a.length >> 1].toFixed(1), 'min, max', a.at(-1).toFixed(1)); }
console.log(bad ? bad + ' PROBLÈMES' : 'TOUT EST BON'); process.exit(bad ? 1 : 0);
