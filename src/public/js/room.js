/**
 * MeetLink — Meeting room client logic.
 * WebRTC full-mesh + enhanced features: TURN, recording, reactions,
 * virtual background, waiting room, password, E2EE, host controls.
 */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const ROOM_CODE = (params.get('code') || '').toUpperCase();
  const MY_NAME = (params.get('name') || '').trim() || 'Guest';
  const URL_PASSWORD = params.get('pw') || '';
  const URL_E2EE = params.get('e2ee') === '1';
  if (!ROOM_CODE) { location.href = '/'; return; }

  const $ = (id) => document.getElementById(id);
  const videoGrid = $('videoGrid'), connectingOverlay = $('connectingOverlay');
  const waitingOverlay = $('waitingOverlay'), passwordOverlay = $('passwordOverlay');
  const passwordInput = $('passwordPromptInput'), passwordSubmit = $('passwordSubmitBtn');
  const passwordError = $('passwordError'), errorOverlay = $('errorOverlay');
  const errorTitle = $('errorTitle'), errorText = $('errorText');
  const roomCodeLabel = $('roomCodeLabel'), copyLinkBtn = $('copyLinkBtn');
  const e2eeBadge = $('e2eeBadge'), recIndicator = $('recIndicator');
  const muteBtn = $('muteBtn'), videoBtn = $('videoBtn'), screenBtn = $('screenBtn');
  const reactionBtn = $('reactionBtn'), bgBtn = $('bgBtn'), recordBtn = $('recordBtn');
  const leaveBtn = $('leaveBtn'), reactionPopup = $('reactionPopup'), bgPopup = $('bgPopup');
  const bgImageInput = $('bgImageInput'), reactionsLayer = $('reactionsLayer');
  const chatBtn = $('chatBtn'), participantsBtn = $('participantsBtn');
  const sidebar = $('sidebar'), sidebarClose = $('sidebarClose');
  const tabChat = $('tabChat'), tabParticipants = $('tabParticipants');
  const chatPanel = $('chatPanel'), peoplePanel = $('peoplePanel');
  const chatMessages = $('chatMessages'), chatForm = $('chatForm'), chatInput = $('chatInput');
  const peopleList = $('peopleList'), participantCount = $('participantCount');
  const sidebarCount = $('sidebarCount'), meetingTimer = $('meetingTimer'), toast = $('toast');
  const waitingSection = $('waitingSection'), waitingList = $('waitingList');
  const waitingCount = $('waitingCount'), hostControls = $('hostControls');
  const toggleWrBtn = $('toggleWaitingRoomBtn'), toggleE2eeBtn = $('toggleE2eeBtn');
  const wrState = $('wrState'), e2eeState = $('e2eeState');

  // ── State ───────────────────────────────────
  const socket = io();
  let localStream = null, screenStream = null, isScreenSharing = false;
  let audioEnabled = true, videoEnabled = true, isHost = false;
  let e2eeEnabled = URL_E2EE, waitingRoomEnabled = false;
  let rtcConfig = { iceServers: [
    { urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' },
  ]};
  let bgMode = 'none', bgImageBitmap = null, bgCanvas = null, bgCtx = null;
  let bgProcessTrack = null, originalVideoTrack = null, bgRAF = null, bgVideoEl = null;
  let isRecording = false, mediaRecorder = null, recordedChunks = [];
  let e2eeKey = null;
  const peers = new Map();
  const AVA_COLORS = [['#4f8cff','#7c5cff'],['#22d3a3','#3ec3d3'],['#ff8a5c','#ff5c8a'],['#f5b14c','#ff8a5c'],['#5cffd0','#4f8cff'],['#c45cff','#7c5cff']];

  function avatarColor(name) { let h=0; for(let i=0;i<name.length;i++) h=(h*31+name.charCodeAt(i))|0; return AVA_COLORS[Math.abs(h)%AVA_COLORS.length]; }
  function initials(name) { return (name||'?').trim().charAt(0).toUpperCase(); }
  function escapeHtml(s) { const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }

  // ═══ E2EE ═══════════════════════════════════
  async function deriveE2EEKey() {
    const enc = new TextEncoder();
    const km = await crypto.subtle.importKey('raw', enc.encode(ROOM_CODE), 'PBKDF2', false, ['deriveKey']);
    e2eeKey = await crypto.subtle.deriveKey(
      { name:'PBKDF2', salt: enc.encode('meetlink-e2ee-salt'), iterations:10000, hash:'SHA-256' },
      km, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
  }
  async function encryptMsg(text) {
    if (!e2eeKey) return text;
    const enc = new TextEncoder(), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({name:'AES-GCM',iv}, e2eeKey, enc.encode(text));
    const c = new Uint8Array(iv.length+ct.byteLength); c.set(iv,0); c.set(new Uint8Array(ct),iv.length);
    return 'ENC:'+btoa(String.fromCharCode(...c));
  }
  async function decryptMsg(text) {
    if (!e2eeKey || !text.startsWith('ENC:')) return text;
    try {
      const c = Uint8Array.from(atob(text.slice(4)), ch=>ch.charCodeAt(0));
      return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:c.slice(0,12)}, e2eeKey, c.slice(12)));
    } catch { return '[decrypt error]'; }
  }

  // ═══ TURN config ════════════════════════════
  async function fetchTurnConfig() {
    try { const r=await fetch('/turn-config'); const d=await r.json();
      if (d.iceServers?.length>0) rtcConfig.iceServers.push(...d.iceServers);
    } catch(e){ console.warn('[turn] fetch failed:',e); }
  }

  // ═══ Media ══════════════════════════════════
  async function getLocalMedia() {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video:{width:{ideal:1280},height:{ideal:720}}, audio:{echoCancellation:true,noiseSuppression:true}});
      originalVideoTrack = localStream.getVideoTracks()[0]||null;
    } catch(err) {
      console.warn('getUserMedia failed:',err);
      try { localStream = await navigator.mediaDevices.getUserMedia({audio:true}); videoEnabled=false; videoBtn.classList.add('is-off'); }
      catch(e2) { localStream=new MediaStream(); audioEnabled=false; videoEnabled=false; muteBtn.classList.add('is-off'); videoBtn.classList.add('is-off'); }
    }
    addLocalTile();
  }
  function addLocalTile() {
    const tile = createTile(socket.id, MY_NAME, true);
    videoGrid.appendChild(tile.el);
    if (localStream && videoEnabled) { tile.video.srcObject=localStream; tile.video.muted=true; tile.video.classList.add('mirror'); }
    else tile.showAvatar();
    updateMediaBadges(tile, audioEnabled, videoEnabled);
  }

  // ═══ Tiles ══════════════════════════════════
  function createTile(peerId, name, isLocal=false) {
    const el = document.createElement('div'); el.className='tile'; el.dataset.peerId=peerId;
    const video = document.createElement('video'); video.autoplay=true; video.playsInline=true; el.appendChild(video);
    const avatar = document.createElement('div'); avatar.className='tile__avatar';
    const [c1,c2]=avatarColor(name); avatar.innerHTML=`<span style="background:linear-gradient(135deg,${c1},${c2})">${initials(name)}</span>`;
    avatar.hidden=true; el.appendChild(avatar);
    const nameLabel=document.createElement('div'); nameLabel.className='tile__name'; nameLabel.textContent=name;
    if (isLocal) { const tag=document.createElement('span'); tag.className='you-tag'; tag.textContent=' You'; nameLabel.appendChild(tag); }
    el.appendChild(nameLabel);
    const badges=document.createElement('div'); badges.className='tile__badges'; el.appendChild(badges);
    return { el,video,avatar,nameLabel,badges, showAvatar(){avatar.hidden=false;video.style.opacity='0';}, hideAvatar(){avatar.hidden=true;video.style.opacity='1';} };
  }
  function getTile(id){return videoGrid.querySelector(`.tile[data-peer-id="${id}"]`);}
  function removeTile(id){const t=getTile(id);if(t)t.remove();}
  function updateMediaBadges(tile,audio,video){
    if(!tile?.badges)return; let h='';
    if(!audio)h+='<div class="tile__badge tile__badge--off"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="23" y1="1" x2="1" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/></svg></div>';
    if(!video)h+='<div class="tile__badge"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/><line x1="1" y1="1" x2="23" y2="23"/></svg></div>';
    tile.badges.innerHTML=h;
  }

  // ═══ Virtual Background ═════════════════════
  function initVB(){ if(!originalVideoTrack)return; bgCanvas=document.createElement('canvas'); bgCtx=bgCanvas.getContext('2d',{willReadFrequently:true}); const s=originalVideoTrack.getSettings(); bgCanvas.width=s.width||640; bgCanvas.height=s.height||480; }
  function startVB(mode,bitmap=null){
    if(!originalVideoTrack){showToast('Camera required for virtual background.');return;}
    if(!bgCanvas)initVB(); bgMode=mode; bgImageBitmap=bitmap;
    if(bgRAF)cancelAnimationFrame(bgRAF); if(bgProcessTrack)bgProcessTrack.stop();
    if(!bgVideoEl){bgVideoEl=document.createElement('video');bgVideoEl.autoplay=true;bgVideoEl.muted=true;bgVideoEl.playsInline=true;bgVideoEl.srcObject=new MediaStream([originalVideoTrack]);}
    const cs=bgCanvas.captureStream(30); bgProcessTrack=cs.getVideoTracks()[0];
    peers.forEach(p=>{const s=p.pc?.getSenders().find(x=>x.track?.kind==='video');if(s)s.replaceTrack(bgProcessTrack);});
    const lt=getTile(socket.id); if(lt){const v=lt.querySelector('video');v.srcObject=cs;v.muted=true;v.classList.remove('mirror');}
    processBgFrame(); showToast(mode==='blur'?'Background blurred':'Background image applied');
  }
  function stopVB(){
    if(bgRAF)cancelAnimationFrame(bgRAF); bgRAF=null; bgMode='none'; bgImageBitmap=null;
    if(bgProcessTrack)bgProcessTrack.stop(); bgProcessTrack=null;
    if(originalVideoTrack){
      peers.forEach(p=>{const s=p.pc?.getSenders().find(x=>x.track?.kind==='video');if(s)s.replaceTrack(originalVideoTrack);});
      const lt=getTile(socket.id); if(lt){const v=lt.querySelector('video');v.srcObject=new MediaStream([originalVideoTrack,...localStream.getAudioTracks()]);v.muted=true;v.classList.add('mirror');}
    }
    showToast('Virtual background off');
  }
  function processBgFrame(){
    if(!bgCtx||bgMode==='none')return;
    if(bgVideoEl?.readyState>=2){
      bgCtx.drawImage(bgVideoEl,0,0,bgCanvas.width,bgCanvas.height);
      if(bgMode==='blur'){const t=document.createElement('canvas');t.width=bgCanvas.width/10;t.height=bgCanvas.height/10;t.getContext('2d').drawImage(bgCanvas,0,0,t.width,t.height);bgCtx.filter='blur(2px)';bgCtx.drawImage(t,0,0,bgCanvas.width,bgCanvas.height);bgCtx.filter='none';}
      else if(bgMode==='image'&&bgImageBitmap){bgCtx.drawImage(bgImageBitmap,0,0,bgCanvas.width,bgCanvas.height);}
    }
    if(bgMode!=='none')bgRAF=requestAnimationFrame(processBgFrame);
  }
  bgBtn.addEventListener('click',()=>{bgPopup.hidden=!bgPopup.hidden;reactionPopup.hidden=true;});
  bgPopup.addEventListener('click',e=>{const b=e.target.closest('.bg-option');if(!b)return;const m=b.dataset.bg;bgPopup.hidden=true;if(m==='none')stopVB();else if(m==='blur')startVB('blur');else if(m==='image')bgImageInput.click();});
  bgImageInput.addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;try{startVB('image',await createImageBitmap(f));}catch{showToast('Could not load image.');}e.target.value='';});

  // ═══ Emoji Reactions ════════════════════════
  reactionBtn.addEventListener('click',()=>{reactionPopup.hidden=!reactionPopup.hidden;bgPopup.hidden=true;});
  reactionPopup.addEventListener('click',e=>{const b=e.target.closest('.emoji-btn');if(!b)return;const emoji=b.dataset.emoji;reactionPopup.hidden=true;socket.emit('reaction',{emoji});showReaction(socket.id,MY_NAME,emoji);});
  socket.on('reaction',({peerId,name,emoji})=>showReaction(peerId,name,emoji));
  function showReaction(peerId,name,emoji){
    const el=document.createElement('div');el.className='reaction-float';el.style.left=(10+Math.random()*80)+'%';
    el.innerHTML=`${emoji}<span class="reaction-float__name">${escapeHtml(name)}</span>`;reactionsLayer.appendChild(el);setTimeout(()=>el.remove(),3000);
  }

  // ═══ Recording ══════════════════════════════
  recordBtn.addEventListener('click',()=>{if(!isRecording)startRec();else stopRec();});
  function startRec(){
    const rc=document.createElement('canvas');rc.width=1280;rc.height=720;const rctx=rc.getContext('2d');
    const rs=rc.captureStream(30);if(localStream)localStream.getAudioTracks().forEach(t=>rs.addTrack(t));
    const vids=()=>videoGrid.querySelectorAll('video');
    function draw(){rctx.fillStyle='#0b0e14';rctx.fillRect(0,0,1280,720);const vs=vids();const n=vs.length;if(!n)return;const cols=Math.ceil(Math.sqrt(n)),rows=Math.ceil(n/cols);const tw=1280/cols,th=720/rows;
      vs.forEach((v,i)=>{const col=i%cols,row=Math.floor(i/cols),x=col*tw,y=row*th;try{const vw=v.videoWidth||tw,vh=v.videoHeight||th,sc=Math.max(tw/vw,th/vh);rctx.drawImage(v,x+(tw-vw*sc)/2,y+(th-vh*sc)/2,vw*sc,vh*sc);}catch{rctx.fillStyle='#1a1f2e';rctx.fillRect(x,y,tw,th);}const tile=v.closest('.tile');const nm=tile?.querySelector('.tile__name')?.textContent||'';rctx.fillStyle='#fff';rctx.font='14px Inter,sans-serif';rctx.fillText(nm,x+10,y+20);});
      if(isRecording)requestAnimationFrame(draw);}
    recordedChunks=[];
    try{mediaRecorder=new MediaRecorder(rs,{mimeType:'video/webm'});}catch{try{mediaRecorder=new MediaRecorder(rs);}catch{showToast('Recording not supported.');return;}}
    mediaRecorder.ondataavailable=e=>{if(e.data.size>0)recordedChunks.push(e.data);};
    mediaRecorder.onstop=()=>{const blob=new Blob(recordedChunks,{type:'video/webm'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`meetlink-${ROOM_CODE}-${Date.now()}.webm`;a.click();URL.revokeObjectURL(url);showToast('Recording saved');};
    mediaRecorder.start(1000);isRecording=true;recordBtn.classList.add('recording');recIndicator.hidden=false;socket.emit('recording-state',{recording:true});showToast('Recording started');draw();
  }
  function stopRec(){if(mediaRecorder?.state!=='inactive')mediaRecorder?.stop();isRecording=false;recordBtn.classList.remove('recording');recIndicator.hidden=true;socket.emit('recording-state',{recording:false});}
  socket.on('peer-recording',({peerId,name,recording})=>{
    if(recording){showToast(`${name} started recording`);let n=document.getElementById('recNotify-'+peerId);if(!n){n=document.createElement('div');n.id='recNotify-'+peerId;n.className='rec-notify';n.innerHTML=`<span class="rec-dot"></span> ${escapeHtml(name)} is recording`;document.body.appendChild(n);}}
    else{document.getElementById('recNotify-'+peerId)?.remove();}
  });
  // ═══ WebRTC mesh ════════════════════════════
  function createPC(peerId) {
    const pc = new RTCPeerConnection(rtcConfig);
    const stream = bgProcessTrack ? new MediaStream([bgProcessTrack, ...localStream.getAudioTracks()]) : localStream;
    if (stream) stream.getTracks().forEach(t => pc.addTrack(t, stream));
    pc.ontrack = (ev) => {
      let tile = getTile(peerId);
      if (!tile) { const p = peers.get(peerId); const t2 = createTile(peerId, p?.name||'Guest'); videoGrid.appendChild(t2.el); tile = t2.el; }
      const v = tile.querySelector('video'); v.srcObject = ev.streams[0];
      const tr = ev.track;
      if (tr.kind==='video' && /screen|monitor|window|desktop/i.test(tr.label)) tile.classList.add('tile--screen');
      else { tile.querySelector('.tile__avatar').hidden = true; v.style.opacity = '1'; }
    };
    pc.onicecandidate = e => { if (e.candidate) socket.emit('signal-ice', {to:peerId, candidate:e.candidate}); };
    pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState==='failed') pc.restartIce(); };
    return pc;
  }
  async function initiateConn(peerId, name) {
    const pc = createPC(peerId); peers.set(peerId, {pc, name, video:true, audio:true, screen:false});
    if (!getTile(peerId)) videoGrid.appendChild(createTile(peerId, name).el);
    try { const offer = await pc.createOffer(); await pc.setLocalDescription(offer); socket.emit('signal-offer', {to:peerId, sdp:offer}); }
    catch(err) { console.error('Offer failed:', err); }
    updateParticipantCount();
  }
  socket.on('signal-offer', async ({from, fromName, sdp}) => {
    // The peer record may already exist (created by peer-joined with pc:null),
    // or this offer may arrive first — in both cases make sure the PC exists.
    let peer = peers.get(from);
    if (!peer) { peer = {name:fromName||'Guest', video:true, audio:true, screen:false}; peers.set(from, peer); }
    if (!peer.pc) peer.pc = createPC(from);
    if (!getTile(from)) videoGrid.appendChild(createTile(from, peer.name).el); updateParticipantCount();
    try { await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const ans = await peer.pc.createAnswer(); await peer.pc.setLocalDescription(ans);
      socket.emit('signal-answer', {to:from, sdp:ans}); }
    catch(err) { console.error('Offer handling failed:', err); }
  });
  socket.on('signal-answer', async ({from, sdp}) => { const p=peers.get(from); if(!p)return; try{await p.pc.setRemoteDescription(new RTCSessionDescription(sdp));}catch(e){console.error(e);} });
  socket.on('signal-ice', async ({from, candidate}) => {
    // Defensive: create the peer/PC if candidates somehow arrive first.
    let p = peers.get(from);
    if (!p) { p = {name:'Guest', video:true, audio:true, screen:false}; peers.set(from, p); }
    if (!p.pc) p.pc = createPC(from);
    try { await p.pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch(e){console.error(e);}
  });

  // Re-negotiate all stable connections (used for screen share track swaps).
  async function renegotiateAll() {
    for (const [peerId, peer] of peers) {
      if (!peer?.pc || peer.pc.signalingState !== 'stable' || peer.pc.connectionState === 'failed') continue;
      try {
        const offer = await peer.pc.createOffer();
        await peer.pc.setLocalDescription(offer);
        socket.emit('signal-offer', {to: peerId, fromName: MY_NAME, sdp: offer});
      } catch(e) { console.error('Renegotiate failed:', e); }
    }
  }

  // ═══ Room events ════════════════════════════
  socket.on('peer-joined', ({peerId, name}) => {
    if (!peers.has(peerId)) peers.set(peerId, {pc:null, name, video:true, audio:true, screen:false});
    addSystemChat(`${name} joined the meeting`); showToast(`${name} joined`); updateParticipantCount();
  });
  socket.on('peer-left', ({peerId}) => {
    const p = peers.get(peerId);
    if (p) { p.pc?.close(); peers.delete(peerId); addSystemChat(`${p.name} left the meeting`); }
    removeTile(peerId); document.getElementById('recNotify-'+peerId)?.remove(); updateParticipantCount();
  });
  socket.on('peer-media-state', ({peerId, audio, video}) => {
    const p = peers.get(peerId); if (p) { p.audio=audio; p.video=video; }
    const tile = getTile(peerId);
    if (tile) { updateMediaBadges({badges:tile.querySelector('.tile__badges')}, audio, video);
      const av = tile.querySelector('.tile__avatar'); if (av) av.hidden = video; }
    updatePeopleList();
  });
  socket.on('peer-screen-share', ({peerId, sharing}) => {
    const p = peers.get(peerId); if (p) p.screen = sharing;
    const t = getTile(peerId); if (t) t.classList.toggle('tile--screen', sharing);
  });

  // ═══ Waiting room + host ════════════════════
  socket.on('waiting-peer', ({peerId, name}) => addWaitingItem(peerId, name));
  socket.on('waiting-peer-left', ({peerId}) => { waitingList.querySelector(`[data-waiting-id="${peerId}"]`)?.remove(); updateWaitingCount(); });
  socket.on('admitted', (res) => {
    waitingOverlay.hidden = true;
    if (res?.peers) res.peers.forEach(p => initiateConn(p.id, p.name));
    if (res?.settings) { e2eeEnabled = res.settings.e2ee; waitingRoomEnabled = res.settings.waitingRoom; updateE2eeBadge(); }
    connectingOverlay.hidden = true; updateParticipantCount(); showToast('You were admitted');
  });
  socket.on('denied', ({reason}) => { waitingOverlay.hidden = true; showError('Not admitted', reason); });
  socket.on('kicked', ({reason}) => {
    localStream?.getTracks().forEach(t => t.stop()); screenStream?.getTracks().forEach(t => t.stop());
    peers.forEach(p => p.pc?.close()); socket.disconnect(); showError('Removed from meeting', reason);
  });
  socket.on('host-changed', ({hostId, name}) => {
    if (hostId === socket.id) { isHost = true; hostControls.hidden = false; showToast('You are now the host'); }
    addSystemChat(`${name} is now the host`); updatePeopleList();
  });
  socket.on('you-are-host', () => { isHost = true; hostControls.hidden = false; updatePeopleList(); });
  socket.on('waiting-room-toggled', ({enabled}) => { waitingRoomEnabled = enabled; wrState.textContent = enabled?'On':'Off'; showToast(`Waiting room ${enabled?'enabled':'disabled'}`); });
  socket.on('e2ee-toggled', ({enabled}) => { e2eeEnabled = enabled; e2eeState.textContent = enabled?'On':'Off'; updateE2eeBadge(); if (enabled&&!e2eeKey) deriveE2EEKey().catch(()=>{}); showToast(`E2EE ${enabled?'enabled':'disabled'}`); });
  socket.on('waiting-list', ({list}) => { list.forEach(p => addWaitingItem(p.id, p.name)); });

  function addWaitingItem(peerId, name) {
    waitingSection.hidden = false;
    const item = document.createElement('div'); item.className = 'waiting-item'; item.dataset.waitingId = peerId;
    item.innerHTML = `<span class="waiting-item__name">${escapeHtml(name)}</span><div class="waiting-item__btns"><button class="waiting-item__btn waiting-item__btn--admit">Admit</button><button class="waiting-item__btn waiting-item__btn--deny">Deny</button></div>`;
    item.querySelector('.waiting-item__btn--admit').addEventListener('click', () => socket.emit('admit-peer', {peerId}));
    item.querySelector('.waiting-item__btn--deny').addEventListener('click', () => { socket.emit('deny-peer', {peerId}); item.remove(); updateWaitingCount(); });
    waitingList.appendChild(item); updateWaitingCount();
  }
  function updateWaitingCount() { const n = waitingList.children.length; waitingCount.textContent = n; if (n === 0 && !isHost) waitingSection.hidden = true; }
  toggleWrBtn.addEventListener('click', () => socket.emit('toggle-waiting-room'));
  toggleE2eeBtn.addEventListener('click', () => socket.emit('toggle-e2ee'));

  // ═══ Chat ═══════════════════════════════════
  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault(); const text = (chatInput.value||'').trim(); if (!text) return; chatInput.value = '';
    const payload = e2eeEnabled ? await encryptMsg(text) : text;
    socket.emit('chat-message', {text: payload}); addChatMessage(socket.id, MY_NAME, text, true);
  });
  socket.on('chat-message', async ({senderId, senderName, text}) => {
    const dec = e2eeEnabled ? await decryptMsg(text) : text; addChatMessage(senderId, senderName, dec, false);
  });
  function addChatMessage(sid, name, text, isSelf) {
    const m = document.createElement('div'); m.className = 'chat__msg'+(isSelf?' chat__msg--self':'');
    m.innerHTML = `<div class="chat__msg-meta">${escapeHtml(isSelf?'You':name)}</div><div class="chat__msg-bubble">${escapeHtml(text)}</div>`;
    chatMessages.appendChild(m); chatMessages.scrollTop = chatMessages.scrollHeight;
  }
  function addSystemChat(text) {
    const m = document.createElement('div'); m.className = 'chat__msg chat__msg--system';
    m.innerHTML = `<div class="chat__msg-bubble">${escapeHtml(text)}</div>`; chatMessages.appendChild(m); chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  // ═══ Controls ═══════════════════════════════
  muteBtn.addEventListener('click', () => {
    if (!localStream) return; audioEnabled = !audioEnabled;
    localStream.getAudioTracks().forEach(t => t.enabled = audioEnabled);
    muteBtn.classList.toggle('is-off', !audioEnabled);
    const t = getTile(socket.id); if (t) updateMediaBadges({badges:t.querySelector('.tile__badges')}, audioEnabled, videoEnabled);
    socket.emit('media-state', {audio:audioEnabled, video:videoEnabled}); updatePeopleList();
  });
  videoBtn.addEventListener('click', () => {
    if (!localStream) return; videoEnabled = !videoEnabled;
    localStream.getVideoTracks().forEach(t => t.enabled = videoEnabled);
    videoBtn.classList.toggle('is-off', !videoEnabled);
    const t = getTile(socket.id); if (t) { updateMediaBadges({badges:t.querySelector('.tile__badges')}, audioEnabled, videoEnabled);
      const av = t.querySelector('.tile__avatar'); if (av) av.hidden = videoEnabled; }
    socket.emit('media-state', {audio:audioEnabled, video:videoEnabled}); updatePeopleList();
  });
  screenBtn.addEventListener('click', async () => {
    if (!isScreenSharing) {
      try {
        screenStream = await navigator.mediaDevices.getDisplayMedia({video:true, audio:true});
        isScreenSharing = true; screenBtn.classList.add('is-active');
        const t = getTile(socket.id); if (t) { t.classList.add('tile--screen'); t.querySelector('video').srcObject = screenStream; }
        const st = screenStream.getVideoTracks()[0];
        peers.forEach(p => { const s = p.pc?.getSenders().find(x => x.track?.kind==='video'); if (s) s.replaceTrack(st); });
        await renegotiateAll();
        st.onended = () => stopScreenShare();
        socket.emit('screen-share', {sharing:true});
      } catch(err) { console.warn('Screen share failed:', err); }
    } else stopScreenShare();
  });
  function stopScreenShare() {
    if (screenStream) screenStream.getTracks().forEach(t => t.stop());
    isScreenSharing = false; screenBtn.classList.remove('is-active');
    const t = getTile(socket.id); if (t) { t.classList.remove('tile--screen');
      const v = t.querySelector('video');
      if (bgProcessTrack) v.srcObject = new MediaStream([bgProcessTrack, ...localStream.getAudioTracks()]);
      else if (localStream) v.srcObject = localStream;
      v.muted = true; if (videoEnabled) v.classList.add('mirror');
    }
    const restore = bgProcessTrack || originalVideoTrack;
    peers.forEach(p => { const s = p.pc?.getSenders().find(x => x.track?.kind==='video'); if (s && restore) s.replaceTrack(restore); });
    renegotiateAll();
    socket.emit('screen-share', {sharing:false});
  }
  leaveBtn.addEventListener('click', () => {
    localStream?.getTracks().forEach(t => t.stop()); screenStream?.getTracks().forEach(t => t.stop());
    if (isRecording) stopRec(); peers.forEach(p => p.pc?.close());
    socket.emit('leave-room'); socket.disconnect(); location.href = '/';
  });

  // ═══ Sidebar / tabs ═════════════════════════
  chatBtn.addEventListener('click', () => toggleSidebar('chat'));
  participantsBtn.addEventListener('click', () => { toggleSidebar('participants'); socket.emit('get-waiting'); });
  sidebarClose.addEventListener('click', () => { sidebar.dataset.hidden='true'; sidebar.classList.remove('open'); });
  tabChat.addEventListener('click', () => switchTab('chat'));
  tabParticipants.addEventListener('click', () => { switchTab('participants'); socket.emit('get-waiting'); });
  function toggleSidebar(tab) { if (sidebar.dataset.hidden==='true') { sidebar.dataset.hidden='false'; sidebar.classList.add('open'); } switchTab(tab); }
  function switchTab(tab) { tabChat.classList.toggle('active', tab==='chat'); tabParticipants.classList.toggle('active', tab==='participants');
    chatPanel.hidden = tab!=='chat'; peoplePanel.hidden = tab!=='participants'; }

  // ═══ Copy link ══════════════════════════════
  copyLinkBtn.addEventListener('click', () => {
    const link = `${location.origin}/room.html?code=${ROOM_CODE}&name=${encodeURIComponent(MY_NAME)}`;
    navigator.clipboard?.writeText(link).then(() => showToast('Link copied')).catch(() => showToast('Could not copy'));
  });

  // ═══ Toast / Error ══════════════════════════
  let toastTimer = null;
  function showToast(msg) { toast.textContent = msg; toast.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.hidden = true, 3000); }
  function showError(title, text) { errorTitle.textContent = title; errorText.textContent = text; errorOverlay.hidden = false; connectingOverlay.hidden = true; waitingOverlay.hidden = true; }

  // ═══ People list ════════════════════════════
  function updatePeopleList() {
    const list = [{id: socket.id, name: MY_NAME, isLocal: true, isHost, audio: audioEnabled, video: videoEnabled}];
    peers.forEach((p, id) => list.push({id, name: p.name, isLocal: false, isHost: false, audio: p.audio, video: p.video, screen: p.screen}));
    peopleList.innerHTML = '';
    list.forEach(p => {
      const [c1,c2] = avatarColor(p.name);
      let icons = '';
      if (!p.audio) icons += '<span class="muted" title="Muted">🔇</span>';
      if (!p.video) icons += '<span class="cam-off" title="Camera off">📷</span>';
      if (p.screen) icons += '<span title="Sharing screen">🖥️</span>';
      let kickBtn = '';
      if (isHost && !p.isLocal) kickBtn = `<button class="person__kick" data-kick="${p.id}" title="Remove">✕</button>`;
      const item = document.createElement('div'); item.className = 'person';
      item.innerHTML = `<div class="person__ava" style="background:linear-gradient(135deg,${c1},${c2})">${initials(p.name)}</div>
        <div class="person__info"><div class="person__name">${escapeHtml(p.name)}${p.isLocal?' <span class="you-tag">(You)</span>':''}</div>
        <div class="person__role">${p.isHost?'Host':'Participant'}</div></div>
        <div class="person__icons">${icons}</div>${kickBtn}`;
      peopleList.appendChild(item);
    });
    sidebarCount.textContent = list.length; participantCount.textContent = list.length;
    peopleList.querySelectorAll('[data-kick]').forEach(btn => btn.addEventListener('click', () => socket.emit('kick-peer', {peerId: btn.dataset.kick})));
  }

  function updateE2eeBadge() { if (e2eeBadge) e2eeBadge.hidden = !e2eeEnabled; }
  function updateParticipantCount() {
    const n = 1 + peers.size; participantCount.textContent = n; sidebarCount.textContent = n; updatePeopleList();
  }

  // ═══ Timer ══════════════════════════════════
  const startTime = Date.now();
  setInterval(() => {
    const s = Math.floor((Date.now() - startTime) / 1000);
    const m = Math.floor(s / 60), sec = s % 60;
    meetingTimer.textContent = `${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
  }, 1000);

  // ═══ Init — join flow ═══════════════════════
  roomCodeLabel.textContent = ROOM_CODE;

  socket.on('connect', async () => {
    console.log('[socket] connected');
    await fetchTurnConfig();
    if (e2eeEnabled) await deriveE2EEKey().catch(() => {});
    // Try join with URL password if present.
    doJoin(URL_PASSWORD);
  });

  function doJoin(password) {
    socket.emit('join-room', {code: ROOM_CODE, name: MY_NAME, password}, async (res) => {
      if (!res) return;
      if (res.ok) {
        isHost = res.isHost; waitingRoomEnabled = res.settings?.waitingRoom || false;
        e2eeEnabled = res.settings?.e2ee || e2eeEnabled;
        if (isHost) hostControls.hidden = false;
        wrState.textContent = waitingRoomEnabled ? 'On' : 'Off';
        e2eeState.textContent = e2eeEnabled ? 'On' : 'Off';
        updateE2eeBadge();
        passwordOverlay.hidden = true;
        await getLocalMedia();
        connectingOverlay.hidden = true;
        if (res.peers) res.peers.forEach(p => initiateConn(p.id, p.name));
        updateParticipantCount();
        addSystemChat(`You joined ${ROOM_CODE}`);
      } else if (res.waiting) {
        // Put in waiting room.
        passwordOverlay.hidden = true;
        await getLocalMedia();
        connectingOverlay.hidden = true;
        waitingOverlay.hidden = false;
      } else if (res.error === 'Incorrect password') {
        // Show password prompt (with error if user already typed something).
        connectingOverlay.hidden = true;
        passwordOverlay.hidden = false;
        if (passwordInput.value) { passwordError.textContent = 'Incorrect password. Try again.'; passwordError.hidden = false; }
        passwordInput.focus();
        passwordInput.select();
      } else {
        showError('Cannot join', res.error || 'Room not found');
      }
    });
  }

  // Password submit handler.
  passwordSubmit.addEventListener('click', () => {
    const pw = passwordInput.value.trim();
    passwordError.hidden = true;
    doJoin(pw);
  });
  passwordInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') passwordSubmit.click(); });

  socket.on('connect_error', () => { showError('Connection failed', 'Cannot reach the server. Is it running?'); });
  socket.on('disconnect', () => { console.warn('[socket] disconnected'); });

  // Close popups on outside click.
  document.addEventListener('click', (e) => {
    if (!reactionPopup.hidden && !reactionBtn.contains(e.target) && !reactionPopup.contains(e.target)) reactionPopup.hidden = true;
    if (!bgPopup.hidden && !bgBtn.contains(e.target) && !bgPopup.contains(e.target)) bgPopup.hidden = true;
  });

  // Cleanup on unload.
  window.addEventListener('beforeunload', () => {
    localStream?.getTracks().forEach(t => t.stop()); screenStream?.getTracks().forEach(t => t.stop());
    if (isRecording) stopRec(); peers.forEach(p => p.pc?.close());
  });
})();
