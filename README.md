# Rabbit in the Hat

A Commander Night table app for a touchscreen laptop lying in the middle of the table.

- **Life table for 3–8 players.** Each panel faces the player's seat (top row upside down, end seats sideways). Tap the left half for −1, the right half for +1, hold to run fast.
- **Commander damage, poison, energy, experience, monarch.** Commander damage also comes off life. Lethal amounts (0 life, 10 poison, 21 from one commander) ask "out?" and who did it.
- **Turns.** Pull the first player out of the hat, pass with the hub button or the player's own **Done** button. Turn clock, game clock, optional turn limit, pause, undo.
- **Roster & decks.** Regulars and their commanders, with art and color identity from Scryfall.
- **Night stats.** Wins, win %, knockouts, average turn time, deck records, game history.
- **Card lookup.** Any card's image and Oracle text from Scryfall.

**Table laptop install:** see [INSTALL.md](INSTALL.md): one GitHub release download, no Node needed.

## Run

```
npm install
npm start
```

F11 toggles full screen. Data lives in `%APPDATA%\rabbit-in-the-hat` (`roster.json`, `games.json`, `current.json`, `settings.json`).

## Build a copy for the laptop

```
npm run pack
```

Makes `dist\Rabbit in the Hat-win32-x64\Rabbit in the Hat.exe`; copy that folder to the laptop.

## Voice commands

At the table, say "Rabbit" or "Robot" and a command ("Rabbit, Logan loses five", "Robot, hit Ash for six"), or hold a finger on the rabbit and just say it. The
full list is under Menu > Voice commands; 🎤 turns the microphone on and off. It works offline and nothing is recorded.
Running from source needs `npm run voice` once to fetch the speech engine. Details: [docs/voice.md](docs/voice.md).

## Mascot

The mascot shows on the home screen, in the middle of the table, on the first-player / winner screens and on
empty lists. It is a live WebGL rig (`renderer/mascot.js`) built from layers cut out of the approved master
art: it breathes, blinks, floats its five cards, plays an entrance, and every 20–45 s does a glare, card trick,
card orbit or hellfire surge. At the table it reacts to the game: the active player's colors glow, a knockout
makes it reap, a win sets off an orbit and a surge. It flinches at damage, shimmers at life gain, leans toward
whoever's turn it is, and gets a heartbeat when someone is close to dying. Tap a card to spin it, the hat to thump
it, or the rabbit itself: keep poking and it gets angrier until it erupts. Each player's board has its own animated
summoning circle, embers and flames, flashes when it changes, and beats red at 10 life or less. See [docs/mascot.md](docs/mascot.md) for the layers, the art still missing, and how to add moves.

- Running from source, **Ctrl+Shift+M** opens a dev panel: play any move, replay the entrance, frame stats,
  and switch motion between auto / full / gentle / still (saved in settings).
- The mascot runs full motion by default, even with Windows "Animation effects" off. `auto` in the dev panel
  makes it follow that setting instead (gentle: breathing, blinks and card float only).
- A finished video still wins: drop `mascot.webm` or `mascot.mp4` into `assets/` and it plays instead of the rig.

## Other scripts

- `npm run icon` redraws `assets/icon.png` / `icon.ico` from `assets/mascot.webp`.
- Quiet test launch: set `RABBIT_USERDATA` (separate data folder) and `RABBIT_TEST_BOUNDS=x,y,w,h` (opens there without taking focus).
