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
| **current** | dev | **.799** | **.940** | **.843** | **.672** | 0 |
| previous | test | .704 | .880 | .724 | .340 | 18 |
| **current** | test | **.760** | **.938** | **.829** | **.576** | 0 |

Averaged over offsets of 0/5/13/26/50 ms (`--offsets=0,5,13,26,50`; unstable = of 2000 / 2000
shifted clip copies, the BPM changed by more than 4% from the unshifted clip):

| detector | split | Acc1 | Acc2 | BeatF | DownF | none | unstable |
|---|---|---|---|---|---|---|---|
| previous | dev | .712 | .892 | .729 | .366 | 19 | 106 |
| **current** | dev | **.781** | **.939** | **.830** | **.647** | 0 | 133 |
| previous | test | .702 | .884 | .725 | .348 | 18 | 127 |
| **current** | test | **.754** | **.940** | **.823** | **.580** | 0 | 165 |

The current detector's octave and meter decisions flip under small shifts more often than the
previous one's (its fitted octave score has steeper terms), though it is more accurate at every
offset. Averaging the octave features over +-half a frame cut the flips from 171 / 222 to
158 / 196, and not applying the off-beat knee when the kick is alike on every beat (below) to
133 / 165; refitting the octave weights on shifted copies did not help (in-sample, 1912 -> 1926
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

Rock (December 2026 follow-up): almost every rock error is an octave error. Driving 8th-note rock
at 100-110 BPM (guitar, bass and hats on the off-beats as loud as the beats) was doubled by the
octave score's off-beat knee, which was fitted for click tracks and 16th-note grooves; the knee is
now not applied when the kick is alike on every beat. Rock Acc1 dev .84 -> .86, held out .86 -> .88
(offset-averaged .848 -> .860 and .860 -> .868); the cost is a few fast songs (184-220 BPM) now
halved. Slow and half-time rock (annotated below ~85 BPM, 8 of the 14 such GTZAN rock clips) still
often comes out at double tempo: there the octave features sit on a near-tie, and no reweighting,
prior change or percussive-only (HPSS) version of the kick/snare features tried fixed it without
losing other genres. The ½× button and the lowered confidence (octave doubt) cover those.

Known weak spots: swing jazz with only ride and walking bass (downbeat), drum & bass with tempo
drift (sometimes halved), four-on-the-floor below ~80 BPM (doubled), very noisy recordings
(no tempo, or a low-confidence one). The UI's ½×/2×, tap tempo, 3/4 / 4/4 and downbeat buttons
correct these.
