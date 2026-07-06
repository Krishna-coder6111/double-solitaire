/* Double Solitaire — DOM rendering. Pure string-building from game state; input handling lives in app.js. */
'use strict';
const UI = (() => {
  const R = Game.RANK_CH, S = Game.SUIT_CH;
  const FAN_UP = 22, FAN_DOWN = 9; // px vertical offsets for tableau fans

  function esc(s) {
    return ('' + s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function cardHTML(c, opts) {
    opts = opts || {};
    const cls = ['card'];
    if (c.up) cls.push('up', Game.isRed(c.s) ? 'red' : 'blk');
    else cls.push('down', 'back-' + c.o);
    if (opts.sel) cls.push('sel');
    const attrs = [];
    // Stable identity for move animations (the stock's generic back card has no rank).
    if (c.r) attrs.push(`data-key="${c.o}${c.s}-${c.r}"`);
    if (opts.loc) attrs.push(`data-loc="${opts.loc}"`);
    if (opts.board) attrs.push(`data-board="${opts.board}"`);
    if (opts.style) attrs.push(`style="${opts.style}"`);
    const face = c.up
      ? `<div class="tl">${R[c.r]}<span>${S[c.s]}</span></div><div class="ctr">${S[c.s]}</div><div class="strip strip-${c.o}"></div>`
      : '';
    return `<div class="${cls.join(' ')}" ${attrs.join(' ')}>${face}</div>`;
  }

  function foundationsHTML(st) {
    let h = '';
    for (let i = 0; i < 8; i++) {
      const pile = st.foundations[i];
      const t = pile.length ? pile[pile.length - 1] : null;
      h += `<div class="pile fdn${t ? '' : ' fempty'}" data-loc="f:${i}">${t ? cardHTML(t) : '<span class="ph">A</span>'}</div>`;
    }
    return h;
  }

  function boardHTML(st, o, interactive, sel) {
    const p = st.players[o];
    const act = interactive ? `data-act="draw" data-board="${o}"` : '';

    let stock;
    if (p.stock.length) {
      stock = `<div class="pile stock" ${act}>${cardHTML({ up: false, o })}<span class="cnt">${p.stock.length}</span></div>`;
    } else {
      stock = `<div class="pile stock sempty" ${act}><span class="ph">${p.waste.length ? '↻' : ''}</span></div>`;
    }

    // Waste: fan the last 1 (draw-1) or up to 3 (draw-3) cards; only the top card is playable.
    const fanN = Math.min(st.drawCount === 3 ? 3 : 1, p.waste.length);
    let wcards = '';
    for (let i = p.waste.length - fanN; i < p.waste.length; i++) {
      const isTop = i === p.waste.length - 1;
      const wsel = !!(sel && sel.pid === o && sel.from.z === 'w' && isTop);
      wcards += cardHTML(p.waste[i], {
        loc: isTop && interactive ? 'w' : null,
        board: o,
        sel: wsel,
        style: `left:${(i - (p.waste.length - fanN)) * 18}px`,
      });
    }
    const waste = `<div class="pile waste">${wcards || '<span class="ph"></span>'}</div>`;

    let cols = '';
    for (let ci = 0; ci < 7; ci++) {
      const col = p.tableau[ci];
      let y = 0, yLast = 0, inner = '';
      for (let i = 0; i < col.length; i++) {
        const c = col[i];
        const isSel = !!(sel && sel.pid === o && sel.from.z === 't' && sel.from.col === ci && i >= sel.from.idx);
        inner += cardHTML(c, {
          loc: interactive && c.up ? `t:${ci}:${i}` : null,
          board: o,
          sel: isSel,
          style: `top:${y}px`,
        });
        yLast = y;
        y += c.up ? FAN_UP : FAN_DOWN;
      }
      const h = col.length ? `calc(${yLast}px + var(--ch))` : 'var(--ch)';
      cols += `<div class="tcol${col.length ? '' : ' cempty'}" ${interactive ? `data-loc="col:${ci}" data-board="${o}"` : ''} style="height:${h}">${inner}</div>`;
    }

    return `<div class="board" data-o="${o}">
      <div class="stockrow">${stock}${waste}</div>
      <div class="tableau">${cols}</div>
    </div>`;
  }

  function fitMini(wrap) {
    const b = wrap.firstElementChild;
    if (!b) return;
    const scale = 0.55;
    b.style.transform = `scale(${scale})`;
    b.style.transformOrigin = 'top left';
    // offsetWidth/Height are layout sizes, unaffected by the transform — safe to measure now.
    wrap.style.height = b.offsetHeight * scale + 'px';
    b.style.marginLeft = Math.max(0, (wrap.clientWidth - b.offsetWidth * scale) / 2) + 'px';
  }

  // ---------- animations (FLIP: measure before/after the innerHTML swap) ----------
  function snapPositions() {
    const m = new Map();
    for (const el of document.querySelectorAll('#scr-game .card[data-key]')) {
      const r = el.getBoundingClientRect();
      if (r.width) m.set(el.dataset.key, { x: r.left, y: r.top, w: r.width, up: el.classList.contains('up') });
    }
    return m;
  }

  function animateFrom(prev) {
    // prev empty = first paint of a deal/join — don't animate 100 cards at once
    if (!prev || !prev.size || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let flipDelay = 0;
    for (const el of document.querySelectorAll('#scr-game .card[data-key]')) {
      const now = el.getBoundingClientRect();
      if (!now.width) continue;
      const old = prev.get(el.dataset.key);
      const isUp = el.classList.contains('up');

      if (!old) {
        // Newly visible card: drawn off the stock onto the waste → flip it over.
        if (isUp && el.closest('.waste')) {
          el.style.animationDelay = flipDelay + 'ms';
          el.classList.add('anim-flip');
          flipDelay += 70; // stagger a draw-3
        }
        continue;
      }

      // Card slid somewhere else → glide from its old screen position.
      // Divide by on-screen scale so the translate is right inside the 0.55× mini board,
      // and scale the card itself when it flies between the mini board and the foundations.
      const scale = now.width / el.offsetWidth || 1;
      const dx = (old.x - now.x) / scale, dy = (old.y - now.y) / scale;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        el.style.transformOrigin = 'top left';
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${old.w / now.w})`;
        el.style.zIndex = 20;
        void el.offsetWidth;
        el.style.transition = 'transform .22s ease';
        el.style.transform = '';
        el.addEventListener('transitionend', () => {
          el.style.transition = ''; el.style.zIndex = ''; el.style.transformOrigin = '';
        }, { once: true });
      } else if (!old.up && isUp) {
        el.classList.add('anim-flip'); // revealed in place (end of a run move)
      }
    }
  }

  function renderGame(app) {
    const st = app.state;
    if (!st) return;
    const prev = snapPositions();
    document.getElementById('foundations').innerHTML = foundationsHTML(st);
    document.getElementById('mywrap').innerHTML = boardHTML(st, app.myId, true, app.sel);

    const opp = app.myId === 'A' ? 'B' : 'A';
    const wrap = document.getElementById('oppwrap');
    if (app.role === 'hotseat') {
      wrap.classList.remove('mini');
      wrap.style.height = '';
      wrap.innerHTML = boardHTML(st, opp, true, app.sel);
      const b = wrap.firstElementChild;
      if (b) { b.style.transform = ''; b.style.marginLeft = ''; }
    } else {
      wrap.classList.add('mini');
      wrap.innerHTML = boardHTML(st, opp, false, null);
      fitMini(wrap);
    }
    animateFrom(prev);
  }

  return { renderGame, esc, cardName: c => R[c.r] + S[c.s] };
})();
