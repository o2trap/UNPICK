# Tempo detector evaluation

`src/lib/audio/tempo.ts` is tuned and checked against real music with human annotations:
GTZAN (1000 x 30 s clips, 10 genres, 22.05 kHz mono) with the
[TempoBeatDownbeat](https://github.com/TempoBeatDownbeat/gtzan_tempo_beat) tempo, beat and
downbeat annotations. Nothing here ships with the app.

```bash
bash scripts/tempo/get-data.sh          # ~1.2 GB into scripts/tempo/.data (git-ignored)
node scripts/tempo/eval.mjs app test    # score the app's detector on the held-out clips
node scripts/tempo/eval.mjs app dev --offsets=0,5,13,26,50   # averaged over shifted copies (tune on this)
```

- `dev` = even-numbered clips: every constant was chosen here.
- `test` = odd-numbered clips: held out, only used to confirm.
- `eval.mjs <file.ts>` scores any file with the same `detectTempo` export (for experiments).
- `--offsets=<ms,...>` runs every clip once per offset with that much silence prepended (the
  grid is shifted back before scoring) and averages the metrics; `unstable` counts clip-offset
  pairs whose BPM differs by more than 4% from the first offset. GTZAN's exact sample alignment
  flatters the detector by 1-2 points of Acc1: real files arrive shifted by a decoder delay or
  leading silence, which moves the audio against the 11.6 ms analysis frames, and near-tie octave
  and meter decisions can flip. Use the offset average for tuning decisions.
- jazz.00054 is a corrupt file and is skipped (998 clips).

Metrics: **Acc1** BPM within 4% of the annotation; **Acc2** also counting x2, x1/2, x3, x1/3;
**BeatF** / **DownF** F-measure (+-70 ms, after the first 5 s) of the grid's beats / downbeats;
**none** = clips with no tempo returned (counted as wrong).

## Results (December 2026 rewrite)

| detector | split | Acc1 | Acc2 | BeatF | DownF | none |
|---|---|---|---|---|---|---|
| previous | dev | .713 | .896 | .735 | .373 | 19 |
| **current** | dev | **.793** | **.940** | **.844** | **.671** | 0 |
| previous | test | .704 | .880 | .724 | .340 | 18 |
| **current** | test | **.758** | **.938** | **.831** | **.580** | 0 |

Averaged over offsets of 0/5/13/26/50 ms (`--offsets=0,5,13,26,50`; unstable = of 2000 / 2000
shifted clip copies, the BPM changed by more than 4% from the unshifted clip):

| detector | split | Acc1 | Acc2 | BeatF | DownF | none | unstable |
|---|---|---|---|---|---|---|---|
| previous | dev | .712 | .892 | .729 | .366 | 19 | 106 |
| **current** | dev | **.775** | **.939** | **.829** | **.646** | 0 | 158 |
| previous | test | .702 | .884 | .725 | .348 | 18 | 127 |
| **current** | test | **.750** | **.939** | **.824** | **.581** | 0 | 196 |

The current detector's octave and meter decisions flip under small shifts more often than the
previous one's (its fitted octave score has steeper terms), though it is more accurate at every
offset. Averaging the octave features over +-half a frame cut the flips from 171 / 222 to
158 / 196; refitting the octave weights on shifted copies did not help (in-sample, 1912 -> 1926
of 2490 dev decisions).

Held-out per genre (Acc1 / BeatF / DownF, unshifted, as of commit 180a0e7), previous -> current:

| genre | previous | current |
|---|---|---|
| blues | .80 / .62 / .13 | .80 / .80 / .38 |
| classical | .32 / .32 / .14 | .34 / .50 / .27 |
| country | .66 / .83 / .48 | .80 / .89 / .77 |
| disco | .90 / .88 / .33 | .88 / .94 / .73 |
| hiphop | .94 / .85 / .56 | .96 / .98 / .73 |
| jazz | .48 / .49 / .13 | .56 / .66 / .35 |
| metal | .66 / .76 / .36 | .76 / .83 / .53 |
| pop | .74 / .87 / .60 | .84 / .91 / .77 |
| reggae | .76 / .84 / .31 | .76 / .89 / .59 |
| rock | .78 / .78 / .37 | .86 / .92 / .67 |

Paired on the held-out clips, the tempo is fixed on 50 clips and broken on 24 (sign test p = .003).
About half of the dev gain in Acc1 holds on test (the octave weights were fitted on dev); the
beat and downbeat gains mostly hold. Speed: ~2x the previous detector, about 70 ms per 30 s clip
(4 workers on 4 shared cores); a 10-minute song takes about 1.3 s.

## Beat map (beat-following metronome)

A live band drifts (Metallica "Fuel": 106-108 BPM per 15 s, up to ~0.4 beat off any constant
grid over 4.5 minutes), so the detector can also return a beat map (`BeatGrid.beats`): beat times
from a phase-and-slope Viterbi lane on the tracking envelope, refined to the onset peaks and
smoothed over +-8 beats. It is returned only when it strays more than 30 ms from a straight line
lands on more onset energy than the constant grid, and agrees with the DP tracker's beats on at
least 25% of its beats (a lane that settled on the off-beats for the whole clip is another phase,
not drift: GTZAN blues.00088 and country.00039 lost .7-.9 BeatF without this); steady music keeps
the constant grid. No clip loses more than .3 BeatF against the constant grid on dev (0 of 498)
or with offsets; 3 of 500 do on test unshifted (blues.00055, blues.00041, classical.00089:
the map slips at one end).
`eval.mjs` scores the map's beats when there is one (`mapped` = clips with a map). The BPM is
still the constant grid's, so Acc1 / Acc2 / unstable are unchanged.

| split | BeatF | DownF | mapped |
|---|---|---|---|
| dev | .844 -> **.866** | .671 -> **.684** | 209 / 498 |
| test | .831 -> **.851** | .580 -> **.588** | 212 / 500 |
| dev, offsets 0/5/13/26/50 | .829 -> **.851** | .646 -> **.657** | 214 |
| test, offsets 0/5/13/26/50 | .824 -> **.843** | .581 -> **.591** | 211 |

Held out per genre (BeatF / DownF, unshifted), constant grid -> with beat map:

| genre | constant | beat map |
|---|---|---|
| blues | .80 / .38 | .83 / .40 |
| classical | .50 / .27 | .53 / .29 |
| country | .88 / .75 | .89 / .76 |
| disco | .94 / .73 | .94 / .73 |
| hiphop | .98 / .73 | .98 / .73 |
| jazz | .66 / .35 | .72 / .36 |
| metal | .83 / .55 | .89 / .55 |
| pop | .91 / .77 | .91 / .77 |
| reggae | .89 / .59 | .89 / .59 |
| rock | .92 / .69 | .94 / .70 |

Known weak spots: swing jazz with only ride and walking bass (downbeat), drum & bass with tempo
drift (sometimes halved), four-on-the-floor below ~80 BPM (doubled), very noisy recordings
(no tempo, or a low-confidence one). The UI's ½×/2×, tap tempo, 3/4 / 4/4 and downbeat buttons
correct these.
