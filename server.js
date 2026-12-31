// "Who's Most Likely...?" party game server.
// Express serves the static screens, Socket.IO carries the game. All state is in memory.

const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const questions = require('./questions.json');

const PORT = process.env.PORT || 3000;
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 6;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public'), { index: 'player.html' }));
app.get('/ping', (req, res) => res.send('ok')); // keeps free hosts awake during a game
app.get('/host',(req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));

// ---------- helpers ----------

// All non-internal IPv4 addresses of this machine (the first one is used for the join URL).
function lanAddresses() {
  const found = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) found.push(net.address);
    }
  }
  // Prefer typical home Wi-Fi ranges over virtual adapters.
  found.sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
  return found;
}

// Address players should open. Online: the address the host screen was opened at.
// On the laptop (localhost): the laptop's Wi-Fi address, so phones can reach it.
function joinBaseUrl(hostOrigin) {
  try {
    const url = new URL(hostOrigin);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!local && /^https?:$/.test(url.protocol)) return url.origin;
  } catch (e) {
    // no usable origin sent: fall through to the local network address
  }
  return `http://${lanAddresses()[0] || 'localhost'}:${PORT}`;
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- game state ----------

const rooms = new Map(); // code -> room

function createRoom(hostSocketId) {
  let code;
  do code = String(Math.floor(1000 + Math.random() * 9000));
  while (rooms.has(code));
  const room = {
    code,
    hostSocketId,
    phase: 'lobby', // lobby | question | results | final
    players: [], // { name, id, socketId, connected }
    order: [], // shuffled questions
    qIndex: 0,
    votes: {}, // voter name -> voted name
    results: [], // [{ name, count, winner }] for the current question
    wins: {}, // player name -> [titles]
  };
  rooms.set(code, room);
  return room;
}

// Send every screen its own view of the room. Votes are never sent before results.
function sync(room) {
  const question = room.order[room.qIndex];
  const base = {
    phase: room.phase,
    code: room.code,
    number: room.qIndex + 1,
    total: room.order.length,
    question: question ? question.text : null,
  };

  io.to(room.hostSocketId).emit('state', {
    ...base,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    players: room.players.map((p) => ({
      name: p.name,
      connected: p.connected,
      voted: p.name in room.votes,
    })),
    results: room.phase === 'results' ? room.results : [],
    summary:
      room.phase === 'final'
        ? room.players.map((p) => ({ name: p.name, titles: room.wins[p.name] || [] }))
        : [],
  });

  for (const p of room.players) {
    if (!p.connected) continue;
    io.to(p.socketId).emit('state', {
      ...base,
      name: p.name,
      playerCount: room.players.length,
      options: room.players.filter((o) => o.name !== p.name).map((o) => o.name), // never yourself
      voted: p.name in room.votes,
    });
  }
}

function finishQuestion(room) {
  const counts = {};
  for (const p of room.players) counts[p.name] = 0;
  for (const target of Object.values(room.votes)) counts[target]++;
  const max = Math.max(...Object.values(counts));
  const title = room.order[room.qIndex].title;

  room.results = room.players
    .map((p) => ({ name: p.name, count: counts[p.name], winner: counts[p.name] === max }))
    .sort((a, b) => b.count - a.count);
  for (const r of room.results) {
    if (r.winner) (room.wins[r.name] = room.wins[r.name] || []).push(title); // ties: all win
  }
  room.phase = 'results';
}

// ---------- sockets ----------

io.on('connection', (socket) => {
  // Host creates a room, or re-attaches to its room after a refresh.
  socket.on('host:create', async (data, ack) => {
    if (typeof ack !== 'function') return;
    let room = rooms.get(String((data && data.code) || ''));
    if (room) room.hostSocketId = socket.id;
    else room = createRoom(socket.id);
    socket.data.role = 'host';
    socket.data.code = room.code;

    const baseUrl = joinBaseUrl(data && data.origin);
    const qr = await QRCode.toDataURL(`${baseUrl}/?room=${room.code}`, { margin: 1, width: 320 });
    ack({ code: room.code, url: baseUrl, qr });
    sync(room);
  });

  // Player joins, or reconnects under the same name.
  socket.on('player:join', (data, ack) => {
    if (typeof ack !== 'function') return;
    const code = String((data && data.code) || '').trim();
    const name = String((data && data.name) || '').trim().slice(0, 20);
    const id = String((data && data.id) || '');
    const room = rooms.get(code);
    if (!room) return ack({ ok: false, error: 'كود الأوضة غلط' });
    if (!name) return ack({ ok: false, error: 'اكتب اسمك الأول' });

    let player = room.players.find((p) => p.name === name);
    if (player) {
      // Same name: allowed only for the same device, or to restore a disconnected player.
      if (player.connected && player.id !== id) {
        return ack({ ok: false, error: 'الاسم ده موجود، اختار اسم تاني' });
      }
      player.id = id;
      player.socketId = socket.id;
      player.connected = true;
    } else {
      if (room.phase !== 'lobby') return ack({ ok: false, error: 'اللعبة بدأت خلاص' });
      if (room.players.length >= MAX_PLAYERS) return ack({ ok: false, error: 'الأوضة كاملة' });
      player = { name, id, socketId: socket.id, connected: true };
      room.players.push(player);
    }
    socket.data.role = 'player';
    socket.data.code = code;
    ack({ ok: true });
    sync(room);
  });

  socket.on('host:start', (ack) => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostSocketId !== socket.id || room.phase !== 'lobby') return;
    if (room.players.length < MIN_PLAYERS) {
      if (typeof ack === 'function') ack({ ok: false });
      return;
    }
    room.order = shuffle(questions);
    room.qIndex = 0;
    room.votes = {};
    room.wins = {};
    room.phase = 'question';
    sync(room);
  });

  socket.on('player:vote', (target) => {
    const room = rooms.get(socket.data.code);
    if (!room || room.phase !== 'question') return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player || player.name in room.votes) return; // one vote each
    if (target === player.name) return; // no self votes
    if (!room.players.some((p) => p.name === target)) return;

    room.votes[player.name] = target;
    if (Object.keys(room.votes).length === room.players.length) finishQuestion(room);
    sync(room);
  });

  socket.on('host:next', () => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostSocketId !== socket.id || room.phase !== 'results') return;
    if (room.qIndex + 1 >= room.order.length) {
      room.phase = 'final';
    } else {
      room.qIndex++;
      room.votes = {};
      room.phase = 'question';
    }
    sync(room);
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.code);
    if (!room || socket.data.role !== 'player') return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) return; // already replaced by a newer connection
    if (room.phase === 'lobby') {
      room.players = room.players.filter((p) => p !== player); // free the seat
    } else {
      player.connected = false; // keep the seat; the game waits for them
    }
    sync(room);
  });
});

server.listen(PORT, () => {
  const ips = lanAddresses();
  console.log('\n"Who\'s Most Likely...?" is running\n');
  console.log(`  Host screen (this computer): http://localhost:${PORT}/host`);
  if (ips.length === 0) console.log('  No network address found - are you connected to Wi-Fi?');
  for (const ip of ips) console.log(`  Players (phones on same Wi-Fi): http://${ip}:${PORT}`);
  console.log('');
});
