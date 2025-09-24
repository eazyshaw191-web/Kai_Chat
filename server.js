
require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const bodyParser = require('body-parser');
const cors = require('cors');

const DB_PATH = path.join(__dirname, 'data', 'kai.db');
const dbdir = path.join(__dirname,'data');
const fs = require('fs');
if (!fs.existsSync(dbdir)) fs.mkdirSync(dbdir);

const db = new Database(DB_PATH);
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  name TEXT,
  password TEXT,
  coins INTEGER DEFAULT 0,
  vip INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  coins INTEGER,
  amount_pkr INTEGER,
  created_at INTEGER
);
`);

const CEO_EMAIL = process.env.CEO_EMAIL || 'ceo@kai.local';
const PORT = process.env.PORT || 3000;

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// Simple helpers
function findUserByEmail(email){
  return db.prepare('SELECT id,email,name,coins,vip FROM users WHERE email = ?').get(email);
}
function getUserById(id){
  return db.prepare('SELECT id,email,name,coins,vip FROM users WHERE id = ?').get(id);
}

// Register (offline user creation)
app.post('/api/register', async (req,res)=>{
  const { email, password, name } = req.body || {};
  if (!email || !password) return res.status(400).json({ error:'email and password required' });
  const exists = db.prepare('SELECT 1 FROM users WHERE email=?').get(email);
  if (exists) return res.status(400).json({ error:'user exists' });
  const id = uuidv4();
  const hash = bcrypt.hashSync(password, 10);
  const coins = (email === CEO_EMAIL) ? 1000000000000 : 100; // CEO gets lots of coins by default
  db.prepare('INSERT INTO users (id,email,name,password,coins) VALUES (?,?,?,?,?)')
    .run(id,email,name||'',hash,coins);
  const user = getUserById(id);
  res.json({ user, token: id });
});

// Login (offline)
app.post('/api/login', (req,res)=>{
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error:'email and password required' });
  const row = db.prepare('SELECT id,email,name,password,coins,vip FROM users WHERE email = ?').get(email);
  if (!row) return res.status(400).json({ error:'invalid credentials' });
  const ok = bcrypt.compareSync(password, row.password);
  if (!ok) return res.status(400).json({ error:'invalid credentials' });
  // token is user id for local/offline demo
  res.json({ user:{ id: row.id, email: row.email, name: row.name, coins: row.coins, vip: row.vip }, token: row.id });
});

// get profile (auth by token header)
app.get('/api/me', (req,res)=>{
  const token = req.headers['x-token'];
  if (!token) return res.status(401).json({ error:'missing token' });
  const user = getUserById(token);
  if (!user) return res.status(401).json({ error:'invalid token' });
  // if CEO, show infinite coins marker
  if (user.email === CEO_EMAIL) user.coins = Number.MAX_SAFE_INTEGER;
  res.json({ user });
});

// mock purchase: amount_pkr -> coins (1 PKR = 1 coin)
app.post('/api/purchase', (req,res)=>{
  const token = req.headers['x-token'];
  const { amount_pkr } = req.body || {};
  if (!token) return res.status(401).json({ error:'missing token' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(token);
  if (!user) return res.status(401).json({ error:'invalid token' });
  const coins = parseInt(amount_pkr) || 0;
  if (coins <= 0) return res.status(400).json({ error:'invalid amount' });
  // record purchase
  const id = uuidv4();
  db.prepare('INSERT INTO purchases (id,user_id,coins,amount_pkr,created_at) VALUES (?,?,?,?,?)')
    .run(id, user.id, coins, amount_pkr, Date.now());
  db.prepare('UPDATE users SET coins = coins + ? WHERE id = ?').run(coins, user.id);
  const updated = getUserById(user.id);
  res.json({ success:true, user: updated });
});

// buy VIP (mock): spend coins to get vip level
app.post('/api/buy-vip', (req,res)=>{
  const token = req.headers['x-token'];
  const { level, cost } = req.body || {};
  if (!token) return res.status(401).json({ error:'missing token' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(token);
  if (!user) return res.status(401).json({ error:'invalid token' });
  const L = parseInt(level) || 1;
  const C = parseInt(cost) || 1000;
  if (user.email === CEO_EMAIL) {
    // CEO gets VIP free
    db.prepare('UPDATE users SET vip = ? WHERE id = ?').run(L, user.id);
    return res.json({ success:true, user: getUserById(user.id) });
  }
  if (user.coins < C) return res.status(400).json({ error:'not enough coins' });
  db.prepare('UPDATE users SET coins = coins - ?, vip = ? WHERE id = ?').run(C, L, user.id);
  res.json({ success:true, user: getUserById(user.id) });
});

// simple endpoints for client to get gifts available
app.get('/api/gifts', (req,res)=>{
  res.json([
    { id:'rose', name:'Rose', cost:10, emoji:'🌹' },
    { id:'rocket', name:'Rocket', cost:120, emoji:'🚀' },
    { id:'diamond', name:'Diamond', cost:500, emoji:'💎' }
  ]);
});

// serve admin/health endpoints
app.get('/api/health', (req,res)=> res.json({ ok:true }));

// WebSocket signaling with auth (token query param)
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const peers = new Map(); // ws -> { id, userId }

wss.on('connection', (ws, req) => {
  // token passed as ?token=USERID in ws URL for this demo (local/offline)
  const url = new URL(req.url, 'http://localhost');
  const token = url.searchParams.get('token');
  const user = db.prepare('SELECT id,email,name,coins,vip FROM users WHERE id = ?').get(token);
  if (!user) {
    ws.send(JSON.stringify({ type:'error', error:'unauthorized' }));
    ws.close();
    return;
  }
  const id = uuidv4();
  peers.set(ws, { id, userId: user.id, name: user.name, vip: user.vip, email: user.email });
  // welcome
  ws.send(JSON.stringify({ type:'welcome', id, user:{ id: user.id, name: user.name, vip: user.vip } }));
  // broadcast join to others
  broadcast({ type:'app', sub:'enter', payload:{ id:user.id, name:user.name, vip:user.vip } }, ws);

  ws.on('message', (m) => {
    let data = null;
    try { data = JSON.parse(m); } catch(e){ return; }
    // handle signaling messages or app messages
    if (data.type === 'signal' && data.target) {
      // forward to target's ws
      for (const [s,info] of peers.entries()) {
        if (info.userId === data.target && s.readyState === WebSocket.OPEN) {
          s.send(JSON.stringify({ type:'signal', from: info.userId, signal: data.signal }));
          break;
        }
      }
    } else if (data.type === 'signal' && data.toUserId) {
      // alternative targeting
      for (const [s,info] of peers.entries()) {
        if (info.userId === data.toUserId && s.readyState === WebSocket.OPEN) {
          s.send(JSON.stringify({ type:'signal', from: info.userId, signal: data.signal }));
          break;
        }
      }
    } else if (data.type === 'app') {
      // relay app messages (gifts, profile updates) to all
      if (data.sub === 'gift') {
        // optionally store or validate coins here (omitted for brevity)
        broadcast({ type:'app', sub:'gift', payload:data.payload });
      } else {
        broadcast({ type:'app', sub:data.sub, payload: data.payload });
      }
    } else {
      // broadcast other events
      broadcast(data, ws);
    }
  });

  ws.on('close', ()=>{
    peers.delete(ws);
    broadcast({ type:'app', sub:'leave', payload:{ id:user.id, name:user.name } });
  });
});

function broadcast(obj, except=null){
  for (const s of peers.keys()) {
    if (s === except) continue;
    if (s.readyState === WebSocket.OPEN) s.send(JSON.stringify(obj));
  }
}

server.listen(PORT, ()=> console.log('Kai Chat server running on port', PORT));
