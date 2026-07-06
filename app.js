/* Double Solitaire — app glue: screens, input handling, PeerJS networking.
 * Host (player A) is authoritative: the guest sends move requests, applies them
 * optimistically, and is corrected by the host's state broadcasts. */
'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const params = new URLSearchParams(location.search);

  const CODE_AB = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
  const ID_PREFIX = 'dsol-v1-';
  const ICE = {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: 'stun:stun.cloudflare.com:3478' },
      // No TURN relay: the free openrelay.metered.ca service shut down (dead servers
      // here stall ICE for seconds and then fail anyway). STUN alone connects the
      // vast majority of home/wifi networks. If both phones are on strict carrier
      // NATs and can't connect, create a free TURN account (metered.ca or
      // expressturn.com) and add its credentials here:
      // { urls: 'turn:HOST:443', username: 'USER', credential: 'PASS' },
    ],
  };

  const App = {
    role: null,          // 'host' | 'guest' | 'hotseat'
    myId: 'A',
    state: null,
    sel: null,           // {pid, from:{z:'w'}|{z:'t',col,idx}}
    peer: null,
    conn: null,
    names: { A: 'Player 1', B: 'Player 2' },
    code: null,
    connected: false,
    drawCount: 1,
    lastAct: '',
    overlayKind: null,   // 'help' | 'over' | 'lost'
  };
  window.App = App; // for debugging

  // ---------- tiny utils ----------
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), ms || 2000);
  }
  function bump(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  function buzz() { try { navigator.vibrate && navigator.vibrate(60); } catch (_) {} }
  function show(id) {
    $$('.screen').forEach(s => s.classList.add('hidden'));
    $(id).classList.remove('hidden');
  }
  function genCode() {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_AB[Math.floor(Math.random() * CODE_AB.length)];
    return c;
  }
  function randSeed() {
    const p = parseInt(params.get('seed'), 10);
    if (Number.isFinite(p)) return p;
    return (Math.random() * 0x7fffffff) | 0;
  }
  function myName() { return ($('#in-name').value.trim() || 'Player').slice(0, 12); }
  function saveName() { try { localStorage.setItem('dsol-name', myName()); } catch (_) {} }
  function oppId() { return App.myId === 'A' ? 'B' : 'A'; }
  function inviteLink() { return location.origin + location.pathname + '?join=' + App.code; }

  function setNet(label, ok) {
    const n = $('#netstatus');
    n.classList.remove('hidden');
    n.querySelector('.dot').className = 'dot ' + (ok ? 'ok' : 'bad');
    $('#netlabel').textContent = label;
  }

  // ---------- rendering ----------
  function renderAll() {
    if (!App.state) return;
    UI.renderGame(App);
    updateChrome();
    if (App.state.ended) showOverlay('over');
    else if (App.state.paused) showOverlay('paused');
    else if (App.overlayKind === 'over' || App.overlayKind === 'paused') hideOverlay();
  }

  function updateChrome() {
    const st = App.state;
    const me = App.myId, op = oppId();
    const meName = App.role === 'hotseat' ? 'Player A' : App.names[me] + ' (you)';
    const opName = App.role === 'hotseat' ? 'Player B' : App.names[op];
    const sMe = Game.score(st, me), sOp = Game.score(st, op);
    $('#score-me').textContent = `${meName}: ${sMe}`;
    $('#score-opp').textContent = `${opName}: ${sOp}`;
    if (App._scores) {
      if (sMe > App._scores.me) bump($('#score-me'));
      if (sOp > App._scores.op) bump($('#score-opp'));
    }
    App._scores = { me: sMe, op: sOp };
    $('#lastact').textContent = App.lastAct;
    const sb = $('#btn-stuck');
    if (App.role === 'hotseat') sb.classList.add('hidden');
    else {
      sb.classList.remove('hidden');
      sb.textContent = st.stuck[me] ? 'Stuck ✓ (tap to undo)' : "I'm stuck";
      sb.classList.toggle('warn', st.stuck[me]);
    }
    $('#btn-pause').classList.toggle('hidden', App.role === 'hotseat');
    let oppLabel = App.role === 'hotseat' ? 'Player B' : `${opName}'s board`;
    if (st.stuck[op]) oppLabel += ' · STUCK';
    if (App.role !== 'hotseat' && !App.connected) oppLabel += ' · disconnected';
    $('#opphead').textContent = oppLabel;
  }

  // ---------- overlay ----------
  function showOverlay(kind, html) {
    App.overlayKind = kind;
    const card = $('#overlay-card');
    if (kind === 'over') {
      const st = App.state;
      const a = Game.score(st, 'A'), b = Game.score(st, 'B');
      const meWon = st.winner === App.myId;
      let title, sub;
      if (st.winner === 'tie') title = "It's a tie!";
      else if (App.role === 'hotseat') title = `Player ${st.winner} wins!`;
      else title = meWon ? 'You win! 🎉' : `${App.names[st.winner]} wins!`;
      sub = st.endReason === 'out'
        ? (App.role !== 'hotseat' && meWon ? 'You played every card!' : 'All 52 cards played out.')
        : 'Both stuck — most cards on the foundations wins.';
      const nA = App.role === 'hotseat' ? 'Player A' : App.names.A;
      const nB = App.role === 'hotseat' ? 'Player B' : App.names.B;
      card.innerHTML = `<h2>${UI.esc(title)}</h2><p>${UI.esc(sub)}</p>
        <p class="finalscore">${UI.esc(nA)}: <b>${a}</b> &nbsp;·&nbsp; ${UI.esc(nB)}: <b>${b}</b></p>
        <button id="btn-rematch" class="big primary">Rematch</button>
        <button id="btn-menu" class="big">Back to menu</button>`;
      $('#btn-rematch').onclick = requestRematch;
      $('#btn-menu').onclick = () => location.href = location.pathname;
    } else if (kind === 'lost') {
      card.innerHTML = `<h2>Connection lost</h2><p>${UI.esc(html || 'Trying to get you two back together…')}</p>
        ${App.role === 'guest' ? '<button id="btn-reconnect" class="big primary">Reconnect</button>' : '<p>Keep this page open — she can rejoin with the same code.</p>'}
        <button id="btn-menu" class="big">Back to menu</button>`;
      const rb = $('#btn-reconnect');
      if (rb) rb.onclick = () => { hideOverlay(); joinGame(App.code); };
      $('#btn-menu').onclick = () => location.href = location.pathname;
    } else if (kind === 'paused') {
      const by = App.state.paused;
      const mine = App.role === 'hotseat' || by === App.myId;
      const who = App.role === 'hotseat' ? 'Player ' + by : (mine ? 'You' : App.names[by]);
      card.innerHTML = `<h2>⏸ Paused</h2>
        <p>${UI.esc(who)} paused the game — nobody can move.</p>
        ${mine ? '<button id="btn-resume" class="big primary">Resume</button>'
               : `<p class="dim">Only ${UI.esc(who)} can resume.</p>`}`;
      const rb = $('#btn-resume');
      if (rb) rb.onclick = () => doAct({ t: 'pause', val: false }, by);
    } else if (kind === 'help') {
      card.innerHTML = `<h2>How to play</h2>
        <ul class="help">
          <li>You each play your own solitaire deal — <b>no turns, it's a race</b>.</li>
          <li>The 8 foundation piles at the top are <b>shared</b>: either player can play an Ace there, then 2, 3, … up to King, by suit. Cards you place score for <b>you</b>.</li>
          <li>On your own board: stack downward, alternating red/black. Only a King fills an empty column. Tap the deck to draw.</li>
          <li><b>Tap a card</b> to pick it up, then <b>tap where it goes</b>. Tap a picked-up card <b>again</b> (a quick double-tap) to send it to a foundation.</li>
          <li><b>⏸ Pause</b> freezes the game for both of you — only whoever paused can resume.</li>
          <li>Play all 52 of your cards and you win instantly. If you're both hopelessly stuck, tap <i>I'm stuck</i> — when both agree, the higher foundation count wins.</li>
        </ul>
        <button id="btn-closehelp" class="big primary">Got it</button>`;
      $('#btn-closehelp').onclick = hideOverlay;
    }
    $('#overlay').classList.remove('hidden');
  }
  function hideOverlay() {
    App.overlayKind = null;
    $('#overlay').classList.add('hidden');
  }

  // ---------- move plumbing ----------
  function canControl(pid) {
    return App.role === 'hotseat' || pid === App.myId;
  }

  function describe(mv, res, pid) {
    const n = App.role === 'hotseat' ? 'Player ' + pid : App.names[pid] || pid;
    if (mv.t === 'draw') return res.recycled ? `${n} flipped the stock over` : `${n} drew from the stock`;
    if (mv.t === 'stuck') return mv.val ? `${n} is stuck` : `${n} kept going`;
    if (mv.t === 'pause') return mv.val ? `${n} paused the game` : `${n} resumed the game`;
    if (mv.t === 'move' && res.moved) {
      const c = res.moved;
      const nm = Game.RANK_CH[c.r] + Game.SUIT_CH[c.s];
      if (mv.to.z === 'f') return `${n} played ${nm} ⬆`;
      return c.n > 1 ? `${n} moved ${c.n} cards` : `${n} moved ${nm}`;
    }
    return '';
  }

  function doAct(mv, pid, onFail) {
    const st = App.state;
    if (!st || !canControl(pid)) return;
    const res = Game.applyMove(st, pid, mv);
    if (!res.ok) {
      toast(res.reason);
      buzz();
      if (onFail) onFail();
      renderAll();
      return;
    }
    App.lastAct = describe(mv, res, pid);
    if (App.role === 'host') sendState();
    else if (App.role === 'guest' && App.conn && App.conn.open) App.conn.send({ t: 'move', mv });
    renderAll();
  }

  function autoFoundation(pid, from) {
    const st = App.state;
    const card = from.z === 'w'
      ? Game.top(st.players[pid].waste)
      : st.players[pid].tableau[from.col][from.idx];
    if (!card) return;
    const f = Game.foundationFor(st, card);
    if (f < 0) { toast(`No foundation open for ${UI.cardName(card)}`); return; }
    doAct({ t: 'move', from, to: { z: 'f', p: f } }, pid);
  }

  // After replacing state from the network, a stale selection could point at moved cards.
  function selStillValid() {
    const sel = App.sel;
    if (!sel || !App.state) return false;
    const p = App.state.players[sel.pid];
    if (sel.from.z === 'w') return p.waste.length > 0;
    const col = p.tableau[sel.from.col];
    return !!col && sel.from.idx < col.length && col[sel.from.idx].up;
  }

  // ---------- tap handling ----------
  function handleTap(loc, board) {
    const st = App.state;
    if (!st || st.ended) return;
    const parts = loc.split(':');
    const kind = parts[0];

    if (kind === 'f') {
      if (!App.sel) return;
      const sel = App.sel;
      App.sel = null;
      doAct({ t: 'move', from: sel.from, to: { z: 'f', p: +parts[1] } }, sel.pid);
      return;
    }

    const pid = board;
    if (!canControl(pid)) return;

    if (kind === 'w') {
      if (!st.players[pid].waste.length) return;
      if (App.sel && App.sel.pid === pid && App.sel.from.z === 'w') {
        App.sel = null;
        autoFoundation(pid, { z: 'w' });
      } else {
        App.sel = { pid, from: { z: 'w' } };
        renderAll();
      }
      return;
    }

    if (kind === 't') {
      const col = +parts[1], idx = +parts[2];
      const cur = App.sel;
      if (cur && cur.pid === pid) {
        if (cur.from.z === 't' && cur.from.col === col) {
          if (cur.from.idx === idx) {
            App.sel = null;
            const c = st.players[pid].tableau[col];
            if (idx === c.length - 1) { autoFoundation(pid, { z: 't', col, idx }); return; }
          } else {
            App.sel = { pid, from: { z: 't', col, idx } };
          }
          renderAll();
        } else {
          const from = cur.from;
          App.sel = null;
          doAct({ t: 'move', from, to: { z: 't', col } }, pid,
            () => { App.sel = { pid, from: { z: 't', col, idx } }; });
        }
      } else {
        App.sel = { pid, from: { z: 't', col, idx } };
        renderAll();
      }
      return;
    }

    if (kind === 'col') {
      const col = +parts[1];
      if (App.sel && App.sel.pid === pid) {
        const sel = App.sel;
        App.sel = null;
        doAct({ t: 'move', from: sel.from, to: { z: 't', col } }, sel.pid);
      }
      return;
    }
  }

  // ---------- networking: host ----------
  function createGame() {
    saveName();
    App.role = 'host';
    App.myId = 'A';
    App.names.A = myName();
    App.drawCount = +(document.querySelector('input[name="draw"]:checked') || {}).value === 3 ? 3 : 1;
    tryHost(0);
  }

  function tryHost(attempt) {
    App.code = genCode();
    const peer = new Peer(ID_PREFIX + App.code, { config: ICE });
    App.peer = peer;
    peer.on('open', () => {
      $('#bigcode').textContent = App.code;
      $('#sharelink').textContent = inviteLink();
      show('#scr-wait');
      setNet('Code ' + App.code, false);
    });
    peer.on('connection', c => bindHostConn(c));
    peer.on('error', e => {
      if (e.type === 'unavailable-id' && attempt < 5) { try { peer.destroy(); } catch (_) {} tryHost(attempt + 1); }
      else if (e.type === 'network') toast("Can't reach the matchmaking server — check your internet.");
      else console.warn('peer error', e);
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) {} });
  }

  function bindHostConn(conn) {
    if (App.conn && App.conn.open) { try { App.conn.close(); } catch (_) {} }
    App.conn = conn;
    conn.on('data', m => onHostData(conn, m));
    // only react if this is still the active connection (a rejoin replaces it)
    conn.on('close', () => { if (App.conn === conn) onPeerGone(); });
    conn.on('error', () => { if (App.conn === conn) onPeerGone(); });
  }

  function onHostData(conn, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      App.names.B = ('' + (m.name || 'Friend')).slice(0, 12);
      const isRejoin = !!App.state;
      if (!App.state) App.state = Game.newGame(randSeed(), App.drawCount);
      App.connected = true;
      conn.send({ t: 'init', you: 'B', state: App.state, names: App.names });
      setNet('Code ' + App.code + ' · connected', true);
      if (App.overlayKind === 'lost') hideOverlay();
      if (!isRejoin) enterGame();
      else renderAll();
    } else if (m.t === 'move') {
      if (!App.state) return;
      const res = Game.applyMove(App.state, 'B', m.mv);
      if (res.ok) App.lastAct = describe(m.mv, res, 'B');
      else if (conn.open) conn.send({ t: 'nope', reason: res.reason });
      sendState();
      renderAll();
    } else if (m.t === 'rematch') {
      if (App.state && App.state.ended) newDeal();
    }
  }

  function sendState() {
    if (App.conn && App.conn.open)
      App.conn.send({ t: 'state', state: App.state, names: App.names, last: App.lastAct });
  }

  function newDeal() {
    App.state = Game.newGame(randSeed(), App.drawCount);
    App.sel = null;
    App.lastAct = '';
    hideOverlay();
    if (App.role === 'host') sendState();
    renderAll();
  }

  // ---------- networking: guest ----------
  function joinGame(code) {
    saveName();
    code = ('' + (code || '')).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 4) { toast('Enter the 4-letter game code'); return; }
    App.role = 'guest';
    App.myId = 'B';
    App.names.B = myName();
    App.code = code;
    if (App.peer) { try { App.peer.destroy(); } catch (_) {} }
    const peer = new Peer({ config: ICE });
    App.peer = peer;
    toast('Connecting…');
    peer.on('open', () => {
      const conn = peer.connect(ID_PREFIX + code, { reliable: true });
      App.conn = conn;
      conn.on('open', () => { clearTimeout(App._connT); conn.send({ t: 'hello', name: App.names.B }); });
      conn.on('data', onGuestData);
      conn.on('close', onPeerGone);
      conn.on('error', onPeerGone);
      conn.on('iceStateChanged', s => {
        if (s === 'failed') toast("Your networks won't connect directly — try switching one phone between Wi-Fi and mobile data, then Reconnect.", 6000);
      });
      // The broker found the game but the phones can't reach each other.
      clearTimeout(App._connT);
      App._connT = setTimeout(() => {
        if (!App.connected) toast('Still connecting… if one phone is on mobile data, try putting both on Wi-Fi.', 6000);
      }, 12000);
    });
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') toast('No game found with code ' + code);
      else if (e.type === 'network') toast("Can't reach the matchmaking server — check your internet.");
      else console.warn('peer error', e);
    });
  }

  function onGuestData(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'init') {
      App.state = m.state;
      App.names = m.names || App.names;
      App.connected = true;
      setNet('Code ' + App.code + ' · connected', true);
      if (App.overlayKind === 'lost') hideOverlay();
      enterGame();
    } else if (m.t === 'state') {
      App.state = m.state;
      if (m.names) App.names = m.names;
      if (m.last) App.lastAct = m.last;
      if (!selStillValid()) App.sel = null;
      renderAll();
    } else if (m.t === 'nope') {
      toast(m.reason || 'Move rejected');
    }
  }

  function onPeerGone() {
    if (!App.state || App.role === 'hotseat') return;
    App.connected = false;
    setNet('Code ' + App.code + ' · disconnected', false);
    updateChrome();
    if (!App.state.ended) showOverlay('lost');
  }

  // ---------- hotseat / practice ----------
  function startHotseat() {
    App.role = 'hotseat';
    App.myId = 'A';
    App.drawCount = +(document.querySelector('input[name="draw"]:checked') || {}).value === 3 ? 3 : 1;
    App.state = Game.newGame(randSeed(), App.drawCount);
    setNet('Practice mode', true);
    enterGame();
  }

  function requestRematch() {
    if (App.role === 'guest') {
      if (App.conn && App.conn.open) { App.conn.send({ t: 'rematch' }); toast('Asking for a rematch…'); }
    } else {
      newDeal();
    }
  }

  function enterGame() {
    show('#scr-game');
    renderAll();
    requestWakeLock();
  }

  // Keep the phone screen awake during a game.
  async function requestWakeLock() {
    try { App.wl = await navigator.wakeLock.request('screen'); } catch (_) {}
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && App.state) requestWakeLock();
  });

  // ---------- wiring ----------
  $('#scr-game').addEventListener('click', ev => {
    if (ev.target.closest('button')) return;
    const el = ev.target.closest('[data-loc],[data-act]');
    if (!el) {
      if (App.sel) { App.sel = null; renderAll(); }
      return;
    }
    if (el.dataset.act === 'draw') {
      App.sel = null;
      doAct({ t: 'draw' }, el.dataset.board);
      return;
    }
    handleTap(el.dataset.loc, el.dataset.board);
  });

  $('#btn-create').addEventListener('click', createGame);
  $('#btn-join').addEventListener('click', () => joinGame($('#in-code').value));
  $('#in-code').addEventListener('keydown', e => { if (e.key === 'Enter') joinGame($('#in-code').value); });
  $('#btn-hotseat').addEventListener('click', e => { e.preventDefault(); startHotseat(); });
  $('#btn-help').addEventListener('click', e => { e.preventDefault(); showOverlay('help'); });
  $('#btn-help2').addEventListener('click', () => showOverlay('help'));
  $('#btn-stuck').addEventListener('click', () => {
    if (!App.state || App.state.ended) return;
    doAct({ t: 'stuck', val: !App.state.stuck[App.myId] }, App.myId);
  });
  $('#btn-pause').addEventListener('click', () => {
    if (!App.state || App.state.ended || App.state.paused) return;
    doAct({ t: 'pause', val: true }, App.myId);
  });
  $('#btn-cancel').addEventListener('click', () => location.href = location.pathname);
  $('#btn-share').addEventListener('click', async () => {
    const link = inviteLink();
    const data = { title: 'Double Solitaire', text: `Play Double Solitaire with me! Code: ${App.code}`, url: link };
    if (navigator.share) { try { await navigator.share(data); } catch (_) {} }
    else {
      try { await navigator.clipboard.writeText(link); toast('Link copied!'); }
      catch (_) { toast('Copy this: ' + link); }
    }
  });
  $('#overlay').addEventListener('click', ev => {
    if (ev.target.id === 'overlay' && App.overlayKind === 'help') hideOverlay();
  });
  window.addEventListener('beforeunload', () => { try { App.peer && App.peer.destroy(); } catch (_) {} });

  // ---------- init ----------
  try { $('#in-name').value = localStorage.getItem('dsol-name') || ''; } catch (_) {}
  if (params.get('name')) $('#in-name').value = params.get('name').slice(0, 12);
  if (params.get('join')) {
    $('#in-code').value = params.get('join').toUpperCase().slice(0, 4);
    $('#in-code').closest('.panel').classList.add('glow');
  }
  if (params.get('auto') === '1' && params.get('join')) joinGame(params.get('join'));
  else if (params.get('hotseat') === '1') startHotseat();
})();
