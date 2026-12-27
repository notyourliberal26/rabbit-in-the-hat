# Voice commands

Say "Rabbit" and a command, or hold a finger on the table rabbit and just say the command. Everything runs on the
laptop: no internet, no account. Audio is never saved or sent; only the last second is kept in memory.

## Files

| File | What it does |
|---|---|
| `renderer/voice/commands.js` | Names, the phrases to listen for, and turning heard words into a command. No page code; tested by `npm test`. |
| `renderer/voice/voice.js` | Mic, engine worker, wake word, hold-to-talk. |
| `renderer/voice/mic-worklet.js` | Cuts mic audio into 128 ms blocks at 16 kHz. |
| `renderer/app.js`, "voice commands" | Carries out a command, the heard strip, mic button, help. |
| `renderer/voice/engine.js`, `assets/voice/*` | Not in git. `npm run voice` downloads them: the vosk-browser 0.0.8 worker and the vosk small US English 0.15 model, both Apache 2.0. `npm run release` runs it too. |

## Rules that keep it from doing the wrong thing

- The engine only listens for our phrases (`grammar()`), so chatter gets squeezed into the nearest known words. The parser
  expects that: it takes the longest command right after "rabbit" and ignores what follows, unless the next word would
  change its meaning ("takes seven... commander").
- A word heard with under 0.7 confidence counts as unknown and blocks the command.
- "Undo" right after the wake word has to be "undo that", because "the rabbit on the..." sounds the same. Pause and resume need "the game".
- A knockout only opens the question; someone has to tap. Ending a game is not a voice command.
- A command is taken once it has not changed for 0.65 s, so a room that never goes quiet does not hold it up.
- Each voice command is one undo step, and the strip that reports it undoes it with a tap.

## Names

A player is called by their voice name if set (Roster > Edit), else their name. Words the engine does not know are swapped
for the closest-sounding one it does. "Seat one", "seat two"... always work, clockwise from the far left. Two players with
the same name can only be called by seat.

## Measured (2026-12-27, synthetic voices with a simulated echoey room)

Correct commands out of 16, with people talking in the background: quiet 16, 15 dB below the speaker 15, 10 dB 12, 5 dB 7,
equally loud 0. No wrong action in any of them; what it misses it ignores. About 6 minutes of table talk, several lines of
it about rabbits, triggered nothing. The engine uses roughly a tenth of one core on the dev PC.

Not tested yet: real people, the laptop's own microphone, a real table.

## Testing without a microphone

Run with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<16 kHz mono wav>%noloop`.
