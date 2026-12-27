# @muniplay agent prototype

Plays charts through the real judge without a browser, for AI players and batch tests.

- `src/headless.ts`: `Environment` with `reset(seed)`, `step({ ground, air })`, a look-ahead window of chart ticks, judgement feedback and replay export. `ground` is the 32-zone slider, `air` the six beams.
- `src/human.ts`: `Human`, a baseline player with reaction time, hand speed, timing error, lapses and fatigue. Its numbers are starting assumptions, not fitted to real players.
- `cli.mjs`: `run`, `bench` and `jsonl` (one JSON request per line, see `example.py`).

Actions are sampled on a fixed 60 or 120 Hz grid that starts at frame -120. Replays must be stepped at their recorded frames; stepping them on whole frames can change the score.

```sh
npx tsc -b packages/agent
node packages/agent/check.mjs
node packages/agent/cli.mjs run <chart.c2s> 42 120
```
