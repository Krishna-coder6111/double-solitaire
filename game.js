/* Double Solitaire — pure game logic (no DOM). Works in browser and Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Game = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RANK_CH = [null, 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUIT_CH = ['♠', '♥', '♦', '♣'];
  const isRed = s => s === 1 || s === 2;

  // Deterministic PRNG so a seed fully defines the deal (useful for testing/rematch fairness).
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeDeck(owner) {
    const d = [];
    for (let s = 0; s < 4; s++)
      for (let r = 1; r <= 13; r++)
        d.push({ r, s, o: owner, up: false });
    return d;
  }

  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function top(pile) { return pile.length ? pile[pile.length - 1] : null; }

  function newGame(seed, drawCount) {
    const rng = mulberry32(seed | 0);
    const st = {
      seed: seed | 0,
      drawCount: drawCount === 3 ? 3 : 1,
      seq: 0,
      ended: false,
      winner: null,      // 'A' | 'B' | 'tie'
      endReason: null,   // 'out' | 'stuck'
      paused: null,      // null | 'A' | 'B' (who paused; only they may resume)
      stuck: { A: false, B: false },
      foundations: [[], [], [], [], [], [], [], []],
      players: {},
    };
    for (const o of ['A', 'B']) {
      const deck = shuffle(makeDeck(o), rng);
      const tableau = [];
      for (let i = 0; i < 7; i++) {
        const col = deck.splice(0, i + 1);
        col[col.length - 1].up = true;
        tableau.push(col);
      }
      st.players[o] = { tableau, stock: deck, waste: [] };
    }
    return st;
  }

  function canOnTableau(card, destTop) {
    if (!destTop) return card.r === 13; // only a King on an empty column
    return destTop.up && destTop.r === card.r + 1 && isRed(destTop.s) !== isRed(card.s);
  }

  function canOnFoundation(card, pile) {
    const t = top(pile);
    return t ? (t.s === card.s && card.r === t.r + 1) : card.r === 1;
  }

  function foundationFor(st, card) {
    for (let i = 0; i < 8; i++)
      if (canOnFoundation(card, st.foundations[i])) return i;
    return -1;
  }

  function score(st, o) {
    let n = 0;
    for (const f of st.foundations)
      for (const c of f)
        if (c.o === o) n++;
    return n;
  }

  function playerOut(p) {
    return p.stock.length === 0 && p.waste.length === 0 && p.tableau.every(c => c.length === 0);
  }

  function validRun(cards) {
    if (!cards.length) return false;
    for (let i = 0; i < cards.length; i++) {
      if (!cards[i].up) return false;
      if (i > 0) {
        const a = cards[i - 1], b = cards[i];
        if (a.r !== b.r + 1 || isRed(a.s) === isRed(b.s)) return false;
      }
    }
    return true;
  }

  /**
   * Apply a move for player pid ('A'|'B'). Mutates st. Returns {ok, reason?, moved?, recycled?}.
   * Moves:
   *   {t:'draw'}
   *   {t:'move', from:{z:'w'}|{z:'t',col,idx}, to:{z:'f',p}|{z:'t',col}}
   *   {t:'stuck', val:boolean}
   *   {t:'pause', val:boolean}   — pause freezes BOTH players; only the pauser may resume
   */
  function applyMove(st, pid, mv) {
    if (!st || !mv) return { ok: false, reason: 'Bad move' };
    if (st.ended) return { ok: false, reason: 'The game is over' };
    const p = st.players[pid];
    if (!p) return { ok: false, reason: 'Unknown player' };

    if (mv.t === 'pause') {
      if (mv.val) {
        if (st.paused) return { ok: false, reason: 'Already paused' };
        st.paused = pid;
      } else {
        if (!st.paused) return { ok: false, reason: 'Not paused' };
        if (st.paused !== pid) return { ok: false, reason: 'Only the player who paused can resume' };
        st.paused = null;
      }
      st.seq++;
      return { ok: true };
    }
    if (st.paused) return { ok: false, reason: 'Game is paused' };

    if (mv.t === 'draw') {
      let recycled = false;
      if (p.stock.length === 0) {
        if (p.waste.length === 0) return { ok: false, reason: 'No cards left to draw' };
        // Recycle: waste flips back over to become the stock, order preserved.
        while (p.waste.length) { const c = p.waste.pop(); c.up = false; p.stock.push(c); }
        recycled = true;
      } else {
        const n = Math.min(st.drawCount, p.stock.length);
        for (let i = 0; i < n; i++) { const c = p.stock.pop(); c.up = true; p.waste.push(c); }
      }
      st.stuck[pid] = false;
      st.seq++;
      return { ok: true, recycled };
    }

    if (mv.t === 'stuck') {
      st.stuck[pid] = !!mv.val;
      if (st.stuck.A && st.stuck.B) {
        st.ended = true;
        st.endReason = 'stuck';
        const a = score(st, 'A'), b = score(st, 'B');
        st.winner = a === b ? 'tie' : (a > b ? 'A' : 'B');
      }
      st.seq++;
      return { ok: true };
    }

    if (mv.t === 'move') {
      const { from, to } = mv;
      if (!from || !to) return { ok: false, reason: 'Bad move' };

      let cards, remove;
      if (from.z === 'w') {
        const c = top(p.waste);
        if (!c) return { ok: false, reason: 'Nothing on the waste pile' };
        cards = [c];
        remove = () => p.waste.pop();
      } else if (from.z === 't') {
        const col = p.tableau[from.col];
        if (!col || !Number.isInteger(from.idx) || from.idx < 0 || from.idx >= col.length)
          return { ok: false, reason: 'Bad source' };
        cards = col.slice(from.idx);
        if (!validRun(cards)) return { ok: false, reason: 'That stack can\'t be moved' };
        remove = () => {
          col.length = from.idx;
          const t = top(col);
          if (t && !t.up) t.up = true;
        };
      } else return { ok: false, reason: 'Bad source' };

      if (to.z === 'f') {
        if (cards.length !== 1) return { ok: false, reason: 'Only one card at a time onto a foundation' };
        const pile = st.foundations[to.p];
        if (!pile) return { ok: false, reason: 'Bad foundation' };
        if (!canOnFoundation(cards[0], pile))
          return { ok: false, reason: pile.length ? 'That card doesn\'t fit there' : 'Only an Ace starts a foundation' };
        remove();
        pile.push(cards[0]);
      } else if (to.z === 't') {
        const dcol = p.tableau[to.col];
        if (!dcol) return { ok: false, reason: 'Bad column' };
        if (from.z === 't' && to.col === from.col) return { ok: false, reason: 'Same column' };
        if (!canOnTableau(cards[0], top(dcol)))
          return {
            ok: false,
            reason: top(dcol) ? 'Must go on the other color, one rank up' : 'Only a King fits an empty column',
          };
        remove();
        for (const c of cards) dcol.push(c);
      } else return { ok: false, reason: 'Bad target' };

      st.stuck[pid] = false;
      st.seq++;
      const moved = { r: cards[0].r, s: cards[0].s, n: cards.length };
      if (playerOut(p)) { st.ended = true; st.winner = pid; st.endReason = 'out'; }
      return { ok: true, moved };
    }

    return { ok: false, reason: 'Unknown move' };
  }

  return { newGame, applyMove, foundationFor, score, isRed, canOnFoundation, canOnTableau, top, RANK_CH, SUIT_CH };
});
