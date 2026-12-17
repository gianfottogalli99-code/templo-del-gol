// Templo del Gol — servidor de "Pelota Caliente"
// Node.js + Express + Socket.IO. El servidor es la autoridad: controla turnos, mecha y respuestas.
const path = require("path");
const fs = require("fs");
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

// ---------- Salas ----------
const FUSES = { corta: [10, 20], media: [18, 35], larga: [30, 55] };
const LIVES = 3, MAX_PLAYERS = 8, MIN_PLAYERS = 3;
const rooms = new Map();

function newCode() {
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let c; do { c = Array.from({ length: 4 }, () => L[Math.floor(Math.random() * L.length)]).join(""); } while (rooms.has(c));
  return c;
}
function clean(s, n) { return String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n); }
function publicState(room) {
  return {
    code: room.code, phase: room.phase, leader: room.leader, fuse: room.fuse, round: room.round,
    players: room.players.map(p => ({ pid: p.pid, name: p.name, country: p.country, lives: p.lives, alive: p.lives > 0, connected: p.connected })),
    holder: room.holder != null ? room.players[room.holder]?.pid : null,
    category: room.cat ? { titulo: room.cat.titulo, tema: room.cat.tema, total: room.cat.respuestas.length } : null,
    used: room.used ? [...room.used].map(i => room.cat.respuestas[i]) : [],
    hurry: !!room.hurry, winner: room.winner || null
  };
}
function broadcast(room) { io.to(room.code).emit("state", publicState(room)); }
function aliveIdx(room) { return room.players.map((p, i) => (p.lives > 0 ? i : -1)).filter(i => i >= 0); }
function nextAlive(room, from) {
  const n = room.players.length;
  for (let k = 1; k <= n; k++) { const i = (from + k) % n; if (room.players[i].lives > 0) return i; }
  return from;
}
function clearTimers(room) { for (const t of ["tExplode", "tHurry", "tNext", "tSkip"]) { clearTimeout(room[t]); room[t] = null; } }

function startRound(room, starter) {
  clearTimers(room);
  room.round++;
  if (!room.catPool.length) room.catPool = shuffle(CATEGORIES.map((_, i) => i));
  room.cat = CATEGORIES[room.catPool.pop()];
  room.used = new Set();
  room.phase = "playing";
  room.hurry = false;
  room.holder = starter;
  const [a, b] = FUSES[room.fuse] || FUSES.media;
  const ms = (a + Math.random() * (b - a)) * 1000;
  room.tHurry = setTimeout(() => { room.hurry = true; broadcast(room); }, ms * 0.72);
  room.tExplode = setTimeout(() => explode(room), ms);
  io.to(room.code).emit("round", { round: room.round });
  broadcast(room);
  skipIfGone(room);
}
function explode(room) {
  clearTimers(room);
  const p = room.players[room.holder];
  p.lives = Math.max(0, p.lives - 1);
  room.phase = "boom";
  io.to(room.code).emit("boom", { pid: p.pid, name: p.name, lives: p.lives });
  const alive = aliveIdx(room);
  if (alive.length <= 1) {
    room.phase = "over";
    room.winner = alive.length ? room.players[alive[0]].pid : null;
    room.holder = null;
    setTimeout(() => broadcast(room), 2500);
    broadcast(room);
    return;
  }
  broadcast(room);
  const starter = p.lives > 0 ? room.holder : nextAlive(room, room.holder);
  room.tNext = setTimeout(() => startRound(room, starter), 4000);
}
function passBall(room) {
  room.holder = nextAlive(room, room.holder);
  broadcast(room);
  skipIfGone(room);
}
function skipIfGone(room) {
  // si el que tiene la pelota está desconectado, la pasa sola después de 2 s
  clearTimeout(room.tSkip);
  const h = room.players[room.holder];
  if (room.phase === "playing" && h && !h.connected) room.tSkip = setTimeout(() => { if (room.phase === "playing") passBall(room); }, 2000);
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

io.on("connection", socket => {
  let room = null, me = null;
  const fail = msg => socket.emit("problem", msg);

  function attach(r, p) {
    room = r; me = p; p.connected = true; p.sid = socket.id;
    socket.join(r.code);
    socket.emit("joined", { code: r.code, pid: p.pid });
    broadcast(r);
  }

  socket.on("create", ({ name, country, pid }) => {
    name = clean(name, 16); country = clean(country, 8); pid = clean(pid, 40);
    if (!name || !country || !pid) return fail("Completá tu nombre y elegí una bandera.");
    const code = newCode();
    const r = { code, phase: "lobby", leader: pid, fuse: "media", round: 0, players: [], catPool: [], holder: null };
    rooms.set(code, r);
    const p = { pid, name, country, lives: LIVES, connected: true };
    r.players.push(p);
    attach(r, p);
  });

  socket.on("join", ({ code, name, country, pid }) => {
    code = clean(code, 4).toUpperCase(); name = clean(name, 16); country = clean(country, 8); pid = clean(pid, 40);
    const r = rooms.get(code);
    if (!r) return fail("No existe una sala con ese código.");
    const back = r.players.find(p => p.pid === pid);
    if (back) return attach(r, back); // reconexión
    if (!name || !country) return fail("Completá tu nombre y elegí una bandera.");
    if (r.phase !== "lobby") return fail("Esa partida ya empezó. Esperá a que termine.");
    if (r.players.length >= MAX_PLAYERS) return fail("La sala está llena (máximo 8 jugadores).");
    if (r.players.some(p => p.country === country)) return fail("Esa bandera ya la eligió otro jugador. Elegí otra.");
    if (r.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return fail("Ya hay alguien con ese nombre en la sala.");
    const p = { pid, name, country, lives: LIVES, connected: true };
    r.players.push(p);
    attach(r, p);
  });

  socket.on("fuse", f => {
    if (!room || room.leader !== me.pid || room.phase !== "lobby" || !FUSES[f]) return;
    room.fuse = f; broadcast(room);
  });

  socket.on("start", () => {
    if (!room || room.leader !== me.pid || room.phase !== "lobby") return;
    room.players = room.players.filter(p => p.connected);
    if (room.players.length < MIN_PLAYERS) return fail(`Se necesitan al menos ${MIN_PLAYERS} jugadores para empezar.`);
    room.players.forEach(p => (p.lives = LIVES));
    room.round = 0; room.winner = null; room.catPool = [];
    startRound(room, Math.floor(Math.random() * room.players.length));
  });

  socket.on("answer", text => {
    if (!room || room.phase !== "playing" || room.players[room.holder]?.pid !== me.pid) return;
    text = clean(text, 60);
    if (!text) return;
    const hits = matchAnswer(room.cat, text);
    if (!hits.length) return io.to(room.code).emit("feed", { ok: false, why: "no vale", pid: me.pid, name: me.name, text });
    const i = hits.find(k => !room.used.has(k));
    if (i === undefined) return io.to(room.code).emit("feed", { ok: false, why: "repetida", pid: me.pid, name: me.name, text: room.cat.respuestas[hits[0]] });
    room.used.add(i);
    io.to(room.code).emit("feed", { ok: true, pid: me.pid, name: me.name, text: room.cat.respuestas[i] });
    if (room.used.size >= room.cat.respuestas.length) { // se agotó la lista: nueva consigna, sigue la misma mecha
      if (!room.catPool.length) room.catPool = shuffle(CATEGORIES.map((_, k) => k));
      room.cat = CATEGORIES[room.catPool.pop()]; room.used = new Set();
    }
    passBall(room);
  });

  socket.on("lobby", () => { // volver a jugar con la misma sala
    if (!room || room.leader !== me.pid || room.phase !== "over") return;
    clearTimers(room);
    room.phase = "lobby"; room.holder = null; room.cat = null; room.used = null; room.winner = null;
    room.players = room.players.filter(p => p.connected);
    room.players.forEach(p => (p.lives = LIVES));
    broadcast(room);
  });

  socket.on("leave", () => leave(true));
  socket.on("disconnect", () => leave(false));

  function leave(explicit) {
    if (!room || !me || me.sid !== socket.id) return;
    const r = room;
    me.connected = false;
    if (r.phase === "lobby" && explicit) r.players = r.players.filter(p => p !== me);
    else if (explicit && r.phase !== "over") { me.lives = 0; if (r.players[r.holder] === me) passBall(r); }
    if (r.leader === me.pid) { const nl = r.players.find(p => p.connected); if (nl) r.leader = nl.pid; }
    socket.leave(r.code);
    room = null; me = null;
    if (!r.players.some(p => p.connected)) { setTimeout(() => { if (!r.players.some(p => p.connected)) { clearTimers(r); rooms.delete(r.code); } }, 5 * 60 * 1000); return; }
    if (r.phase === "playing") {
      if (aliveIdx(r).length <= 1) { clearTimers(r); r.phase = "over"; r.winner = r.players[aliveIdx(r)[0]]?.pid || null; r.holder = null; }
      else skipIfGone(r);
    }
    broadcast(r);
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Templo del Gol escuchando en http://localhost:${PORT}`));
