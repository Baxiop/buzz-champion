import { openRoom, rnd } from './net.js';
import { Engine, newState, getQ, themeOf, optionsOf, MAX, CPS, CLUE, GOAL1, GOAL3, QUOTA } from './engine.js';
import { THEMES, RIDDLES } from './questions.js';

const $ = s => document.querySelector(s), app = $('#app');
const COLORS = ['#ffd24a', '#ff8a6b', '#5fd0ff', '#9be35a', '#ff9bd2', '#c3b0ff'];
const EMOS = ['👏', '😂', '😱', '🔥', '🤡', '💀'];
const ROUNDS = ['', 'Neuf points gagnants', 'Quatre à la suite', 'Face-à-face'];
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = (s, k, v) => { try { return v === undefined ? s.getItem(k) : s.setItem(k, v); } catch { return null; } };
const json = s => { try { return JSON.parse(s); } catch { return null; } };

let cid = store(sessionStorage, 'bc-cid'); if (!cid) store(sessionStorage, 'bc-cid', cid = rnd(12));
let room = readRoom(), net = null, up = false, upAt = 0, S = null, engine = null, name = null, full = false;
let pStart = 0, pSeen = -1, lastHost = 0, lastEcho = 0, lastCast = 0, lastPing = 0, lastHello = 0, lastLoop = Date.now();
let pending = null, buzzed = -1, html = '';

function readRoom() { return (location.hash.slice(1).toUpperCase().match(/^[A-Z0-9]{4,16}$/) || [''])[0]; }
const me = () => S?.players.find(p => p.cid === cid);
const pl = id => S.players.find(p => p.id === id) || { name: 'Joueur parti', col: 0 };
const link = () => location.origin + location.pathname + '#' + room;
const el = () => Date.now() - pStart;

/* ---------- Réseau ---------- */
async function connect() {
  if (net || !room) return;
  net = { send() {} };
  net = await openRoom(room, onMsg, ok => { if (ok && !up) upAt = Date.now(); up = ok; if (ok) hello(); draw(); });
}
const send = m => net?.send({ ...m, from: cid });
const hello = () => { lastHello = Date.now(); send({ t: 'hello' }); };

function onMsg(m) {
  const now = Date.now();
  if (!m || typeof m.from !== 'string') return;
  if (m.from === cid) { lastEcho = now; return; }
  if (m.t === 'st') return onState(m, now);
  if (m.t === 'emo') return emote(m.v, S?.players.find(p => p.cid === m.from)?.id);
  if (m.t === 'full' && m.to === cid && !me()) { full = true; return draw(); }
  if (m.t === 'bye' && S && m.from === S.host && !engine) lastHost = now - 6500;
  if (!engine) return;
  if (m.t === 'hello') cast();
  else if (m.t === 'join') { if (!engine.join(m.from, m.name, now)) send({ t: 'full', to: m.from }); }
  else if (m.t === 'ping') engine.alive(m.from, now);
  else if (m.t === 'bye') engine.leave(m.from);
  else if (m.t === 'act') { engine.alive(m.from, now); engine.act(m.from, m, now); }
  flush();
}
function onState(m, now) {
  const N = m.s;
  if (!N?.P || !Array.isArray(N.players)) return;
  if (S) {
    const newer = N.epoch > S.epoch || (N.epoch === S.epoch && (N.host === S.host ? !engine && N.seq >= S.seq : N.host < S.host));
    if (!newer) { if (engine && now - lastCast > 400) cast(); return; }
  }
  engine = null; lastHost = now; adopt(N, now - m.el);
}
function adopt(N, start) {
  const old = S; S = N;
  if (N.P.id !== pSeen || !old || old.epoch !== N.epoch) { pSeen = N.P.id; pStart = start; onPhase(old); }
  else if (Math.abs(start - pStart) > 500) pStart = start;
  if (old && N.P.k === 'run' && N.P.fb && !old.P.fb) sound(N.P.fb.ok ? 'ok' : 'ko');
  if (me()) full = false;
  draw();
}
function cast() { if (engine) { lastCast = Date.now(); send({ t: 'st', s: S, el: engine.el(lastCast) }); } }
function flush() {
  if (!engine?.dirty) return;
  engine.dirty = false; engine.S.seq++;
  store(localStorage, 'bc-used', JSON.stringify(engine.S.used));
  store(sessionStorage, 'bc-host', JSON.stringify({ room, at: Date.now(), el: engine.el(Date.now()), S: engine.S }));
  adopt(structuredClone(engine.S), engine.t0); cast();
}
function lead(state, elapsed) { // devenir chef
  const now = Date.now();
  engine = new Engine(state, now, elapsed);
  S = null; flush();
}

function loop() {
  const now = Date.now(), gap = now - lastLoop; lastLoop = now;
  if (gap > 3000) { // téléphone en veille : on laisse aux autres le temps de se manifester
    lastHost = now; lastEcho = 0;
    if (engine) { engine.t0 += gap; pStart = engine.t0; for (const id in engine.seen) engine.seen[id] = now; hello(); }
  }
  if (engine) {
    engine.alive(cid, now); engine.tick(now); flush();
    if (now - lastCast > 2000) cast();
  }
  if (!up) return;
  if (now - lastPing > 2500) { lastPing = now; send({ t: 'ping' }); }
  if (!S && now - lastHello > 900) hello();
  if (!S && name && now - upAt > 3200) {
    const saved = json(store(sessionStorage, 'bc-host'));
    if (saved?.room === room && now - saved.at < 60000) { saved.S.epoch++; saved.S.host = cid; lead(saved.S, saved.el); }
    else { const s = newState(cid); s.used = json(store(localStorage, 'bc-used')) || []; lead(s, 0); }
  }
  if (name && S && !me() && !full) {
    if (engine) { engine.join(cid, name, now); flush(); }
    else if (now - (loop.join || 0) > 1000) { loop.join = now; send({ t: 'join', name }); }
  }
  if (S && !engine && me()) { // le chef ne répond plus : le suivant prend le relais
    const rank = S.players.filter(p => p.on && p.cid !== S.host).findIndex(p => p.cid === cid);
    if (rank >= 0 && now - lastEcho < 4000 && now - lastHost > 7000 + rank * 2500) {
      const N = structuredClone(S), old = N.players.find(p => p.cid === N.host);
      if (old) old.on = false;
      N.epoch++; N.host = cid; lead(N, el());
    }
  }
  if (pending) {
    const P = S?.P;
    if (P?.id !== pending.ph || pending.n > 6 || (P.k === 'run' && (P.i !== pending.i || P.fb))) pending = null;
    else if (now - pending.at > 450) { pending.at = now; pending.n++; send(pending.m); }
  }
}
// Un worker garde le rythme même quand l'onglet est en arrière-plan
try { new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),100)']))).onmessage = loop; }
catch { setInterval(loop, 100); }

function act(a, extra = {}) {
  const m = { t: 'act', a, ph: S.P.id, ...extra };
  if (engine) { engine.act(cid, m, Date.now()); flush(); }
  else { send(m); pending = { m, ph: S.P.id, i: extra.i, at: Date.now(), n: 0 }; }
}
function buzz() {
  const P = S?.P;
  if (!canBuzz() || buzzed === P.id) return;
  buzzed = P.id; navigator.vibrate?.(40); act('buzz', { e: el() }); draw();
}
function canBuzz() {
  const P = S?.P, p = me(), g = S?.g;
  if (!p || !g || p.spec || P.out?.includes(p.id)) return false;
  return P.k === 'q' ? p.id in g.s1 && !g.qual.includes(p.id) : P.k === 'f' && p.id in g.s3;
}

/* ---------- Son ---------- */
let ac = null, mute = store(localStorage, 'bc-mute') === '1';
function tone(f, at, d, type = 'triangle', v = .16, to) {
  const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
  g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + d);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + .05);
}
function sound(k) {
  if (mute || !ac) return;
  if (ac.state === 'suspended') ac.resume();
  if (k === 'buzz') { tone(233, 0, .38, 'square', .1); tone(236, 0, .38, 'sawtooth', .1); }
  if (k === 'ok') [659, 880, 1319].forEach((f, i) => tone(f, i * .09, .3));
  if (k === 'ko') { tone(196, 0, .22, 'sawtooth', .1); tone(139, .2, .45, 'sawtooth', .1); }
  if (k === 'tick') tone(1100, 0, .06, 'sine', .12);
  if (k === 'new') tone(520, 0, .14, 'sine', .12, 780);
  if (k === 'round') [392, 523, 659, 784].forEach((f, i) => { tone(f, i * .12, .32); tone(f / 2, i * .12, .32, 'sine', .12); });
  if (k === 'win') [523, 523, 523, 698, 880, 784, 880, 1047].forEach((f, i) => { const t = [0, .14, .28, .42, .7, .98, 1.12, 1.26][i]; tone(f, t, i > 6 ? 1.1 : .32); tone(f / 2, t, .4, 'sine', .14); });
}
function onPhase() {
  const P = S.P;
  sound({ ans: 'buzz', no: 'ko', intro: 'round', end: 'win', q: 'new', f: 'new', pick: 'new', ran: P.best >= 4 ? 'win' : 'new' }[P.k] || (P.k === 'rev' ? (P.by ? 'ok' : 'new') : ''));
  if (P.k === 'end') confetti();
}

/* ---------- Affichage ---------- */
const who = p => `<span class="who" style="--c:${COLORS[p.col] || COLORS[0]}">${esc(p.name)}</span>`;
const typed = (t, n) => { n = Math.max(0, Math.min(t.length, Math.floor(n))); return esc(t.slice(0, n)) + `<span class="hid">${esc(t.slice(n))}</span>`; };
const isMe = id => me()?.id === id;

function choices(q, ch, { can, bad = [], good, pick } = {}) {
  const o = optionsOf(q);
  return `<div class="choices ${can ? '' : 'quiet'}">` + ch.map((v, i) => {
    const c = good && v === 0 ? 'good' : bad.includes(v) || (pick === v && v !== 0) ? 'bad' : '';
    return `<button class="choice ${c}" data-v="${v}" ${can && !c ? '' : 'disabled'}><kbd>${i + 1}</kbd>${esc(o[v])}</button>`;
  }).join('') + '</div>';
}
const shell = inner => `<div class="board"><div class="bulbs"></div><div class="screen ${inner[0]}">${inner[1]}</div></div>`;

function clues(P) {
  return `<ul class="clues">${RIDDLES[P.q.slice(1)].c.map((c, i) => `<li data-clue="${i}"><b>${4 - i}</b><span>${P.k === 'rev' ? esc(c) : `<span class="hid">${esc(c)}</span>`}</span></li>`).join('')}</ul>`;
}
function screen() {
  const { P, g } = S, p = me();
  if (P.k === 'intro') {
    const quota = QUOTA[g.n];
    const txt = P.r === 1 ? `Buzze dès que tu sais, même avant la fin de la question. Une bonne réponse rapporte 1, 2 ou 3 points, une erreur en coûte 1. ${quota < g.n ? `Les ${quota} premiers à ${GOAL1} points sont qualifiés.` : `Le premier à ${GOAL1} points prend 1 point d’avance pour la finale.`}`
      : P.r === 2 ? 'Chacun son tour : un thème, 40 secondes, et 4 bonnes réponses d’affilée à trouver. Une erreur remet la série à zéro. Les 2 meilleurs vont en finale avec leur série comme avance.'
        : `Quatre indices, du plus dur au plus facile. Plus tu buzzes tôt, plus ça rapporte : 4, 3, 2, puis 1 point. Une erreur coûte 1 point. Le premier à ${GOAL3} gagne.`;
    return ['center', `<div class="note">Manche ${P.r} sur 3</div><h2 class="pop">${ROUNDS[P.r]}</h2><p class="lead">${txt}</p>`];
  }
  if ('q ans no rev f'.split(' ').includes(P.k)) {
    const fin = P.fin || P.k === 'f';
    const pts = P.k === 'f' ? 4 : P.pts;
    const top = `<div class="meta"><span>${fin ? 'Qui suis-je ?' : esc(themeOf(P.q))}</span>${pts ? `<span class="pts" data-pts>${pts} point${pts > 1 ? 's' : ''}</span>` : ''}</div>`;
    const body = fin ? clues(P) : `<p class="question" data-type>${P.k === 'rev' ? esc(getQ(P.q)[0]) : typed(getQ(P.q)[0], 0)}</p>`;
    let say = '', ch = '';
    if (P.k === 'ans') { say = isMe(P.by) ? 'À toi ! Choisis ta réponse.' : `${who(pl(P.by))} répond…`; ch = choices(P.q, P.ch, { can: isMe(P.by), bad: P.bad }); }
    else if (P.k === 'no') { say = P.pick < 0 ? `Trop tard pour ${who(pl(P.by))}` : `Raté pour ${who(pl(P.by))}`; if (P.lost) say += ', 1 point en moins'; ch = choices(P.q, P.ch, { bad: P.bad }); }
    else if (P.k === 'rev') { say = P.by ? `${who(pl(P.by))} marque ${P.pts} point${P.pts > 1 ? 's' : ''}` : 'Personne n’a trouvé'; ch = choices(P.q, P.ch, { good: true, bad: P.bad }); }
    else if (P.out.length) say = P.out.includes(p?.id) ? 'Tu as déjà répondu, les autres peuvent buzzer.' : 'La main passe, buzze !';
    return ['top', top + body + `<div class="say">${say}</div>` + ch];
  }
  if (P.k === 'pick') {
    const mine = isMe(P.who);
    return ['center', `<div class="say">${mine ? 'À toi de jouer, choisis ton thème' : `${who(pl(P.who))} choisit son thème`}</div><div class="choices" style="width:min(640px,100%)">${P.opts.map((t, i) => `<button class="choice" data-theme="${t}" ${mine ? '' : 'disabled'}><kbd>${i + 1}</kbd>${esc(THEMES[t].n)}</button>`).join('')}</div>`];
  }
  if (P.k === 'run') {
    const q = P.qs[P.i], mine = isMe(P.who);
    return ['top', `<div class="meta"><span>${esc(THEMES[P.theme].n)}${mine ? '' : `, au tour de ${esc(pl(P.who).name)}`}</span><span class="clock" data-clock></span></div>
      <div class="ladder" role="img" aria-label="Série de ${P.streak} sur 4">${[0, 1, 2, 3].map(i => `<i class="${i < P.streak ? 'lit' : ''}"></i>`).join('')}</div>
      <p class="question">${esc(getQ(q)[0])}</p>` + choices(q, P.chs[P.i], { can: mine && !P.fb, good: !!P.fb, pick: P.fb?.v })];
  }
  if (P.k === 'ran') return ['center', `<div class="say">${who(pl(P.who))}</div><h2 class="pop">${P.best >= 4 ? 'Quatre à la suite !' : `Série de ${P.best}`}</h2><p class="lead">${P.good} bonne${P.good > 1 ? 's' : ''} réponse${P.good > 1 ? 's' : ''} en tout.</p>`];
  if (P.k === 'rank') {
    const all = P.r === 1 && P.keep >= P.rank.length;
    return ['center', `<h2 style="font-size:clamp(34px,6vw,60px)">${P.r === 1 ? (all ? 'Fin de la manche 1' : 'Les qualifiés') : 'Les finalistes'}</h2><ol class="rank">${P.rank.map((id, i) => {
      const s = P.r === 1 ? `${g.s1[id]} pts` : `série de ${g.res[id].best}`, ok = i < P.keep;
      const tag = P.r === 1 ? (all ? (i ? '' : '+1 en finale') : ok ? 'qualifié' : 'éliminé') : ok ? `finale, part à ${g.s3[id]}` : 'éliminé';
      return `<li class="${ok ? '' : 'out'}" style="--c:${COLORS[pl(id).col]}"><span>${esc(pl(id).name)}</span><em>${tag}</em><span>${s}</span></li>`;
    }).join('')}</ol>`];
  }
  if (P.k === 'end') {
    const w = pl(P.win), other = Object.keys(g.s3).map(Number).find(id => id !== P.win);
    return ['center', `<div class="say">Champion</div><h2 class="pop" style="color:${COLORS[w.col]}">${esc(w.name)}</h2><p class="lead">${g.s3[P.win]} à ${g.s3[other]} contre ${esc(pl(other).name)}.</p>
      <div class="row">${cid === S.host ? '<button class="btn" data-a="again">Rejouer</button>' : `<span class="note">${esc(S.players.find(x => x.cid === S.host)?.name || 'Le chef')} peut relancer une partie.</span>`}</div>`];
  }
  return ['', ''];
}

function desks() {
  const { P, g } = S, lobby = P.k === 'lobby', list = [...S.players];
  const items = list.map(p => {
    const hot = [P.by, P.who, P.win].includes(p.id) && P.k !== 'no';
    let sc = '', bar = 0, sub = '';
    if (lobby) sub = p.cid === S.host ? 'lance la partie' : p.wins ? `${p.wins} victoire${p.wins > 1 ? 's' : ''}` : 'prêt';
    else if (p.spec) sub = 'joue la prochaine';
    else if (Object.keys(g.s3).length) { if (p.id in g.s3) { sc = g.s3[p.id]; bar = sc / GOAL3; } else sub = 'éliminé'; }
    else if (g.order.length) { if (!g.order.includes(p.id)) sub = 'éliminé'; else { const r = P.k === 'run' && P.who === p.id ? P.best : g.res[p.id]?.best; sc = r ?? '–'; bar = (r || 0) / 4; } }
    else { sc = g.s1[p.id]; bar = sc / GOAL1; }
    if (!p.on) sub = 'déconnecté';
    return `<li class="desk ${hot ? 'hot' : ''} ${p.on && sub !== 'éliminé' ? '' : 'off'}" data-desk="${p.id}" style="--c:${COLORS[p.col]}"><span class="name">${esc(p.name)}${p.cid === cid ? ' (toi)' : ''}</span><span class="score">${sc}</span>${sub ? `<small>${sub}</small>` : `<span class="bar"><i style="width:${bar * 100}%"></i></span>`}</li>`;
  });
  if (lobby) while (items.length < MAX) items.push('<li class="desk free"><span class="name">Place libre</span><span></span><small>en attente</small></li>');
  return `<ul class="desks" style="--n:${items.length}">${items.join('')}</ul>`;
}

function controls() {
  const P = S.P, p = me(), g = S.g, can = canBuzz(), down = buzzed === P.id && can;
  const playing = p && !p.spec && 'qf'.includes(P.k) && (P.k === 'f' ? p.id in g.s3 : !g.qual.includes(p.id));
  const touch = matchMedia('(pointer: coarse)').matches;
  let hint = p?.spec ? 'Tu regardes cette partie, tu joueras la prochaine.' : '';
  if (playing) hint = down ? 'Buzz envoyé…' : can ? (touch ? '' : 'Clique ou appuie sur Espace') : '';
  else if (p && !p.spec && g?.qual.includes(p.id) && !g.order.length) hint = 'Qualifié ! Regarde les autres se battre.';
  else if (P.k === 'run' && isMe(P.who) && !touch) hint = 'Touches 1 à 4 pour répondre plus vite';
  return `<div class="controls">${playing ? `<button class="buzzer ${down ? 'down' : ''}" data-a="buzz" ${can && !down ? '' : 'disabled'}><span>BUZZ</span></button>` : ''}<div class="hint">${hint}</div>
    <div class="emos">${EMOS.map((e, i) => `<button data-emo="${i}" aria-label="Réagir ${e}">${e}</button>`).join('')}</div></div>`;
}

function head() {
  const P = S?.P, g = S?.g;
  const r = !g ? 0 : Object.keys(g.s3).length && !(P.k === 'rank' && P.r === 2) ? 3 : g.order.length && !(P.k === 'rank' && P.r === 1) ? 2 : 1;
  const steps = g ? `<ol class="steps">${[1, 2, 3].map(i => `<li class="${i === r ? 'on' : ''}">${ROUNDS[i]}</li>`).join('')}</ol>` : '<span style="flex:1"></span>';
  const waves = mute ? '<path d="M17 9l5 6M22 9l-5 6"/>' : '<path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>';
  return `<header><span class="logo">Buzz <b>Champion</b></span>${steps}<button class="icon" data-a="mute" aria-label="${mute ? 'Activer' : 'Couper'} le son"><svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10z"/>${waves}</svg></button></header>`;
}

function view() {
  if (!name) {
    const n = S?.players.length || 0;
    const info = !room ? 'De 2 à 6 joueurs. Choisis ton pseudo et appuie.' : S ? (n ? `${S.players.map(p => esc(p.name)).join(', ')} ${n > 1 ? 't’attendent' : 't’attend'}. Choisis ton pseudo et appuie.` : 'Choisis ton pseudo et appuie.') : 'Choisis ton pseudo et prends ta place.';
    return `<main class="home"><h1>Buzz <b>Champion</b></h1><p class="lead">${info}</p>
      <form class="plate"><label for="name">Ton pseudo</label><input id="name" maxlength="14" autocomplete="nickname" spellcheck="false" placeholder="Pseudo" required></form>
      <button class="buzzer" data-a="enter"><span>JOUER</span></button></main>`;
  }
  if (full && !me()) return head() + `<main class="home"><h2 style="font-size:52px">La partie est complète</h2><p class="lead">Les 6 places sont prises. Attends qu’une place se libère ou ouvre ta propre partie.</p><div class="row"><button class="btn" data-a="retry">Réessayer</button><button class="btn plain" data-a="new">Ouvrir une autre partie</button></div></main>`;
  if (!S || !me()) return head() + `<main class="home"><h2 style="font-size:46px">On installe ton pupitre…</h2><p class="lead">${up ? '' : 'Connexion en cours. Si ça dure plus de 15 secondes, vérifie ta connexion internet.'}</p></main>`;
  if (S.P.k === 'lobby') {
    const n = S.players.filter(p => p.on).length, chef = cid === S.host;
    return head() + shell(['center', `<h2>Invite tes amis</h2><p class="lead">Envoie ce lien. Chacun choisit son pseudo et arrive ici.</p>
      <div class="link"><input readonly aria-label="Lien de la partie" value="${esc(link())}"><button class="btn" data-a="copy">Copier le lien</button></div>
      <div class="row">${chef ? `<button class="btn" data-a="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Il faut au moins 2 joueurs' : `Lancer la partie à ${n}`}</button>` : `<span class="note">${esc(S.players.find(x => x.cid === S.host)?.name || 'Le chef')} va lancer la partie.</span>`}</div>`])
      + desks() + `<div class="emos">${EMOS.map((e, i) => `<button data-emo="${i}" aria-label="Réagir ${e}">${e}</button>`).join('')}</div>`;
  }
  return head() + shell(screen()) + controls() + desks();
}

let bulbs = [], litN = -1;
function draw() {
  const h = view();
  if (h === html) return;
  html = h;
  const typedName = $('#name')?.value, focus = document.activeElement?.id;
  app.innerHTML = h;
  if ($('#name')) { $('#name').value = typedName ?? store(localStorage, 'bc-name') ?? ''; if (focus === 'name' || !matchMedia('(pointer: coarse)').matches) $('#name').focus(); }
  layBulbs(); frame(true);
}
function layBulbs() {
  const box = $('.bulbs'); bulbs = []; litN = -1;
  if (!box) return;
  const w = box.clientWidth, h = box.clientHeight, m = w < 600 ? 9 : 11, r = 18, W = w - 2 * m, H = h - 2 * m;
  const n = Math.round(2 * (W + H - 4 * r + Math.PI * r) / 30);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', `M${w / 2} ${m}H${w - m - r}a${r} ${r} 0 0 1 ${r} ${r}V${h - m - r}a${r} ${r} 0 0 1 ${-r} ${r}H${m + r}a${r} ${r} 0 0 1 ${-r} ${-r}V${m + r}a${r} ${r} 0 0 1 ${r} ${-r}Z`);
  const L = path.getTotalLength();
  for (let i = 0; i < n; i++) { const p = path.getPointAtLength(L * i / n), b = document.createElement('i'); b.style.cssText = `left:${p.x}px;top:${p.y}px`; bulbs.push(b); }
  box.append(...bulbs);
}
addEventListener('resize', () => { if ($('.bulbs')) { $('.bulbs').innerHTML = ''; layBulbs(); } });

let tickAt = -1;
function frame(once) {
  if (once !== true) requestAnimationFrame(frame);
  if (!S) return;
  const P = S.P, e = el();
  // ampoules : le temps qui reste
  const timed = ['q', 'f', 'ans', 'run', 'pick'].includes(P.k), n = timed ? Math.ceil(bulbs.length * Math.max(0, 1 - e / P.dur)) : bulbs.length;
  if (n !== litN) { litN = n; bulbs.forEach((b, i) => b.classList.toggle('lit', i >= bulbs.length - n)); }
  const c = $('[data-clock]'); if (c) { const t = String(Math.max(0, Math.ceil((P.dur - e) / 1000))); if (c.textContent !== t) c.textContent = t; }
  if ((P.k === 'ans' && isMe(P.by)) || (P.k === 'run' && isMe(P.who))) { const left = Math.ceil((P.dur - e) / 1000); if (left <= 5 && left > 0 && left !== tickAt) { tickAt = left; sound('tick'); } }
  const live = P.k === 'q' || P.k === 'f', read = (P.read || 0) + (live ? e : 0);
  const t = $('[data-type]');
  if (t && P.k !== 'rev') { const n = Math.floor(read / 1000 * CPS); if (t._n !== n) { t._n = n; t.innerHTML = typed(getQ(P.q)[0], n); } }
  if (P.k === 'rev' || (P.fin || P.k === 'f')) document.querySelectorAll('[data-clue]').forEach((li, i) => {
    const cur = Math.min(3, Math.floor(read / CLUE)), all = P.k === 'rev';
    li.classList.toggle('on', all || i <= cur); li.classList.toggle('now', !all && i === cur);
    if (!all && i <= cur) { const txt = RIDDLES[P.q.slice(1)].c[i], n = Math.min(txt.length, Math.floor((read - i * CLUE) / 1000 * CPS * 1.3)); if (li._n !== n) { li._n = n; li.lastElementChild.innerHTML = typed(txt, n); } }
  });
  if (P.k === 'f') { const v = Math.max(1, 4 - Math.floor(read / CLUE)), b = $('[data-pts]'), s = v + (v > 1 ? ' points' : ' point'); if (b && b.textContent !== s) b.textContent = s; }
}
requestAnimationFrame(frame);

function toast(t) { const b = $('#toast'); b.textContent = t; b.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => b.classList.remove('on'), 2200); }
function emote(v, id) {
  if (!EMOS[v]) return;
  const d = $(`[data-desk="${id}"]`)?.getBoundingClientRect(), s = document.createElement('span');
  s.className = 'emo'; s.textContent = EMOS[v]; s.style.left = (d ? d.left + d.width / 2 : innerWidth / 2) + 'px'; s.style.top = (d ? d.top - 40 : innerHeight - 160) + 'px';
  if ($('#fx').children.length < 90) $('#fx').append(s); setTimeout(() => s.remove(), 2300);
}
function confetti() {
  for (let i = 0; i < 80; i++) { const s = document.createElement('i'); s.className = 'conf'; s.style.cssText = `left:${Math.random() * 100}%;background:${COLORS[i % 6]};animation-duration:${2.4 + Math.random() * 2.4}s;animation-delay:${Math.random() * .8}s`; $('#fx').append(s); setTimeout(() => s.remove(), 6000); }
}

function enter() {
  const v = $('#name').value.trim();
  if (!v) { $('#name').focus(); return toast('Écris ton pseudo d’abord'); }
  name = v.slice(0, 14); store(localStorage, 'bc-name', name);
  ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume();
  if (!room) { room = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join(''); history.replaceState(null, '', '#' + room); }
  store(sessionStorage, 'bc-in', JSON.stringify({ room, name }));
  connect(); sound('round'); draw();
}
async function copy() {
  const text = link();
  try { await navigator.clipboard.writeText(text); toast('Lien copié, envoie-le à tes amis'); }
  catch { const i = $('.link input'); i?.select(); toast(document.execCommand('copy') ? 'Lien copié, envoie-le à tes amis' : 'Copie le lien affiché'); }
}
const acts = {
  enter, copy, buzz,
  start: () => act('start'), again: () => act('again'),
  mute: () => { mute = !mute; store(localStorage, 'bc-mute', mute ? '1' : '0'); draw(); },
  retry: () => { full = false; loop.join = 0; draw(); },
  new: () => { store(sessionStorage, 'bc-in', ''); location.href = location.pathname; },
};
const press = b => {
  if (!b || b.disabled) return;
  if (b.dataset.v !== undefined) act('choose', { v: +b.dataset.v, i: S.P.i });
  else if (b.dataset.theme !== undefined) act('theme', { v: +b.dataset.theme });
  else if (b.dataset.emo !== undefined) { const now = Date.now(); if (now - (press.at || 0) > 350) { press.at = now; const v = +b.dataset.emo; emote(v, me()?.id); send({ t: 'emo', v }); } }
  else acts[b.dataset.a]?.();
};
// Le buzz part à l'appui, sans attendre que le doigt se relève
app.addEventListener('pointerdown', e => { const b = e.target.closest('[data-a="buzz"]'); if (b) { e.preventDefault(); press(b); } });
app.addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.a !== 'buzz') press(b); });
app.addEventListener('submit', e => { e.preventDefault(); enter(); });
app.addEventListener('focusin', e => e.target.matches('.link input') && e.target.select());
addEventListener('keydown', e => {
  if (!name || e.repeat || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Space' && canBuzz()) { e.preventDefault(); buzz(); }
  const n = /^(?:Digit|Numpad)([1-4])$/.exec(e.code); if (n) press(document.querySelectorAll('.choice')[n[1] - 1]);
});
addEventListener('hashchange', () => { if (readRoom() && readRoom() !== room) location.reload(); });

const back = json(store(sessionStorage, 'bc-in'));
if (room && back?.room === room) { name = back.name; addEventListener('pointerdown', () => { ac ||= new AudioContext(); }, { once: true }); }
connect(); draw();
