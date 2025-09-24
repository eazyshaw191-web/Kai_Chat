
// Kai Chat client (local/offline)
const API = '';
let token = null;
let me = null;
const wsClients = {};
const peers = {}; // userId -> { pc, audioEl, canvas, analyserNode }

const dom = {
  email: document.getElementById('email'),
  password: document.getElementById('password'),
  name: document.getElementById('name'),
  register: document.getElementById('register'),
  login: document.getElementById('login'),
  logout: document.getElementById('logout'),
  profileName: document.getElementById('profileName'),
  coins: document.getElementById('coins'),
  vip: document.getElementById('vip'),
  buyCoins: document.getElementById('buyCoins'),
  buyVip: document.getElementById('buyVip'),
  createRoom: document.getElementById('createRoom'),
  roomName: document.getElementById('roomName'),
  roomsList: document.getElementById('roomsList'),
  gifts: document.getElementById('gifts'),
  roomArea: document.getElementById('roomArea'),
  toggleMic: document.getElementById('toggleMic'),
  sendLevel: document.getElementById('sendLevel'),
  cards: document.getElementById('cards'),
  entryLog: document.getElementById('entryLog'),
};

// simple helpers
function api(path, opts={}){
  opts.headers = opts.headers || {};
  if (token) opts.headers['x-token'] = token;
  return fetch('/api'+path, opts).then(r=>r.json());
}

// auth
dom.register.addEventListener('click', async ()=>{
  const email = dom.email.value.trim(); const password = dom.password.value; const name = dom.name.value.trim();
  if (!email || !password) return alert('email & password');
  const res = await api('/register',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email,password,name}) });
  if (res.error) return alert(res.error);
  token = res.token; me = res.user; updateProfile(); connectWS();
  alert('Registered & logged in');
});
dom.login.addEventListener('click', async ()=>{
  const email = dom.email.value.trim(); const password = dom.password.value;
  const res = await api('/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email,password}) });
  if (res.error) return alert(res.error);
  token = res.token; me = res.user; updateProfile(); connectWS();
  alert('Logged in');
});
dom.logout.addEventListener('click', ()=>{
  token=null; me=null; updateProfile(); location.reload();
});

async function updateProfile(){
  if (!token) {
    dom.profileName.textContent = 'Not logged in';
    dom.coins.textContent = '0'; dom.vip.textContent='0';
    document.getElementById('logout').style.display='none';
    return;
  }
  const res = await api('/me');
  if (res.error) return alert(res.error);
  me = res.user;
  dom.profileName.textContent = me.name || me.email;
  dom.coins.textContent = me.coins === Number.MAX_SAFE_INTEGER ? '∞' : me.coins;
  dom.vip.textContent = me.vip;
  document.getElementById('logout').style.display='inline-block';
}

// purchases (mock)
dom.buyCoins.addEventListener('click', async ()=>{
  if (!token) return alert('login');
  const amount = prompt('Enter amount in PKR (1 PKR = 1 coin)', '100');
  if (!amount) return;
  const res = await api('/purchase',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ amount_pkr: parseInt(amount) }) });
  if (res.error) return alert(res.error);
  me = res.user; updateProfile(); alert('Purchase credited');
});
dom.buyVip.addEventListener('click', async ()=>{
  if (!token) return alert('login');
  const lvl = parseInt(dom.sendLevel.value) || 1;
  const cost = 1000 * lvl;
  const ok = confirm('Spend ' + cost + ' coins to buy VIP level ' + lvl + '?');
  if (!ok) return;
  const res = await api('/buy-vip',{ method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ level: lvl, cost }) });
  if (res.error) return alert(res.error);
  me = res.user; updateProfile(); alert('VIP purchased');
});

// gifts
async function loadGifts(){
  const list = await api('/gifts');
  dom.gifts.innerHTML='';
  list.forEach(g=>{
    const b = document.createElement('button');
    b.textContent = `${g.emoji} ${g.name} (${g.cost})`;
    b.addEventListener('click', ()=> sendGift(g));
    dom.gifts.appendChild(b);
  });
}
loadGifts();

// Room management (simple in-memory experience: rooms are created client-side)
const rooms = {}; // name -> { users: [userId], owner }
dom.createRoom.addEventListener('click', ()=>{
  const name = dom.roomName.value.trim();
  if (!name) return alert('enter room name');
  createAndJoinRoom(name);
});

function createAndJoinRoom(name){
  if (!token) return alert('login first');
  // mark local room and show UI
  rooms[name] = rooms[name] || { users: [], owner: me.id };
  // join: connect to server websocket for signaling and announce presence
  joinRoom(name);
}

let localStream = null;
let ws = null;
function connectWS(){
  if (!token) return;
  // connect websocket with token query (for server-side auth)
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/?token=' + encodeURIComponent(token));
  ws.addEventListener('open', ()=> console.log('ws open'));
  ws.addEventListener('message', (ev)=> handleWS(JSON.parse(ev.data)) );
}

async function joinRoom(roomName){
  if (!ws) connectWS();
  if (!localStream){
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio:true });
      dom.toggleMic.disabled = false;
      dom.toggleMic.addEventListener('click', ()=> {
        localStream.getAudioTracks().forEach(t=> t.enabled = !t.enabled );
        dom.toggleMic.textContent = localStream.getAudioTracks()[0].enabled ? 'Mic On' : 'Mic Off';
      });
    } catch(e){ alert('mic needed'); return; }
  }
  // announce to others via app enter
  ws.send(JSON.stringify({ type:'app', sub:'enter', payload:{ room:roomName, user: me } }));
  showRoomUI(roomName);
}

function showRoomUI(name){
  dom.roomArea.innerHTML='';
  const h = document.createElement('h2'); h.textContent = 'Room: ' + name; dom.roomArea.appendChild(h);
  const myCard = createPeerCard(me.id, me.name + ' (You)', me.vip);
  dom.roomArea.appendChild(myCard.container);
  logEntry(me.name + ' joined ' + name);
  // request peers via ping cycle (server will relay)
  setTimeout(()=> ws.send(JSON.stringify({ type:'app', sub:'ping', payload:{ room:name, from: me.id } })), 300);
}

// WebSocket message handling (signaling & app messages)
function handleWS(msg){
  if (msg.type === 'welcome') {
    console.log('welcome', msg);
    return;
  }
  if (msg.type === 'signal') {
    const fromUserId = msg.from;
    handleSignal(fromUserId, msg.signal);
    return;
  }
  if (msg.type === 'app' && msg.sub === 'enter') {
    // someone entered — render and create offer
    const u = msg.payload;
    if (u && u.id !== me.id) {
      // render card
      const card = createPeerCard(u.id, u.name, u.vip);
      dom.roomArea.appendChild(card.container);
      // try to create offer
      createOffer(u.id);
      logEntry(u.name + ' entered');
    }
  }
  if (msg.type === 'app' && msg.sub === 'gift') {
    // show gift badge
    const data = msg.payload;
    const b = document.createElement('div'); b.className='entryEffect'; b.textContent = `${data.fromName} → ${data.gift.emoji} ${data.gift.name}`;
    dom.entryLog.appendChild(b); setTimeout(()=>b.remove(),2200);
  }
  if (msg.type === 'app' && msg.sub === 'ping') {
    if (msg.from && msg.from !== me.id) {
      // createOffer to pinging user
      createOffer(msg.from);
    }
  }
}

// WebRTC signaling helpers
async function createOffer(targetUserId){
  if (peers[targetUserId]) return;
  const pc = new RTCPeerConnection();
  const card = createPeerCard(targetUserId, 'Peer '+targetUserId.slice(0,6), '');
  dom.roomArea.appendChild(card.container);
  peers[targetUserId] = { pc, card };
  if (localStream) for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
  pc.ontrack = (e)=>{ card.audio.srcObject = e.streams[0]; connectAnalyser(e.streams[0], card.canvas); };
  pc.onicecandidate = (e)=> { if (e.candidate) ws.send(JSON.stringify({ type:'signal', target:targetUserId, signal:{ candidate: e.candidate } })); };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  ws.send(JSON.stringify({ type:'signal', target:targetUserId, signal: offer }));
}

async function createAnswer(fromUserId, offer){
  if (peers[fromUserId]) return;
  const pc = new RTCPeerConnection();
  const card = createPeerCard(fromUserId, 'Peer '+fromUserId.slice(0,6), '');
  dom.roomArea.appendChild(card.container);
  peers[fromUserId] = { pc, card };
  if (localStream) for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
  pc.ontrack = (e)=> { card.audio.srcObject = e.streams[0]; connectAnalyser(e.streams[0], card.canvas); };
  pc.onicecandidate = (e)=> { if (e.candidate) ws.send(JSON.stringify({ type:'signal', target: fromUserId, signal:{ candidate: e.candidate } })); };
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  ws.send(JSON.stringify({ type:'signal', target: fromUserId, signal: answer }));
}

async function handleSignal(from, signal){
  if (signal.type === 'offer') return createAnswer(from, signal);
  if (signal.type === 'answer') {
    const p = peers[from]; if (p) p.pc.setRemoteDescription(new RTCSessionDescription(signal));
  }
  if (signal.candidate) {
    const p = peers[from]; if (p) p.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(()=>{});
  }
}

// UI helpers: create peer card
function createPeerCard(id, displayName, vip){
  const tpl = document.getElementById('peerTpl');
  const node = tpl.content.cloneNode(true);
  const container = node.querySelector('.peer');
  container.dataset.peer = id;
  container.querySelector('.name').textContent = displayName;
  container.querySelector('.vip').textContent = vip ? 'VIP '+vip : '';
  const canvas = container.querySelector('.wave');
  const audio = container.querySelector('audio');
  container.querySelector('.sendGift').addEventListener('click', ()=> {
    // send gift to this peer (pick first gift)
    api('/gifts').then(list=>{
      const g = list[0];
      if (!g) return;
      // reduce coins locally (server-side not enforced in this demo)
      if (me.coins !== Number.MAX_SAFE_INTEGER) me.coins -= g.cost;
      updateProfileDisplay();
      ws.send(JSON.stringify({ type:'app', sub:'gift', payload:{ fromName: me.name || me.email, targetId: id, gift: g } }));
    });
  });
  return { container, canvas, audio };
}

function logEntry(text){
  const el = document.createElement('div'); el.className='entryEffect'; el.textContent = text; dom.entryLog.appendChild(el); setTimeout(()=>el.remove(),2400);
}

function updateProfileDisplay(){
  dom.coins.textContent = me.coins === Number.MAX_SAFE_INTEGER ? '∞' : me.coins;
}

// analyser
function connectAnalyser(stream, canvas){
  try{
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    visualize(analyser, canvas);
  }catch(e){}
}
function visualize(analyser, canvas){
  const ctx = canvas.getContext('2d');
  const bufferLen = analyser.frequencyBinCount;
  const data = new Uint8Array(bufferLen);
  function draw(){
    requestAnimationFrame(draw);
    analyser.getByteTimeDomainData(data);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.beginPath();
    ctx.lineWidth = 2;
    let x=0; const slice = canvas.width/bufferLen;
    for (let i=0;i<bufferLen;i++){ const v = data[i]/128.0; const y = v*canvas.height/2; if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); x+=slice; }
    ctx.strokeStyle = '#f59e0b'; ctx.stroke();
  }
  draw();
}

// send gift helper (pick random peer)
function sendGift(gift){
  // in this demo we just broadcast a gift app message
  ws.send(JSON.stringify({ type:'app', sub:'gift', payload:{ fromName: me.name || me.email, gift } }));
}

// initialize
updateProfile();
loadGifts();
