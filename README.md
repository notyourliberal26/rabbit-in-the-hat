# Rabbit in the Hat

A Commander Night table app for a touchscreen laptop lying in the middle of the table.

- **Life table for 3–8 players.** Each panel faces the player's seat (top row upside down, end seats sideways). Tap the left half for −1, the right half for +1, hold to run fast.
- **Commander damage, poison, energy, experience, monarch.** Commander damage also comes off life. Lethal amounts (0 life, 10 poison, 21 from one commander) ask "out?" and who did it.
- **Turns.** Pull the first player out of the hat, pass with the hub button or the player's own **Done** button. Turn clock, game clock, optional turn limit, pause, undo.
- **Roster & decks.** Regulars and their commanders, with art and color identity from Scryfall.
- **Night stats.** Wins, win %, knockouts, average turn time, deck records, game history.
- **Card lookup.** Any card's image and Oracle text from Scryfall.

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

## Mascot

The mascot shows on the home screen, in the middle of the table and on the first-player / winner screens.
Drop an animated version into `assets/` and it is used instead of the still `mascot.webp`, first match wins:
`mascot.webm`, `mascot.mp4`, `mascot.gif`, `mascot-animated.webp`. Videos loop muted. A transparent or black
background works best. Then run `npm run icon` only if the still image changes.

## Other scripts

- `npm run icon` redraws `assets/icon.png` / `icon.ico` from `assets/mascot.webp`.
- Quiet test launch: set `RABBIT_USERDATA` (separate data folder) and `RABBIT_TEST_BOUNDS=x,y,w,h` (opens there without taking focus).
