// Templo del Gol — servidor
// Node.js + Express + Socket.IO. El servidor es la autoridad: ligas, turnos, mecha, cartas y respuestas.
// Las ligas se guardan en MongoDB si existe la variable MONGODB_URI; si no, en un archivo local (ligas.json).
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });
const PAGES = { "/": "index.html", "/index.html": "index.html", "/pelota": "pelota.html", "/pelota.html": "pelota.html" };
for (const [route, file] of Object.entries(PAGES)) app.get(route, (req, res) => res.sendFile(path.join(__dirname, file)));
app.get("/salud", (req, res) => res.send("ok"));
app.get(["/once", "/once.html"], (req, res) => res.sendFile(path.join(__dirname, "once.html")));
app.use("/flags", express.static(path.join(path.dirname(require.resolve("country-flag-icons/package.json")), "3x2"), { maxAge: "7d" }));

// ---------- Consignas ----------
const STOP = new Set(["fc","cf","afc","club","cd","ca","sc","ac","as","ss","ssc","sv","vfb","vfl","rc","rcd","ud","sd","cs","sl","se","ec","cr","sport","the","de","del","la","el","los","las","y","and"]);
function norm(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/&/g, " y ")
    .replace(/[^a-z0-9]+/g, " ").trim()
    .split(" ").filter(w => w && !STOP.has(w)).join("");
}
function lastWord(s) {
  const w = String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  return w.length >= 2 ? w[w.length - 1] : null;
}
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const CATEGORIES = [];
const catDir = __dirname;
for (const f of fs.readdirSync(catDir).filter(f => /^consignas_.*\.json$/.test(f)).sort()) {
  for (const c of JSON.parse(fs.readFileSync(path.join(catDir, f), "utf8"))) {
    const keys = new Map(); // clave normalizada -> lista de respuestas posibles
    const add = (k, i) => { if (!k || k.length < 2) return; const l = keys.get(k) || []; if (!l.includes(i)) l.push(i); keys.set(k, l); };
    c.respuestas.forEach((r, i) => { add(norm(r.r), i); (r.a || []).forEach(a => add(norm(a), i)); });
    // sufijos del nombre ("Club Atlético Vélez Sarsfield" -> "velezsarsfield"), solo si no chocan con otra respuesta
    const suf = new Map();
    c.respuestas.forEach((r, i) => {
      const w = String(r.r).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(x => !STOP.has(x));
      for (let k = 1; k < w.length - 1; k++) { const s = w.slice(k).join(""); if (s.length >= 6) suf.set(s, suf.has(s) && suf.get(s) !== i ? -1 : i); }
    });
    for (const [s, i] of suf) if (i >= 0 && !keys.has(s)) keys.set(s, [i]);
    // apellido / última palabra si no es ambigua dentro de la consigna
    // (si dos respuestas comparten apellido, escribir el apellido vale por cualquiera de las dos)
    const lw = new Map();
    c.respuestas.forEach((r, i) => { const w = lastWord(r.r); if (w && w.length >= 4 && !STOP.has(w)) lw.set(w, [...(lw.get(w) || []), i]); });
    for (const [w, l] of lw) if (!keys.has(w)) keys.set(w, l);
    CATEGORIES.push({ id: c.id, titulo: c.titulo, tema: c.tema, respuestas: c.respuestas.map(r => r.r), keys });
  }
}
console.log(`Consignas cargadas: ${CATEGORIES.length}`);

// Devuelve la lista de respuestas que coinciden con lo escrito (vacía si no vale)
function matchAnswer(cat, text) {
  const n = norm(text);
  if (n.length < 2) return [];
  if (cat.keys.has(n)) return cat.keys.get(n);
  const max = n.length >= 9 ? 2 : n.length >= 5 ? 1 : 0;
  if (!max) return [];
  let best = max + 1, hit = null, tie = false;
  for (const [k, l] of cat.keys) {
    const d = lev(n, k, max);
    if (d < best) { best = d; hit = l; tie = false; }
    else if (d === best && hit && l.some(i => !hit.includes(i))) tie = true;
  }
  return best <= max && !tie ? hit : [];
}

// ---------- Almacenamiento de ligas ----------
const ligas = new Map(); // caché en memoria
let db = null;
const FILE = path.join(__dirname, "ligas.json");
async function initStore() {
  if (process.env.MONGODB_URI) {
    try {
      const { MongoClient } = require("mongodb");
      const client = new MongoClient(process.env.MONGODB_URI);
      await client.connect();
      db = client.db("templo").collection("ligas");
      console.log("Ligas: guardadas en MongoDB");
      return;
    } catch (e) { console.error("No se pudo conectar a MongoDB, uso archivo local:", e.message); }
  }
  try { for (const l of JSON.parse(fs.readFileSync(FILE, "utf8"))) ligas.set(l._id, l); } catch (e) {}
  console.log("Ligas: guardadas en archivo local (se pierden si el servidor se reinicia)");
}
async function getLiga(id) {
  if (ligas.has(id)) return ligas.get(id);
  if (db) { const l = await db.findOne({ _id: id }); if (l) ligas.set(id, l); return l; }
  return null;
}
let fileTimer = null;
async function saveLiga(l) {
  ligas.set(l._id, l);
  if (db) { try { await db.replaceOne({ _id: l._id }, l, { upsert: true }); } catch (e) { console.error("Error guardando liga", e.message); } }
  else { clearTimeout(fileTimer); fileTimer = setTimeout(() => fs.writeFile(FILE, JSON.stringify([...ligas.values()]), () => {}), 300); }
}
function newLigaId() {
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(6), b => L[b % L.length]).join("");
}

// ---------- Cartas ----------
const CARDS = {
  reversa: { w: 22 }, mas2: { w: 20 }, cambio: { w: 22 }, elegir: { w: 20 }, bomba: { w: 14 }, mas4: { w: 2 }
};
function randomCard() {
  const tot = Object.values(CARDS).reduce((a, c) => a + c.w, 0);
  let r = Math.random() * tot;
  for (const [k, c] of Object.entries(CARDS)) { r -= c.w; if (r <= 0) return k; }
  return "reversa";
}

// ---------- Partidas (una sala en vivo por liga) ----------
const FUSES = { corta: [10, 20], media: [18, 35], larga: [30, 55] };
const HEAT = [0.3, 0.55, 0.75, 0.9]; // momentos (fracción de la mecha) en que la pelota se calienta un nivel
const LIVES = 3, MAX_PLAYERS = 8, MIN_PLAYERS = 3, MAX_MEMBERS = 40;
const rooms = new Map(); // ligaId -> sala

function clean(s, n) { return String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n); }
function room(ligaId) {
  if (!rooms.has(ligaId)) rooms.set(ligaId, { id: ligaId, phase: "lobby", fuse: "media", lobby: [], online: new Map(), players: [], round: 0, catPool: [], timers: {} });
  return rooms.get(ligaId);
}
function leaderOf(r, liga) {
  const on = [...r.online.keys()];
  if (on.includes(liga.owner)) return liga.owner;
  const byJoin = liga.members.filter(m => on.includes(m.pid));
  return byJoin.length ? byJoin[0].pid : liga.owner;
}
function member(liga, pid) { return liga.members.find(m => m.pid === pid); }

function ligaPublic(liga) {
  return {
    id: liga._id, name: liga.name, owner: liga.owner, createdAt: liga.createdAt,
    members: liga.members.map(m => ({ pid: m.pid, name: m.name, country: m.country, ...(liga.stats[m.pid] || { wins: 0, games: 0, correct: 0, booms: 0 }) })),
    history: liga.history.slice(-30).reverse()
  };
}
function roomPublic(r, liga) {
  const st = {
    phase: r.phase, fuse: r.fuse, leader: leaderOf(r, liga), round: r.round,
    online: [...r.online.keys()], lobby: r.lobby.slice(),
    players: r.players.map(p => ({ pid: p.pid, name: p.name, country: p.country, lives: p.lives, alive: p.lives > 0, connected: r.online.has(p.pid), cards: p.cards.length, correct: p.correct })),
    holder: r.holder != null ? r.players[r.holder]?.pid : null,
    dir: r.dir || 1, debt: r.debt || 0, heat: r.heat || 0,
    category: r.cat ? { titulo: r.cat.titulo, tema: r.cat.tema, total: r.cat.respuestas.length } : null,
    used: r.used ? r.used.size : 0, winner: r.winner || null
  };
  return st;
}
async function sendLiga(ligaId) { const l = await getLiga(ligaId); if (l) io.to("liga:" + ligaId).emit("liga", ligaPublic(l)); }
async function sendRoom(r) {
  const l = await getLiga(r.id); if (!l) return;
  const st = roomPublic(r, l);
  io.to("liga:" + r.id).emit("sala", st);
  // cartas: cada jugador recibe solo las suyas
  for (const p of r.players) for (const sid of r.online.get(p.pid) || []) io.to(sid).emit("cartas", p.cards);
}
function aliveIdx(r) { return r.players.map((p, i) => (p.lives > 0 ? i : -1)).filter(i => i >= 0); }
function stepAlive(r, from, dir) {
  const n = r.players.length;
  for (let k = 1; k <= n; k++) { const i = (((from + dir * k) % n) + n) % n; if (r.players[i].lives > 0) return i; }
  return from;
}
function clearTimers(r) { for (const k in r.timers) clearTimeout(r.timers[k]); r.timers = {}; }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function newCategory(r) {
  if (!r.catPool.length) r.catPool = shuffle(CATEGORIES.map((_, i) => i));
  r.cat = CATEGORIES[r.catPool.pop()]; r.used = new Set();
}
function setFuse(r, ms) {
  clearTimeout(r.timers.explode); for (let i = 0; i < 4; i++) clearTimeout(r.timers["h" + i]);
  r.fuseStart = Date.now(); r.fuseMs = ms;
  HEAT.forEach((f, i) => { if (r.heat <= i) r.timers["h" + i] = setTimeout(() => { r.heat = Math.max(r.heat, i + 1); sendRoom(r); }, ms * f); });
  r.timers.explode = setTimeout(() => explode(r), ms);
}
function startRound(r, starter) {
  clearTimers(r);
  r.round++; newCategory(r);
  r.phase = "playing"; r.heat = 0; r.debt = 0; r.holder = starter;
  const [a, b] = FUSES[r.fuse] || FUSES.media;
  setFuse(r, (a + Math.random() * (b - a)) * 1000);
  io.to("liga:" + r.id).emit("ronda", { round: r.round });
  sendRoom(r); skipIfGone(r);
}
async function explode(r) {
  clearTimers(r);
  const p = r.players[r.holder];
  p.lives = Math.max(0, p.lives - 1); p.booms++;
  r.phase = "boom"; r.heat = 4; r.debt = 0;
  io.to("liga:" + r.id).emit("boom", { pid: p.pid, name: p.name, lives: p.lives });
  const alive = aliveIdx(r);
  if (alive.length <= 1) { await finishGame(r, alive.length ? r.players[alive[0]].pid : null); return; }
  sendRoom(r);
  const starter = p.lives > 0 ? r.holder : stepAlive(r, r.holder, r.dir);
  r.timers.next = setTimeout(() => startRound(r, starter), 4000);
}
async function finishGame(r, winnerPid) {
  clearTimers(r);
  r.phase = "over"; r.winner = winnerPid; r.holder = null;
  const liga = await getLiga(r.id);
  if (liga) {
    for (const p of r.players) {
      const s = liga.stats[p.pid] || (liga.stats[p.pid] = { wins: 0, games: 0, correct: 0, booms: 0 });
      s.games++; s.correct += p.correct; s.booms += p.booms; if (p.pid === winnerPid) s.wins++;
    }
    liga.history.push({ at: Date.now(), winner: winnerPid, rounds: r.round, players: r.players.map(p => ({ pid: p.pid, name: p.name, country: p.country, correct: p.correct })) });
    if (liga.history.length > 200) liga.history = liga.history.slice(-200);
    await saveLiga(liga);
    sendLiga(r.id);
  }
  sendRoom(r);
}
function passTo(r, idx) { r.holder = idx; sendRoom(r); skipIfGone(r); }
function skipIfGone(r) {
  clearTimeout(r.timers.skip);
  const h = r.players[r.holder];
  if (r.phase === "playing" && h && !r.online.has(h.pid)) r.timers.skip = setTimeout(() => { if (r.phase === "playing") { r.debt = 0; passTo(r, stepAlive(r, r.holder, r.dir)); } }, 2000);
}

io.on("connection", socket => {
  let ligaId = null, pid = null;
  const fail = msg => socket.emit("problema", msg);

  // Resumen de las ligas guardadas en este dispositivo
  socket.on("misLigas", async (ids, cb) => {
    if (!Array.isArray(ids) || typeof cb !== "function") return;
    const out = [];
    for (const id of ids.slice(0, 30)) { const l = await getLiga(clean(id, 8)); if (l) out.push({ id: l._id, name: l.name, members: l.members.length, games: l.history.length, online: rooms.get(l._id)?.online.size || 0 }); }
    cb(out);
  });

  socket.on("crearLiga", async ({ name, pid: p, perfil }, cb) => {
    name = clean(name, 30); p = clean(p, 40);
    const n = clean(perfil?.name, 16), c = clean(perfil?.country, 8);
    if (!name || !p || !n || !c) return fail("Completá el nombre de la liga, tu nombre y tu bandera.");
    let id; do { id = newLigaId(); } while (await getLiga(id));
    const liga = { _id: id, name, owner: p, createdAt: Date.now(), members: [{ pid: p, name: n, country: c, joinedAt: Date.now() }], stats: {}, history: [] };
    await saveLiga(liga);
    if (typeof cb === "function") cb({ id });
  });

  // Entrar a una liga (si no sos miembro y mandás perfil, te suma)
  socket.on("entrarLiga", async ({ id, pid: p, perfil }, cb) => {
    id = clean(id, 8).toUpperCase(); p = clean(p, 40);
    const liga = await getLiga(id);
    if (!liga) return cb && cb({ error: "No existe una liga con ese código." });
    let m = member(liga, p);
    if (!m) {
      const n = clean(perfil?.name, 16), c = clean(perfil?.country, 8);
      if (!n || !c) return cb && cb({ needProfile: true, name: liga.name });
      if (liga.members.length >= MAX_MEMBERS) return cb && cb({ error: "La liga está llena." });
      if (liga.members.some(x => x.name.toLowerCase() === n.toLowerCase())) return cb && cb({ error: "Ya hay alguien con ese nombre en la liga. Elegí otro." });
      m = { pid: p, name: n, country: c, joinedAt: Date.now() };
      liga.members.push(m); await saveLiga(liga);
    }
    if (ligaId) leave();
    ligaId = id; pid = p;
    socket.join("liga:" + id);
    const r = room(id);
    if (!r.online.has(pid)) r.online.set(pid, new Set());
    r.online.get(pid).add(socket.id);
    if (cb) cb({ ok: true });
    socket.emit("liga", ligaPublic(liga));
    sendLiga(id); sendRoom(r);
  });

  socket.on("perfil", async ({ name, country }) => {
    if (!ligaId) return;
    const liga = await getLiga(ligaId), m = member(liga, pid), r = room(ligaId);
    if (!m || r.players.some(p => p.pid === pid) && r.phase !== "lobby" && r.phase !== "over") return fail("No podés cambiar tu perfil en medio de una partida.");
    const n = clean(name, 16), c = clean(country, 8);
    if (n && n.toLowerCase() !== m.name.toLowerCase() && liga.members.some(x => x.name.toLowerCase() === n.toLowerCase())) return fail("Ya hay alguien con ese nombre en la liga.");
    if (n) m.name = n; if (c) m.country = c;
    await saveLiga(liga); sendLiga(ligaId); sendRoom(r);
  });

  socket.on("renombrarLiga", async name => {
    if (!ligaId) return; const liga = await getLiga(ligaId);
    if (liga.owner !== pid) return; name = clean(name, 30); if (!name) return;
    liga.name = name; await saveLiga(liga); sendLiga(ligaId);
  });

  // Sumarse / salir de la próxima partida
  socket.on("cancha", async quiero => {
    if (!ligaId) return; const r = room(ligaId);
    if (r.phase !== "lobby" && r.phase !== "over") return;
    if (r.phase === "over") { r.phase = "lobby"; r.players = []; r.winner = null; }
    r.lobby = r.lobby.filter(x => x !== pid);
    if (quiero) { if (r.lobby.length >= MAX_PLAYERS) return fail("La cancha está llena (máximo 8 jugadores)."); r.lobby.push(pid); }
    sendRoom(r);
  });

  socket.on("mecha", async f => {
    if (!ligaId || !FUSES[f]) return; const r = room(ligaId), liga = await getLiga(ligaId);
    if (leaderOf(r, liga) !== pid || r.phase !== "lobby") return;
    r.fuse = f; sendRoom(r);
  });

  socket.on("iniciar", async () => {
    if (!ligaId) return; const r = room(ligaId), liga = await getLiga(ligaId);
    if (leaderOf(r, liga) !== pid || (r.phase !== "lobby" && r.phase !== "over")) return;
    const ids = r.lobby.filter(x => r.online.has(x) && member(liga, x));
    if (ids.length < MIN_PLAYERS) return fail(`Se necesitan al menos ${MIN_PLAYERS} jugadores en la cancha para empezar.`);
    r.players = ids.map(x => { const m = member(liga, x); return { pid: x, name: m.name, country: m.country, lives: LIVES, correct: 0, booms: 0, cards: [randomCard(), randomCard()] }; });
    r.round = 0; r.winner = null; r.catPool = []; r.dir = 1;
    startRound(r, Math.floor(Math.random() * r.players.length));
  });

  function holderOk(r) { return r.phase === "playing" && r.players[r.holder]?.pid === pid; }

  socket.on("respuesta", text => {
    if (!ligaId) return; const r = room(ligaId);
    if (!holderOk(r)) return;
    const me = r.players[r.holder];
    text = clean(text, 60); if (!text) return;
    const hits = matchAnswer(r.cat, text);
    const feed = x => io.to("liga:" + r.id).emit("feed", { pid, name: me.name, ...x });
    if (!hits.length) return feed({ ok: false, why: "no vale", text });
    const i = hits.find(k => !r.used.has(k));
    if (i === undefined) return feed({ ok: false, why: "repetida", text: r.cat.respuestas[hits[0]] });
    r.used.add(i); me.correct++;
    feed({ ok: true, text: r.cat.respuestas[i] });
    if (r.used.size >= r.cat.respuestas.length) { newCategory(r); io.to("liga:" + r.id).emit("feed", { sys: true, text: "¡Se agotaron las respuestas! Nueva consigna." }); }
    if (r.debt > 1) { r.debt--; sendRoom(r); return; } // todavía debe respuestas
    r.debt = 0;
    passTo(r, stepAlive(r, r.holder, r.dir));
  });

  socket.on("carta", ({ i, to }) => {
    if (!ligaId) return; const r = room(ligaId);
    if (!holderOk(r)) return;
    const me = r.players[r.holder], card = me.cards[i];
    if (!card) return;
    const sys = text => io.to("liga:" + r.id).emit("feed", { sys: true, card, text });
    const carry = r.debt > 0 ? r.debt : 0; // las respuestas pendientes viajan con la pelota
    if (card === "cambio") {
      newCategory(r); me.cards.splice(i, 1);
      sys(`${me.name} usó Cambiar consigna: "${r.cat.titulo}"`);
      io.to("liga:" + r.id).emit("consigna", {});
      return sendRoom(r);
    }
    let target;
    if (card === "elegir") {
      target = r.players.findIndex(p => p.pid === to);
      if (target < 0 || target === r.holder || r.players[target].lives <= 0) return fail("Elegí a un jugador vivo.");
    }
    me.cards.splice(i, 1);
    if (card === "reversa") { r.dir = -(r.dir || 1); target = stepAlive(r, r.holder, r.dir); r.debt = carry; sys(`${me.name} usó Reversa: ¡cambia el sentido!`); }
    if (card === "mas2") { target = stepAlive(r, r.holder, r.dir); r.debt = carry + 2; sys(`${me.name} usó +2: ${r.players[target].name} tiene que dar ${r.debt} respuestas`); }
    if (card === "mas4") { target = stepAlive(r, r.holder, r.dir); r.debt = carry + 4; sys(`${me.name} usó +4 🔥: ${r.players[target].name} tiene que dar ${r.debt} respuestas`); }
    if (card === "elegir") { r.debt = carry; sys(`${me.name} le pasó la pelota a ${r.players[target].name}`); }
    if (card === "bomba") {
      target = stepAlive(r, r.holder, r.dir); r.debt = carry; r.heat = 4;
      const left = Math.max(0, r.fuseMs - (Date.now() - r.fuseStart));
      setFuse(r, Math.min(left, 3000 + Math.random() * 2000));
      sys(`${me.name} pasó la pelota ¡a punto de explotar! 💣`);
    }
    passTo(r, target);
  });

  socket.on("salirLiga", () => leave());
  socket.on("disconnect", () => leave());

  async function leave() {
    if (!ligaId) return;
    const r = rooms.get(ligaId), id = ligaId, me = pid;
    socket.leave("liga:" + id); ligaId = null; pid = null;
    if (!r) return;
    const s = r.online.get(me); if (s) { s.delete(socket.id); if (!s.size) r.online.delete(me); }
    if (!r.online.has(me)) {
      r.lobby = r.lobby.filter(x => x !== me || r.phase === "playing" || r.phase === "boom");
      if (r.phase === "playing" || r.phase === "boom") {
        // si se desconecta en medio de la partida, la pelota pasa sola cuando le toca (ver skipIfGone)
        skipIfGone(r);
      }
    }
    if (!r.online.size) { setTimeout(() => { if (!r.online.size) { clearTimers(r); rooms.delete(id); } }, 10 * 60 * 1000); }
    sendRoom(r);
  }
});


// ======================================================================
// ONCE DE ORO — draft con presupuesto y votación puesto por puesto
// ======================================================================
const DRAFT_LIGAS = {}; // codigo -> { liga, pais, codigo, flag, clubes, jugadores:[{id,n,p,d,nac,v,c}] }
const LIGA_FLAG = { eng: "gb-eng", esp: "es", ita: "it", ger: "de", fra: "fr", por: "pt", ned: "nl", bel: "be", tur: "tr", ksa: "sa", usa: "us", mex: "mx", bra: "br", arg: "ar", eng2: "gb-eng" };
for (const f of fs.readdirSync(__dirname).filter(f => /^draft_.*\.json$/.test(f))) {
  try {
    const L = JSON.parse(fs.readFileSync(path.join(__dirname, f), "utf8"));
    const jug = []; let id = 0;
    for (const club of L.clubes) for (const j of club.jugadores) {
      if (!j || !j.n || !["GK", "DF", "MF", "FW"].includes(j.p)) continue;
      const v = Math.max(0.1, Math.round((+j.v || 0.5) * 10) / 10);
      jug.push({ id: id++, n: String(j.n), p: j.p, d: j.d || j.p, nac: j.nac || "", v, c: club.nombre });
    }
    const top = jug.map(j => j.v).sort((a, b) => b - a).slice(0, 40);
    DRAFT_LIGAS[L.codigo] = { ref: top.reduce((a, b) => a + b, 0) / Math.max(1, top.length), liga: L.liga, pais: L.pais, codigo: L.codigo, flag: LIGA_FLAG[L.codigo] || "", clubes: L.clubes.map(c => c.nombre), jugadores: jug };
  } catch (e) { console.error("Error leyendo", f, e.message); }
}
console.log(`Once de Oro: ${Object.keys(DRAFT_LIGAS).length} ligas cargadas`);
app.get("/draft/liga/:cod", (req, res) => {
  const L = DRAFT_LIGAS[req.params.cod];
  if (!L) return res.status(404).json({ error: "no existe" });
  res.set("Cache-Control", "public, max-age=3600").json(L);
});
function effBudget(r) {
  if (!r.ajustar || !r.liga) return r.budget;
  const base = (DRAFT_LIGAS.eng || Object.values(DRAFT_LIGAS)[0]).ref, f = Math.min(1.2, DRAFT_LIGAS[r.liga].ref / base);
  return Math.max(5, Math.round(r.budget * f));
}

const FORMACIONES = {
  "4-3-3": ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"],
  "4-4-2": ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW", "FW"],
  "4-2-3-1": ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "MF", "FW"],
  "3-5-2": ["GK", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "MF", "FW", "FW"],
  "3-4-3": ["GK", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW", "FW", "FW"],
  "5-3-2": ["GK", "DF", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW"],
  "4-1-4-1": ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "MF", "FW"],
  "5-4-1": ["GK", "DF", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "MF", "FW"]
};
const ARMADO_MS = 15 * 60 * 1000, VOTO_MS = 15 * 1000, REVELA_MS = 5000, D_MIN = 3, D_MAX = 8;
const drooms = new Map();
function dCode() { const L = "ABCDEFGHJKLMNPQRSTUVWXYZ"; let c; do { c = Array.from({ length: 4 }, () => L[Math.floor(Math.random() * L.length)]).join(""); } while (drooms.has(c)); return c; }
function dPublic(r) {
  const showTeams = r.phase === "resultado";
  return {
    code: r.code, host: r.host, budget: effBudget(r), base: r.budget, ajustar: !!r.ajustar, phase: r.phase, liga: r.liga ? { codigo: r.liga, liga: DRAFT_LIGAS[r.liga].liga, pais: DRAFT_LIGAS[r.liga].pais, flag: DRAFT_LIGAS[r.liga].flag } : null,
    deadline: r.deadline || null, now: Date.now(),
    players: r.players.map(p => ({
      pid: p.pid, name: p.name, country: p.country, connected: p.connected, ready: p.ready,
      picks: p.team ? p.team.slots.filter(x => x != null).length : 0,
      votes: r.phase === "votacion" || r.phase === "resultado" ? p.votes : undefined,
      spent: showTeams ? p.spent : undefined,
      team: showTeams ? teamView(r, p) : undefined
    })),
    vote: r.phase === "votacion" ? { round: r.vround, total: 11, endsAt: r.vEnds, reveal: !!r.vReveal, cards: r.vCards, voted: Object.keys(r.vVotes || {}).length, result: r.vReveal ? r.vResult : null } : null
  };
}
function teamView(r, p) {
  const L = DRAFT_LIGAS[r.liga];
  return { formation: p.team.formation, slots: p.team.slots.map(id => (id == null ? null : L.jugadores[id])) };
}
function dBroadcast(r) { io.to("draft:" + r.code).emit("d:sala", dPublic(r)); }
function dClear(r) { clearTimeout(r.tArmado); clearTimeout(r.tVoto); clearTimeout(r.tNext); }
function sortedSlots(team) {
  // orden de votación: arquero, defensores, mediocampistas, delanteros (según la formación)
  const order = { GK: 0, DF: 1, MF: 2, FW: 3 }, f = FORMACIONES[team.formation];
  return f.map((cat, i) => ({ cat, id: team.slots[i] })).sort((a, b) => order[a.cat] - order[b.cat]);
}
function startVoting(r) {
  dClear(r);
  r.phase = "votacion"; r.vround = 0;
  r.players.forEach(p => { p.votes = 0; if (!p.team) p.team = { formation: "4-3-3", slots: Array(11).fill(null) }; p.sorted = sortedSlots(p.team); });
  nextVoteRound(r);
}
function nextVoteRound(r) {
  clearTimeout(r.tVoto); clearTimeout(r.tNext);
  r.vround++;
  if (r.vround > 11) return finishDraft(r);
  const L = DRAFT_LIGAS[r.liga];
  // cartas de la ronda: el jugador de cada equipo en ese puesto (en orden aleatorio, sin mostrar el dueño)
  const cards = r.players.map(p => { const s = p.sorted[r.vround - 1]; return { owner: p.pid, cat: s.cat, j: s.id == null ? null : L.jugadores[s.id] }; });
  for (let i = cards.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [cards[i], cards[k]] = [cards[k], cards[i]]; }
  r.vCardsFull = cards;
  r.vCards = cards.map((c, i) => ({ k: i, cat: c.cat, j: c.j }));
  r.vVotes = {}; r.vReveal = false; r.vResult = null;
  r.vEnds = Date.now() + VOTO_MS;
  cards.forEach((c, i) => { const p = r.players.find(x => x.pid === c.owner); if (p && p.connected && p.sid) io.to(p.sid).emit("d:miCarta", i); });
  r.tVoto = setTimeout(() => revealRound(r), VOTO_MS);
  dBroadcast(r);
}
function revealRound(r) {
  clearTimeout(r.tVoto);
  const tally = r.vCardsFull.map(() => 0);
  for (const k of Object.values(r.vVotes)) tally[k]++;
  r.vCardsFull.forEach((c, i) => { const p = r.players.find(x => x.pid === c.owner); if (p) p.votes += tally[i]; });
  r.vReveal = true;
  r.vResult = r.vCardsFull.map((c, i) => ({ k: i, owner: c.owner, votes: tally[i] }));
  dBroadcast(r);
  r.tNext = setTimeout(() => nextVoteRound(r), REVELA_MS);
}
function finishDraft(r) {
  dClear(r);
  r.phase = "resultado";
  r.players.sort((a, b) => b.votes - a.votes || a.spent - b.spent);
  dBroadcast(r);
}
function validTeam(r, team) {
  const L = DRAFT_LIGAS[r.liga], f = FORMACIONES[team?.formation];
  if (!f || !Array.isArray(team.slots) || team.slots.length !== 11) return null;
  const seen = new Set(); let spent = 0;
  const slots = team.slots.map((id, i) => {
    if (id == null) return null;
    id = +id; const j = L.jugadores[id];
    if (!j || j.p !== f[i] || seen.has(id)) return null;
    seen.add(id); spent += j.v; return id;
  });
  spent = Math.round(spent * 10) / 10;
  if (spent > effBudget(r) + 1e-6) return null;
  return { team: { formation: team.formation, slots }, spent };
}
function maybeAllReady(r) {
  const on = r.players.filter(p => p.connected);
  if (r.phase === "armado" && on.length && on.every(p => p.ready)) startVoting(r);
}

io.on("connection", socket => {
  let r = null, me = null;
  const fail = m => socket.emit("d:problema", m);
  function attach(room, p) {
    r = room; me = p; p.connected = true; p.sid = socket.id;
    socket.join("draft:" + room.code);
    socket.emit("d:unido", { code: room.code });
    if (p.team) socket.emit("d:miEquipo", { ...p.team, spent: p.spent });
    dBroadcast(room);
  }
  socket.on("d:crear", ({ name, country, pid, budget }) => {
    name = clean(name, 16); country = clean(country, 8); pid = clean(pid, 40); budget = Math.round(+budget);
    if (!name || !country || !pid) return fail("Completá tu nombre y elegí una bandera.");
    if (!(budget >= 20 && budget <= 5000)) return fail("El presupuesto tiene que estar entre 20 y 5000 millones.");
    if (!Object.keys(DRAFT_LIGAS).length) return fail("Todavía no hay ligas cargadas.");
    const room = { code: dCode(), host: pid, budget, ajustar: true, phase: "lobby", players: [] };
    drooms.set(room.code, room);
    const p = { pid, name, country, connected: true, ready: false, team: null, spent: 0, votes: 0 };
    room.players.push(p); attach(room, p);
  });
  socket.on("d:unir", ({ code, name, country, pid }) => {
    code = clean(code, 4).toUpperCase(); name = clean(name, 16); country = clean(country, 8); pid = clean(pid, 40);
    const room = drooms.get(code);
    if (!room) return fail("No existe una partida con ese código.");
    const back = room.players.find(p => p.pid === pid);
    if (back) return attach(room, back);
    if (!name || !country) return fail("Completá tu nombre y elegí una bandera.");
    if (room.phase !== "lobby") return fail("Esa partida ya empezó.");
    if (room.players.length >= D_MAX) return fail("La partida está llena (máximo 8).");
    if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return fail("Ya hay alguien con ese nombre.");
    const p = { pid, name, country, connected: true, ready: false, team: null, spent: 0, votes: 0 };
    room.players.push(p); attach(room, p);
  });
  socket.on("d:presupuesto", b => {
    if (!r || r.host !== me.pid || r.phase !== "lobby") return;
    b = Math.round(+b); if (b >= 20 && b <= 5000) { r.budget = b; dBroadcast(r); }
  });
  socket.on("d:ajustar", v => {
    if (!r || r.host !== me.pid || r.phase !== "lobby") return;
    r.ajustar = !!v; dBroadcast(r);
  });
  socket.on("d:iniciar", () => {
    if (!r || r.host !== me.pid || (r.phase !== "lobby" && r.phase !== "resultado")) return;
    r.players = r.players.filter(p => p.connected);
    if (r.players.length < D_MIN) return fail(`Se necesitan al menos ${D_MIN} jugadores (nadie puede votarse a sí mismo).`);
    const codes = Object.keys(DRAFT_LIGAS);
    r.liga = codes[Math.floor(Math.random() * codes.length)];
    r.players.forEach(p => { p.ready = false; p.team = null; p.spent = 0; p.votes = 0; });
    r.phase = "armado"; r.deadline = Date.now() + ARMADO_MS;
    dClear(r); r.tArmado = setTimeout(() => startVoting(r), ARMADO_MS);
    io.to("draft:" + r.code).emit("d:miEquipo", null);
    dBroadcast(r);
  });
  socket.on("d:equipo", team => {
    if (!r || r.phase !== "armado") return;
    const ok = validTeam(r, team);
    if (!ok) return fail("Ese equipo no es válido (revisá el presupuesto y los puestos).");
    me.team = ok.team; me.spent = ok.spent;
    socket.emit("d:miEquipo", { ...ok.team, spent: ok.spent });
    dBroadcast(r);
  });
  socket.on("d:listo", v => {
    if (!r || r.phase !== "armado") return;
    me.ready = !!v; dBroadcast(r); maybeAllReady(r);
  });
  socket.on("d:voto", k => {
    if (!r || r.phase !== "votacion" || r.vReveal) return;
    k = +k; const c = r.vCardsFull[k];
    if (!c) return;
    if (c.owner === me.pid) return fail("No podés votar a tu propio jugador.");
    if (!c.j) return fail("Ese equipo dejó el puesto vacío.");
    r.vVotes[me.pid] = k;
    socket.emit("d:miVoto", k);
    dBroadcast(r);
    const voters = r.players.filter(p => p.connected).length;
    if (Object.keys(r.vVotes).length >= voters) revealRound(r);
  });
  socket.on("d:salir", () => dLeave(true));
  socket.on("disconnect", () => dLeave(false));
  function dLeave(explicit) {
    if (!r || !me || me.sid !== socket.id) return;
    const room = r; me.connected = false;
    if (explicit && room.phase === "lobby") room.players = room.players.filter(p => p !== me);
    if (room.host === me.pid) { const nh = room.players.find(p => p.connected); if (nh) room.host = nh.pid; }
    socket.leave("draft:" + room.code); r = null; me = null;
    if (!room.players.some(p => p.connected)) { setTimeout(() => { if (!room.players.some(p => p.connected)) { dClear(room); drooms.delete(room.code); } }, 30 * 60 * 1000); return; }
    maybeAllReady(room);
    dBroadcast(room);
  }
});

const PORT = process.env.PORT || 3000;
initStore().then(() => server.listen(PORT, () => console.log(`Templo del Gol escuchando en http://localhost:${PORT}`)));
