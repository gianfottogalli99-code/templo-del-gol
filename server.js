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

const PORT = process.env.PORT || 3000;
initStore().then(() => server.listen(PORT, () => console.log(`Templo del Gol escuchando en http://localhost:${PORT}`)));
