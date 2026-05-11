const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

// rooms[code] = { host: ws, guest: ws | null, hostName: string, guestName: string }
const rooms = {};

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no confusable chars (0/O, 1/I)
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms[code] ? generateCode() : code; // retry on collision
}

function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function cleanupRoom(code) {
  const room = rooms[code];
  if (!room) return;
  // Notify whoever is left that the other player disconnected
  if (room.host && room.host.readyState === WebSocket.OPEN) {
    send(room.host, { type: 'partner_left' });
  }
  if (room.guest && room.guest.readyState === WebSocket.OPEN) {
    send(room.guest, { type: 'partner_left' });
  }
  delete rooms[code];
  console.log(`Room ${code} closed`);
}

wss.on('connection', ws => {
  ws._roomCode = null;
  ws._role = null; // 'host' or 'guest'

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {

      // ── Host creates a room ──
      case 'create': {
        const code = generateCode();
        rooms[code] = { host: ws, guest: null, hostName: msg.name || 'Player 1', guestName: '' };
        ws._roomCode = code;
        ws._role = 'host';
        send(ws, { type: 'created', code });
        console.log(`Room ${code} created by ${msg.name}`);
        break;
      }

      // ── Guest joins a room ──
      case 'join': {
        const code = (msg.code || '').toUpperCase().trim();
        const room = rooms[code];
        if (!room) {
          send(ws, { type: 'error', reason: 'Room not found. Check the code and try again.' });
          return;
        }
        if (room.guest) {
          send(ws, { type: 'error', reason: 'Room is full.' });
          return;
        }
        room.guest = ws;
        room.guestName = msg.name || 'Player 2';
        ws._roomCode = code;
        ws._role = 'guest';
        // Tell guest they're in
        send(ws, { type: 'joined', hostName: room.hostName });
        // Tell host the guest arrived
        send(room.host, { type: 'guest_joined', guestName: room.guestName });
        console.log(`Room ${code}: ${room.guestName} joined`);
        break;
      }

      // ── Host broadcasts game state to guest ──
      case 'state': {
        const room = rooms[ws._roomCode];
        if (!room || ws._role !== 'host') return;
        send(room.guest, { type: 'state', payload: msg.payload });
        break;
      }

      // ── Guest sends inputs to host ──
      case 'input': {
        const room = rooms[ws._roomCode];
        if (!room || ws._role !== 'guest') return;
        send(room.host, { type: 'input', payload: msg.payload });
        break;
      }

      // ── Either player sends a chat/event message (wave clear, death, etc.) ──
      case 'event': {
        const room = rooms[ws._roomCode];
        if (!room) return;
        const partner = ws._role === 'host' ? room.guest : room.host;
        send(partner, { type: 'event', payload: msg.payload });
        break;
      }

      // ── Ping to keep connection alive (Render closes idle WS after 60s) ──
      case 'ping': {
        send(ws, { type: 'pong' });
        break;
      }
    }
  });

  ws.on('close', () => {
    if (ws._roomCode) cleanupRoom(ws._roomCode);
  });

  ws.on('error', err => {
    console.error('WS error:', err.message);
    if (ws._roomCode) cleanupRoom(ws._roomCode);
  });
});

console.log(`UndyingEcho relay server running on port ${PORT}`);
