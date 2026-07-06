# Double Solitaire

A two-player, real-time Double Solitaire (a.k.a. Double Klondike) you can play on
two phones anywhere in the world. Pure static site — no backend, no accounts,
free to host on GitHub Pages.

## How multiplayer works

The game connects your two phones **directly to each other** with WebRTC
([PeerJS](https://peerjs.com), vendored in `vendor/`). A free public broker
(PeerJS Cloud) is used only for the initial handshake — after that, moves travel
phone-to-phone. That's why this can live on GitHub Pages, which can't run
servers.

NAT traversal is STUN-only (Google + Cloudflare). That connects the vast
majority of home/wifi networks; if both phones sit behind strict carrier NATs
you'd need a TURN relay — there is a commented slot for TURN credentials in
`app.js` (free tiers: metered.ca, expressturn.com). The formerly-used free
`openrelay.metered.ca` relay was shut down.

- The person who taps **Create game** is the host; their phone is the referee
  (it validates every move, so the two screens can't disagree).
- The other player joins with a 4-letter code or by tapping the invite link.
- If someone's connection drops (screen lock, elevator, …), the host keeps the
  game alive and the guest can rejoin with the same code.

## Rules

- You each play your own Klondike deal (your own 52-card deck).
- The **8 foundation piles in the middle are shared** — either player may play
  an Ace there and build it up by suit. Each card you place scores for you.
- **No turns.** It's a race — play as fast as you can.
- Your own board follows normal Klondike rules: build down in alternating
  colors, only Kings on empty columns, tap the stock to draw (1 or 3, host's
  choice at game creation), stock recycles when empty.
- Play out all 52 of your cards → instant win. If you're both hopelessly stuck,
  each taps **I'm stuck** — most cards on the foundations wins.
- **⏸ Pause** freezes the game for *both* players (the referee rejects every
  move while paused). Only the player who paused can resume.

## Controls (phone)

- **Tap a card** to pick it up (it highlights), **tap where it goes** to move it.
- **Tap a picked-up card again** (i.e. double-tap) to send it to a foundation
  automatically.
- Tap the deck to draw. Your friend's board updates live in the panel below yours.
- Moves animate — cards flip over when drawn/revealed and glide to where they
  land (on your friend's mini board too, so you can see what she just did).
  Honors `prefers-reduced-motion`.

## Deploy to GitHub Pages

From this folder:

```bash
git init
git add -A
git commit -m "Double Solitaire"
```

Then either use the GitHub CLI:

```bash
gh repo create double-solitaire --public --source=. --push
```

…or create an empty repo named `double-solitaire` on github.com and:

```bash
git remote add origin https://github.com/<your-username>/double-solitaire.git
git branch -M main
git push -u origin main
```

Finally: repo **Settings → Pages → Deploy from a branch → main / (root) → Save**.
A minute later the game is live at
`https://<your-username>.github.io/double-solitaire/`.

## Run locally

Any static server works:

```bash
npx http-server -p 5173 .
```

Then open `http://localhost:5173`.

- `npm test` equivalent: `node tests/game.test.js` (rules engine unit tests).
- `?hotseat=1` — practice mode, control both hands on one screen.
- `?seed=42` — deterministic deal (testing).
- `?join=CODE&name=X&auto=1` — auto-join a game (testing).

## Troubleshooting

- **"Can't reach the matchmaking server"** — the PeerJS Cloud broker is
  unreachable; check the internet connection and reload.
- **Stuck on "Connecting…"** — the broker found the game but the phones can't
  reach each other (strict NAT, usually mobile data). Try putting both phones
  on Wi-Fi, or switch one between Wi-Fi and cellular. If it never works on
  your networks, add TURN credentials in `app.js` (see above).
- Both players just need the page URL — no install, works in Safari/Chrome.
