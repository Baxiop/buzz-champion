// Moteur du jeu, exécuté chez le joueur « chef » ; les autres reçoivent l'état complet.
import { THEMES, RIDDLES } from './questions.js';

export const MAX = 6, CPS = 26, CLUE = 7000, GOAL1 = 9, GOAL3 = 12, CAP1 = 22, CAP3 = 14;
export const QUOTA = { 2: 2, 3: 3, 4: 3, 5: 4, 6: 4 };
const WINDOW = 350; // on attend un peu les autres buzz pour ne pas avantager la meilleure connexion

export const getQ = id => { const [t, i] = id.split('-').map(Number); return THEMES[t].q[i]; };
export const themeOf = id => THEMES[id.split('-')[0]].n;
// Choix affichés : l'indice 0 est toujours la bonne réponse, « ch » donne l'ordre à l'écran
export const optionsOf = id => id[0] === 'r' ? [RIDDLES[id.slice(1)].a, ...RIDDLES[id.slice(1)].f] : getQ(id).slice(1, 5);
export const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const order = () => shuffle([0, 1, 2, 3]);

export const newState = host => ({ epoch: 1, seq: 0, host, players: [], used: [], games: 0, pid: 0, P: { k: 'lobby', id: 0, dur: 0 }, g: null });

export class Engine {
  constructor(S, now, elapsed = 0) { this.S = S; this.t0 = now - elapsed; this.dirty = true; this.buzz = null; this.seen = {}; S.players.forEach(p => this.seen[p.id] = now); }
  el(now) { return now - this.t0; }
  set(k, dur, data, now) { this.S.P = { k, id: this.S.P.id + 1, dur, ...data }; this.t0 = now; this.buzz = null; this.fbUntil = 0; this.dirty = true; }
  pl(id) { return this.S.players.find(p => p.id === id); }
  get inGame() { return this.S.players.filter(p => !p.spec); }

  join(cid, name, now) {
    const S = this.S;
    let p = S.players.find(p => p.cid === cid);
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 14) || 'Joueur';
    if (!p) {
      p = S.players.find(p => !p.on && p.name.toLowerCase() === name.toLowerCase()); // retour après une coupure
      if (p) p.cid = cid;
      else {
        if (S.players.length >= MAX) { // un absent libère sa place s'il ne joue pas
          const i = S.players.findIndex(p => !p.on && (p.spec || S.P.k === 'lobby' || S.P.k === 'end'));
          if (i < 0) return false;
          S.players.splice(i, 1);
        }
        let n = name, i = 2;
        while (S.players.some(p => p.name.toLowerCase() === n.toLowerCase())) n = name.slice(0, 12) + ' ' + i++;
        const free = [0, 1, 2, 3, 4, 5].find(c => !S.players.some(p => p.col === c));
        p = { id: ++S.pid, cid, name: n, col: free, wins: 0, spec: S.P.k !== 'lobby' };
        S.players.push(p);
      }
    }
    p.on = true; this.seen[p.id] = now; this.dirty = true;
    return true;
  }
  alive(cid, now) { const p = this.S.players.find(p => p.cid === cid); if (p) { this.seen[p.id] = now; if (!p.on) { p.on = true; this.dirty = true; } } }
  leave(cid) {
    const S = this.S, p = S.players.find(p => p.cid === cid);
    if (!p) return;
    if (S.P.k === 'lobby' || p.spec) S.players = S.players.filter(x => x !== p); else p.on = false;
    this.dirty = true;
  }

  act(cid, m, now) {
    const { S } = this, P = S.P, p = S.players.find(p => p.cid === cid);
    if (!p || m.ph !== P.id) return;
    if (m.a === 'start' && cid === S.host && P.k === 'lobby') return this.start(now);
    if (m.a === 'again' && cid === S.host && P.k === 'end') return this.lobby(now);
    if (m.a === 'buzz' && (P.k === 'q' || P.k === 'f') && this.canBuzz(p.id)) {
      const e = Math.max(0, Math.min(Number(m.e) || 0, this.el(now)));
      if (!this.buzz) this.buzz = { by: p.id, e, until: now + WINDOW };
      else if (e < this.buzz.e) Object.assign(this.buzz, { by: p.id, e });
      return;
    }
    if (m.a === 'theme' && P.k === 'pick' && P.who === p.id && P.opts.includes(m.v)) return this.play(m.v, now);
    if (m.a === 'choose' && [0, 1, 2, 3].includes(m.v)) {
      if (P.k === 'ans' && P.by === p.id && !P.bad.includes(m.v)) return this.answer(m.v, now);
      if (P.k === 'run' && P.who === p.id && m.i === P.i && !P.fb) return this.runAnswer(m.v, now);
    }
  }

  canBuzz(id) {
    const { P, g } = this.S;
    if (!g || P.out?.includes(id)) return false;
    return P.k === 'q' ? id in g.s1 && !g.qual.includes(id) : P.k === 'f' ? id in g.s3 : false;
  }
  contenders() { return this.inGame.filter(p => p.on && this.canBuzz(p.id)); }

  tick(now) {
    const { S } = this;
    for (const p of S.players) {
      const gone = now - (this.seen[p.id] ??= now);
      if (p.on && gone > 11000 && p.cid !== S.host) { p.on = false; this.dirty = true; }
    }
    if (S.P.k === 'lobby') {
      const keep = S.players.filter(p => p.on || now - this.seen[p.id] < 25000);
      if (keep.length !== S.players.length) { S.players = keep; this.dirty = true; }
      return;
    }
    const P = S.P;
    if (this.buzz && now >= this.buzz.until) {
      const { by, e } = this.buzz;
      return this.set('ans', 7000, { by, q: P.q, ch: P.ch, bad: P.bad, out: P.out, pts: P.k === 'f' ? this.finalPts(P.read + e) : P.pts, read: P.read + e, fin: P.k === 'f' }, now);
    }
    if (P.k === 'run' && P.fb) {
      this.fbUntil ||= now + (P.fb.ok ? 550 : 1300);
      if (now >= this.fbUntil) {
        this.fbUntil = 0; P.fb = null; this.dirty = true;
        if (P.streak >= 4 || P.i + 1 >= P.qs.length) return this.endRun(now);
        P.i++;
      }
    }
    if (P.dur && !this.buzz && this.el(now) >= P.dur) this.next(now);
  }

  next(now) {
    const { S } = this, { P, g } = S;
    switch (P.k) {
      case 'intro': return P.r === 1 ? this.ask(now) : P.r === 2 ? this.pick(now) : this.riddle(now);
      case 'q': case 'f': return this.reveal(null, 0, now);
      case 'ans': return this.answer(-1, now);
      case 'no': return this.resume(now);
      case 'rev': return P.fin ? this.riddle(now) : this.ask(now);
      case 'pick': return this.play(shuffle(P.opts)[0], now);
      case 'run': return this.endRun(now);
      case 'ran': g.turn++; return this.pick(now);
      case 'rank': return this.set('intro', 7000, { r: P.r + 1 }, now);
    }
  }

  lobby(now) { this.S.g = null; this.S.players.forEach(p => p.spec = false); this.set('lobby', 0, {}, now); }
  start(now) {
    const S = this.S, on = S.players.filter(p => p.on);
    if (on.length < 2) return;
    S.players = on; on.forEach(p => p.spec = false); S.games++;
    S.g = { n: on.length, s1: Object.fromEntries(on.map(p => [p.id, 0])), qual: [], asked: 0, res: {}, themes: [], turn: 0, order: [], s3: {}, askedF: 0 };
    this.set('intro', 7000, { r: 1 }, now);
  }

  draw(list) { // préfère les questions jamais vues
    const S = this.S;
    let free = list.filter(id => !S.used.includes(id));
    if (!free.length) { S.used = S.used.filter(id => !list.includes(id)); free = list; }
    const id = shuffle(free)[0]; S.used.push(id); return id;
  }

  // Manche 1
  ask(now) {
    const g = this.S.g, quota = QUOTA[g.n], goal = quota === g.n ? 1 : quota;
    const left = this.inGame.filter(p => p.on && !g.qual.includes(p.id)).length;
    if (g.qual.length >= goal || g.asked >= CAP1 || left === 0 || (left === 1 && this.inGame.filter(p => p.on).length === 1)) return this.endOne(now);
    const pts = g.asked % 3 + 1; g.asked++;
    const ids = THEMES.flatMap((t, ti) => t.q.map((q, i) => [q[5], ti + '-' + i])).filter(x => x[0] === pts).map(x => x[1]);
    const free = ids.filter(id => !this.S.used.includes(id));
    // les questions à 3 points sont rares : on complète avec celles à 2
    const pool = pts === 3 && free.length < 3 ? THEMES.flatMap((t, ti) => t.q.map((q, i) => [q[5], ti + '-' + i])).filter(x => x[0] >= 2).map(x => x[1]) : ids;
    const q = this.draw(pool);
    this.set('q', getQ(q)[0].length / CPS * 1000 + 8000, { q, ch: order(), pts, out: [], bad: [], read: 0 }, now);
  }
  endOne(now) {
    const g = this.S.g, rest = this.inGame.map(p => p.id).filter(id => !g.qual.includes(id)).sort((a, b) => g.s1[b] - g.s1[a]);
    const rank = [...g.qual, ...rest];
    g.order = rank.slice(0, QUOTA[g.n]);
    g.bonus = QUOTA[g.n] === g.n ? rank[0] : 0; // à 2 ou 3 joueurs, personne n'est éliminé : le premier prend 1 point d'avance
    this.set('rank', 8000, { r: 1, rank, keep: g.order.length }, now);
  }

  // Buzz : réponse, erreur, reprise
  answer(v, now) {
    const { P, g } = this.S;
    if (v === 0) {
      const s = P.fin ? g.s3 : g.s1;
      s[P.by] = Math.min(P.fin ? GOAL3 : GOAL1, s[P.by] + P.pts);
      if (!P.fin && s[P.by] >= GOAL1) g.qual.push(P.by);
      return this.reveal(P.by, P.pts, now);
    }
    const s = P.fin ? g.s3 : g.s1, lost = s[P.by] > 0 ? 1 : 0; // buzzer au hasard a un prix
    s[P.by] -= lost;
    this.set('no', 1700, { lost, by: P.by, pick: v, q: P.q, ch: P.ch, pts: P.pts, out: [...P.out, P.by], bad: v < 0 ? P.bad : [...P.bad, v], read: P.read, fin: P.fin }, now);
  }
  resume(now) {
    const P = this.S.P, len = P.fin ? 4 * CLUE + 5000 : getQ(P.q)[0].length / CPS * 1000 + 8000;
    this.set(P.fin ? 'f' : 'q', Math.max(5000, len - P.read), { q: P.q, ch: P.ch, pts: P.pts, out: P.out, bad: P.bad, read: P.read }, now);
    if (!this.contenders().length || P.bad.length >= 3) this.reveal(null, 0, now);
  }
  reveal(by, pts, now) {
    const P = this.S.P;
    this.set('rev', by ? 3800 : 4500, { by, pts, q: P.q, ch: P.ch, bad: P.bad, fin: P.fin || P.k === 'f' }, now);
  }

  // Manche 2
  pick(now) {
    const g = this.S.g;
    while (g.turn < g.order.length && !this.pl(g.order[g.turn])?.on) { g.res[g.order[g.turn]] = { best: 0, good: 0 }; g.turn++; }
    if (g.turn >= g.order.length) return this.endTwo(now);
    const opts = shuffle(THEMES.map((_, i) => i).filter(i => !g.themes.includes(i))).slice(0, 4);
    this.set('pick', 13000, { who: g.order[g.turn], opts }, now);
  }
  play(theme, now) {
    const P = this.S.P, qs = []; this.S.g.themes.push(theme);
    const ids = shuffle(THEMES[theme].q.map((_, i) => theme + '-' + i));
    const fresh = ids.filter(id => !this.S.used.includes(id));
    qs.push(...[...fresh, ...ids.filter(id => !fresh.includes(id))].slice(0, 13));
    this.set('run', 40000, { who: P.who, theme, qs, chs: qs.map(order), i: 0, streak: 0, best: 0, good: 0, fb: null }, now);
  }
  runAnswer(v, now) {
    const P = this.S.P, ok = v === 0;
    P.streak = ok ? P.streak + 1 : 0; P.good += ok; P.best = Math.max(P.best, P.streak);
    P.fb = { v, ok }; this.fbUntil = 0; this.S.used.push(P.qs[P.i]); this.dirty = true;
  }
  endRun(now) {
    const { P, g } = this.S;
    g.res[P.who] = { best: P.best, good: P.good };
    this.set('ran', 4200, { who: P.who, best: P.best, good: P.good }, now);
  }
  endTwo(now) {
    const g = this.S.g, r = id => g.res[id];
    const rank = [...g.order].sort((a, b) => r(b).best - r(a).best || r(b).good - r(a).good || g.order.indexOf(a) - g.order.indexOf(b));
    // si un finaliste est parti, le suivant présent prend sa place
    const fin = [...rank.filter(id => this.pl(id)?.on), ...rank.filter(id => !this.pl(id)?.on)].slice(0, 2);
    g.s3 = Object.fromEntries(fin.map(id => [id, r(id).best + (g.bonus === id ? 1 : 0)]));
    this.set('rank', 8000, { r: 2, rank: [...fin, ...rank.filter(id => !fin.includes(id))], keep: 2 }, now);
  }

  // Finale
  finalPts(read) { return Math.max(1, 4 - Math.floor(read / CLUE)); }
  riddle(now) {
    const g = this.S.g, ids = Object.keys(g.s3).map(Number).sort((a, b) => g.s3[b] - g.s3[a]);
    const on = ids.filter(id => this.pl(id)?.on), tie = g.s3[ids[0]] === g.s3[ids[1]];
    let win = g.s3[ids[0]] >= GOAL3 || (g.askedF >= CAP3 && (!tie || g.askedF >= CAP3 + 6)) ? ids[0] : 0;
    if (!win && on.length < 2 && ids.some(id => now - (this.seen[id] ?? 0) > 20000)) win = on[0] || ids[0];
    if (win) { this.pl(win) && this.pl(win).wins++; return this.set('end', 0, { win }, now); }
    g.askedF++;
    const q = this.draw(RIDDLES.map((_, i) => 'r' + i));
    this.set('f', 4 * CLUE + 5000, { q, ch: order(), out: [], bad: [], read: 0 }, now);
  }
}
