# Studio page (/) overrides

> Overrides MASTER.md for the studio. Order follows the work: song, parts, separate, listen, practise, export.

## Empty state (before import): no centred hero, no feature cards

**1280** (12 columns):
- Columns 1-7: dropzone = a `--well`, min-h 360, 1px control-edge solid border with four corner registration
  ticks in `#75736A` (no dashed rounded box). Inside, left-aligned: engraved "INPUT" caption top-left, "Load a
  song" (Archivo 24/700), mono "MP3 · WAV · FLAC, up to 30 min", a `light` key "Browse files", and "or drop it
  here". Hidden `input[type=file]` stays. Drag-over: border becomes 2px orange, fill `--signal-wash`, instant.
- Columns 8-12: mono "01" folio, H1 "Take a part out. Play it yourself.", 2-line blurb, then a numbered "Signal
  path" list: 01 Load, 02 Pick parts, 03 Separate, 04 Play along or export. Mono numbers, hairline rules, no
  icons.
- Below, full width: rear-panel spec strip, mono 12px muted: "Runs in Chrome, Edge, Safari 17+ · Models about
  90 MB each, kept after first use · Uploads: none".
- `PRIVACY_STATEMENT` as plain muted text below the H1 blurb.

**375:** H1, blurb, privacy line, dropzone full width (min-h 220, whole area a tap target, Browse key full
width 48px), signal path list, spec strip wrapping.

## Imported state

1. **01 SONG** strip (12 cols, `aria-labelledby="song-title"`): title Archivo 20/700 truncating, Replace /
   Clear as text keys right. FileInformation `dl` (first dl on the page) as one row of mono key/values:
   "WAV · 44.1 kHz · stereo · 3:45 · 38.2 MB", then "Imported, not uploaded" with an ok LED. At 375 the dl
   becomes a 2-column grid.
2. **02 PARTS**: six `role=checkbox` keys (aria-label "Remove drums" etc.). Each key: LED top-left (off
   `#3A3934`, armed orange), engraved name (DRUMS), mono size badge ("90 MB" / "cached" in ok green / included
   state for guitar+piano when Other is selected), quality note 12px muted ("Note: expect some bleed").
   Armed: raised face, 2px orange top edge, lit LED (colour + edge + aria-checked). No instrument icons, no check
   circles. Select all / Clear as text keys in the header.
   - 1280: 6-across row in cols 1-9; CTA in cols 10-12 at the key-row height.
   - 375: 2x3 grid, keys min-h 64; CTA underneath full width, 52px.
   - **Removal** sub-section under the keys: Separation | Output | Export processing, divided by vertical
     hairlines with engraved sub-labels (stacked with horizontal hairlines at 375). Quality radios are a
     segmented selector; sliders are fader caps with mono values.
3. **CTA**: rectangular `signal` key, `#121211` text, uppercase strings unchanged. Disabled "SELECT
   INSTRUMENTS" uses the disabled key style. While running it becomes an outline "CANCEL". No gradient, glow
   or icon.
4. **Progress** (inline under the CTA while running): mono stage line ("Separating drums · 1:12 remaining",
   MB counts while downloading) above the 40-segment LED meter. Background-tab note as an inline NOTE line
   with a small orange square marker.
5. **03 PLAYER** (12 cols): waveform well 160px (1280) / 112px (375). Ruler on top: mono 10px bar numbers and
   beat ticks once BPM is known. Transport: 48px (56px at 375) `light` play key, dark glyph, radius 4; stop
   key; loop key whose LED lights when on; timecode mono 20px "01:23.4 / 03:45.0". MONITOR = 3-position
   segmented selector (Original / Drumless / Drums only, radio names unchanged), then A/B and volume fader.
   Keyboard hints as `<kbd>` chips in the module header, md+ only (Space play, ← → seek, 1 2 3 source, B A/B,
   L loop, M mute, C click). Shortcuts keep working at every size.
6. **04 TEMPO** (cols 1-7 at 1280; `role=group` "Tempo and metronome"): BPM readout well, mono 48 (40 at
   375) "110.0" + engraved "BPM", "Detected" + confidence word ("steady", "drifts"). Beat lamps: 3 or 4
   squares 14px, downbeat orange, others light grey, current beat number shown for reduced motion. Controls:
   Metronome switch (aria-label "Metronome", ON/OFF micro-label), click volume fader, mono BPM input,
   ½× / 2× keys, a 56px TAP key, downbeat ◀ ▶, METER 3/4 | 4/4 segmented, CLICKS FOLLOW select.
7. **05 EXPORT** (cols 8-12 at 1280): `#exp-source`, `#exp-format` (option labels unchanged), MP3 bitrate,
   "Include metronome" switch. Filename preview in a mono well ("song-drumless-click.wav"). Download is a
   `light` key (`#ECE8DF`, dark text), name matches `/^Download/`, never orange so it never competes with the
   CTA.

**375:** modules stack in the order above, full width, 16px padding, all keys 44px+.

## Mobile mini-transport (375 only, after a separated or imported track is playable)

A 64px solid `#1A1A18` bar fixed to the bottom with a 1px top border and `safe-area-inset-bottom` padding:
play/pause (light key), timecode (mono), BPM, metronome toggle. Lets a drummer with sticks start and stop
without scrolling back. Add matching `padding-bottom` to `main` and `scroll-padding-bottom` so focused
controls are never hidden behind it (focus-not-obscured). Hidden from md up with `md:hidden` (display:none,
so it leaves the accessibility tree on desktop). It only mirrors existing player/metronome state. Its buttons
get distinct accessible names ("Play or pause (bottom bar)", "Metronome on or off (bottom bar)") and no ids,
so e2e role queries for the main controls never match twice. Check any mobile-viewport e2e project before
merging.
