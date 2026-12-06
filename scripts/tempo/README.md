# Tempo detector evaluation

`src/lib/audio/tempo.ts` is tuned and checked against real music with human annotations:
GTZAN (1000 x 30 s clips, 10 genres, 22.05 kHz mono) with the
[TempoBeatDownbeat](https://github.com/TempoBeatDownbeat/gtzan_tempo_beat) tempo, beat and
downbeat annotations. Nothing here ships with the app.

```bash
bash scripts/tempo/get-data.sh          # ~1.2 GB into scripts/tempo/.data (git-ignored)
node scripts/tempo/eval.mjs app test    # score the app's detector on the held-out clips
```

- `dev` = even-numbered clips: every constant was chosen here.
- `test` = odd-numbered clips: held out, only used to confirm.
- `eval.mjs <file.ts>` scores any file with the same `detectTempo` export (for experiments).
- jazz.00054 is a corrupt file and is skipped (998 clips).

Metrics: **Acc1** BPM within 4% of the annotation; **Acc2** also counting x2, x1/2, x3, x1/3;
**BeatF** / **DownF** F-measure (+-70 ms, after the first 5 s) of the grid's beats / downbeats;
**none** = clips with no tempo returned (counted as wrong).

## Results (December 2026 rewrite)

| detector | split | Acc1 | Acc2 | BeatF | DownF | none |
|---|---|---|---|---|---|---|
| previous | dev | .713 | .896 | .735 | .373 | 19 |
| **current** | dev | **.791** | **.940** | **.842** | **.672** | 0 |
| previous | test | .704 | .880 | .724 | .340 | 18 |
| **current** | test | **.756** | **.940** | **.832** | **.580** | 0 |

Held-out per genre (Acc1 / BeatF / DownF), previous -> current:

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

Known weak spots: swing jazz with only ride and walking bass (downbeat), drum & bass with tempo
drift (sometimes halved), four-on-the-floor below ~80 BPM (doubled), very noisy recordings
(no tempo, or a low-confidence one). The UI's ½×/2×, tap tempo, 3/4 / 4/4 and downbeat buttons
correct these.
