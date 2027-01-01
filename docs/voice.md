# Voice commands

Say "Rabbit" or "Robot" and a command, or hold a finger on the table rabbit and just say the command. Everything runs on the
laptop: no internet, no account. Audio is never saved or sent; only the last second is kept in memory.

## Files

| File | What it does |
|---|---|
| `renderer/voice/commands.js` | Names, the phrases to listen for, and turning heard words into a command. No page code; tested by `npm test`. |
| `renderer/voice/voice.js` | Mic, engine worker, wake word, hold-to-talk. |
| `renderer/voice/mic-worklet.js` | Cuts mic audio into 128 ms blocks at 16 kHz. |
| `renderer/app.js`, "voice commands" | Carries out a command, the heard strip, mic button, help. |
| `renderer/voice/engine.js`, `assets/voice/*` | Not in git. `npm run voice` downloads them: the vosk-browser 0.0.8 worker and the vosk small US English 0.15 model, both Apache 2.0. `npm run release` runs it too. |

## Adding a way to say something

Add a line to `PATTERNS` in `commands.js`. Both the list of words to listen for and the parser are made from it. `npm test`
checks that the engine knows every word. Each new word is one more thing chatter can be mistaken for, so rerun a noise test.

## Two recognizers

The full one knows every phrasing but gets lost sooner in a noisy room. The core one knows only the plainest sentences
(`CORE`) and holds up better. Both hear the same audio; a complete command from the full one wins, else the core one's is used.

## Rules that keep it from doing the wrong thing

- The engine only listens for our phrases (`grammar()`), so chatter gets squeezed into the nearest known words. The parser
  expects that: it takes the longest command right after "rabbit" and ignores what follows, unless the next word would
  change its meaning ("takes seven... commander").
- A name or number heard with under 0.6 confidence counts as unknown. Other words need 0.35, because near-twins ("loses",
  "lost") share the engine's confidence between them.
- "Undo" with anything after it has to be "undo that", because "the rabbit on the..." sounds the same. Pause and resume need "the game".
- A knockout only opens the question; someone has to tap. Ending a game is not a voice command.
- A command is taken once it has not changed for 0.65 s, so a room that never goes quiet does not hold it up.
- Each voice command is one undo step, and the strip that reports it undoes it with a tap.

## Microphone

`settings.mic` holds the chosen one as `{ id, label }`, or null for the Windows default. It is found by id, then by name. If
it is not connected the default is used, and the chosen one is picked up again when it comes back.

## Names

A player is called by their voice name if set (Roster > Edit), else their name. Words the engine does not know are swapped
for the closest-sounding one it does. "Seat one", "seat two"... always work, clockwise from the far left. Two players with
the same name can only be called by seat.

- "Logan gets five" does nothing: it could mean life or damage. "Gets five life" and "gets five damage" both work.
- When the amount is clear but not the player ("minus five", "I take three", an unclear name) the table asks, and a tap on a
  player's panel answers.

## Measured (2027-01-01, synthetic voices with a simulated echoey room)

32 commands, half of them in newer phrasings, with people talking in the background. Correct: quiet 32, 15 dB below
the speaker 27, 10 dB 21, 5 dB 11. No wrong action in any of them. About 5 minutes of table talk, much of it about rabbits
and damage, changed nothing by itself; once it brought up the "who?" question.

Listening uses about 0.3 of one core on the dev PC. Not tested: real people, the laptop's own microphone, a real table.

## Testing without a microphone

Run with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<16 kHz mono wav>%noloop`.
