/* Rules tests for game.js — run with: node tests/game.test.js */
'use strict';
const assert = require('assert');
const Game = require('../game.js');

const key = c => `${c.r}:${c.s}:${c.o}`;
let passed = 0;
function t(name, fn) { fn(); passed++; console.log('  ok - ' + name); }

t('deal shape: 7 columns (1..7), top card up, 24 in stock, 8 empty foundations', () => {
  const st = Game.newGame(42, 1);
  for (const o of ['A', 'B']) {
    const p = st.players[o];
    assert.strictEqual(p.stock.length, 24);
    assert.strictEqual(p.waste.length, 0);
    p.tableau.forEach((col, i) => {
      assert.strictEqual(col.length, i + 1);
      assert.strictEqual(col[col.length - 1].up, true);
      col.slice(0, -1).forEach(c => assert.strictEqual(c.up, false));
      col.forEach(c => assert.strictEqual(c.o, o));
    });
  }
  assert.strictEqual(st.foundations.length, 8);
  st.foundations.forEach(f => assert.strictEqual(f.length, 0));
  // both decks complete: 52 unique cards each
  for (const o of ['A', 'B']) {
    const all = [...st.players[o].stock, ...st.players[o].tableau.flat()];
    assert.strictEqual(new Set(all.map(key)).size, 52);
  }
});

t('same seed gives same deal, different seeds differ', () => {
  const a = Game.newGame(7, 1), b = Game.newGame(7, 1), c = Game.newGame(8, 1);
  assert.deepStrictEqual(a.players.A.stock.map(key), b.players.A.stock.map(key));
  assert.notDeepStrictEqual(a.players.A.stock.map(key), c.players.A.stock.map(key));
});

t('draw-1 moves one card to waste, face up', () => {
  const st = Game.newGame(1, 1);
  const topStock = st.players.A.stock[st.players.A.stock.length - 1];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'draw' }).ok, true);
  assert.strictEqual(st.players.A.waste.length, 1);
  assert.strictEqual(st.players.A.stock.length, 23);
  assert.strictEqual(key(st.players.A.waste[0]), key(topStock));
  assert.strictEqual(st.players.A.waste[0].up, true);
});

t('draw-3 moves three cards, then remainder at end of stock', () => {
  const st = Game.newGame(1, 3);
  assert.strictEqual(st.drawCount, 3);
  Game.applyMove(st, 'A', { t: 'draw' });
  assert.strictEqual(st.players.A.waste.length, 3);
  for (let i = 0; i < 7; i++) Game.applyMove(st, 'A', { t: 'draw' }); // 24 total
  assert.strictEqual(st.players.A.stock.length, 0);
  assert.strictEqual(st.players.A.waste.length, 24);
});

t('recycling the stock preserves draw order across passes', () => {
  const st = Game.newGame(5, 1);
  const first = [];
  for (let i = 0; i < 24; i++) {
    Game.applyMove(st, 'A', { t: 'draw' });
    first.push(key(st.players.A.waste[st.players.A.waste.length - 1]));
  }
  const r = Game.applyMove(st, 'A', { t: 'draw' }); // stock empty -> recycle only
  assert.strictEqual(r.recycled, true);
  assert.strictEqual(st.players.A.stock.length, 24);
  assert.strictEqual(st.players.A.waste.length, 0);
  st.players.A.stock.forEach(c => assert.strictEqual(c.up, false));
  const second = [];
  for (let i = 0; i < 24; i++) {
    Game.applyMove(st, 'A', { t: 'draw' });
    second.push(key(st.players.A.waste[st.players.A.waste.length - 1]));
  }
  assert.deepStrictEqual(second, first);
});

t('draw with empty stock and empty waste is rejected', () => {
  const st = Game.newGame(1, 1);
  st.players.A.stock = [];
  st.players.A.waste = [];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'draw' }).ok, false);
});

t('foundations: only an Ace starts a pile; builds up by suit; shared across players', () => {
  const st = Game.newGame(2, 1);
  st.players.A.waste = [{ r: 3, s: 0, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 'w' }, to: { z: 'f', p: 0 } }).ok, false);
  st.players.A.waste = [{ r: 1, s: 0, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 'w' }, to: { z: 'f', p: 0 } }).ok, true);
  // B plays their 2♠ on A's ace — the shared-foundation rule
  st.players.B.waste = [{ r: 2, s: 0, o: 'B', up: true }];
  assert.strictEqual(Game.applyMove(st, 'B', { t: 'move', from: { z: 'w' }, to: { z: 'f', p: 0 } }).ok, true);
  // wrong suit rejected
  st.players.A.waste = [{ r: 3, s: 1, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 'w' }, to: { z: 'f', p: 0 } }).ok, false);
  assert.strictEqual(Game.score(st, 'A'), 1);
  assert.strictEqual(Game.score(st, 'B'), 1);
});

t('tableau: descending alternating colors; King only on empty; run moves flip the exposed card', () => {
  const st = Game.newGame(3, 1);
  const p = st.players.A;
  // hand-build columns: col0 = [down 9♠, up 8♥ 7♠], col1 = [up 9♣], col2 empty
  p.tableau = [
    [{ r: 9, s: 0, o: 'A', up: false }, { r: 8, s: 1, o: 'A', up: true }, { r: 7, s: 0, o: 'A', up: true }],
    [{ r: 9, s: 3, o: 'A', up: true }],
    [], [], [], [], [],
  ];
  // move the 8♥-7♠ run onto the 9♣
  const r1 = Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 0, idx: 1 }, to: { z: 't', col: 1 } });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.moved.n, 2);
  assert.strictEqual(p.tableau[1].length, 3);
  assert.strictEqual(p.tableau[0].length, 1);
  assert.strictEqual(p.tableau[0][0].up, true, 'exposed card flips face up');
  // non-King onto empty column rejected
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 1, idx: 2 }, to: { z: 't', col: 2 } }).ok, false);
  // same color rejected: 8♥ onto 9♥
  p.tableau[3] = [{ r: 9, s: 1, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 1, idx: 1 }, to: { z: 't', col: 3 } }).ok, false);
  // King run onto empty works
  p.tableau[4] = [{ r: 13, s: 2, o: 'A', up: true }, { r: 12, s: 3, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 4, idx: 0 }, to: { z: 't', col: 2 } }).ok, true);
  assert.strictEqual(p.tableau[2].length, 2);
});

t('face-down cards and broken runs cannot be moved', () => {
  const st = Game.newGame(3, 1);
  const p = st.players.A;
  p.tableau[0] = [{ r: 9, s: 0, o: 'A', up: false }, { r: 5, s: 1, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 0, idx: 0 }, to: { z: 't', col: 1 } }).ok, false);
  // non-sequential "run"
  p.tableau[1] = [{ r: 9, s: 0, o: 'A', up: true }, { r: 5, s: 1, o: 'A', up: true }];
  p.tableau[2] = [{ r: 10, s: 1, o: 'A', up: true }];
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 1, idx: 0 }, to: { z: 't', col: 2 } }).ok, false);
});

t('only single cards go to foundations', () => {
  const st = Game.newGame(3, 1);
  st.foundations[0] = [{ r: 1, s: 0, o: 'A', up: true }];
  st.players.A.tableau[0] = [{ r: 3, s: 0, o: 'A', up: true }, { r: 2, s: 1, o: 'A', up: true }];
  const r = Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 0, idx: 0 }, to: { z: 'f', p: 0 } });
  assert.strictEqual(r.ok, false);
});

t('foundationFor finds a fitting pile', () => {
  const st = Game.newGame(3, 1);
  st.foundations[2] = [{ r: 1, s: 1, o: 'A', up: true }];
  assert.strictEqual(Game.foundationFor(st, { r: 2, s: 1, o: 'B', up: true }), 2);
  assert.strictEqual(Game.foundationFor(st, { r: 1, s: 3, o: 'B', up: true }), 0); // any empty pile takes an ace
  assert.strictEqual(Game.foundationFor(st, { r: 5, s: 2, o: 'B', up: true }), -1);
});

t('both players stuck ends the game; higher foundation count wins', () => {
  const st = Game.newGame(4, 1);
  st.foundations[0] = [{ r: 1, s: 0, o: 'A', up: true }, { r: 2, s: 0, o: 'B', up: true }, { r: 3, s: 0, o: 'B', up: true }];
  Game.applyMove(st, 'A', { t: 'stuck', val: true });
  assert.strictEqual(st.ended, false);
  Game.applyMove(st, 'B', { t: 'stuck', val: true });
  assert.strictEqual(st.ended, true);
  assert.strictEqual(st.endReason, 'stuck');
  assert.strictEqual(st.winner, 'B');
});

t('a successful move clears your own stuck flag', () => {
  const st = Game.newGame(4, 1);
  Game.applyMove(st, 'A', { t: 'stuck', val: true });
  assert.strictEqual(st.stuck.A, true);
  Game.applyMove(st, 'A', { t: 'draw' });
  assert.strictEqual(st.stuck.A, false);
});

t('playing your last card wins instantly', () => {
  const st = Game.newGame(4, 1);
  const p = st.players.A;
  p.stock = []; p.waste = [];
  p.tableau = [[{ r: 2, s: 0, o: 'A', up: true }], [], [], [], [], [], []];
  st.foundations[0] = [{ r: 1, s: 0, o: 'B', up: true }];
  const r = Game.applyMove(st, 'A', { t: 'move', from: { z: 't', col: 0, idx: 0 }, to: { z: 'f', p: 0 } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(st.ended, true);
  assert.strictEqual(st.winner, 'A');
  assert.strictEqual(st.endReason, 'out');
});

t('no moves accepted after the game ends', () => {
  const st = Game.newGame(4, 1);
  st.ended = true;
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'draw' }).ok, false);
});

t('pause freezes both players', () => {
  const st = Game.newGame(6, 1);
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'pause', val: true }).ok, true);
  assert.strictEqual(st.paused, 'A');
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'draw' }).ok, false, 'pauser cannot play either');
  assert.strictEqual(Game.applyMove(st, 'B', { t: 'draw' }).ok, false, 'other player cannot play');
  assert.strictEqual(Game.applyMove(st, 'B', { t: 'stuck', val: true }).ok, false, 'stuck is blocked too');
});

t('only the pauser can resume; play works again after', () => {
  const st = Game.newGame(6, 1);
  Game.applyMove(st, 'B', { t: 'pause', val: true });
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'pause', val: false }).ok, false, 'A cannot resume B\'s pause');
  assert.strictEqual(Game.applyMove(st, 'B', { t: 'pause', val: false }).ok, true);
  assert.strictEqual(st.paused, null);
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'draw' }).ok, true);
});

t('cannot double-pause, resume when not paused, or pause a finished game', () => {
  const st = Game.newGame(6, 1);
  assert.strictEqual(Game.applyMove(st, 'A', { t: 'pause', val: false }).ok, false, 'not paused yet');
  Game.applyMove(st, 'A', { t: 'pause', val: true });
  assert.strictEqual(Game.applyMove(st, 'B', { t: 'pause', val: true }).ok, false, 'already paused');
  const st2 = Game.newGame(6, 1);
  st2.ended = true;
  assert.strictEqual(Game.applyMove(st2, 'A', { t: 'pause', val: true }).ok, false);
});

console.log(`\n${passed} tests passed`);
