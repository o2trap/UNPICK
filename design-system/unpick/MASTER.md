# unpick design system (MASTER)

> When building a page, check `design-system/unpick/pages/<page>.md` first. Its rules override this file.
> Otherwise follow this file exactly. Replaces `design-system/drumless/MASTER.md` (including its purple
> "PROJECT OVERRIDES" pin, which is void).

**Project:** unpick (formerly DRUMLESS). In-browser instrument removal (HTDemucs ONNX), tempo/beat detection,
metronome, WAV/MP3 export, PWA.
**Direction:** "Rack unit + operator's manual". The studio page is a warm-charcoal piece of studio gear
(inset screens, milled keys, LEDs, engraved labels). The content pages are its printed manual.
**Dials:** variance 4, density 7, motion 2.
**Source:** ui-ux-pro-max `search.py --design-system --persist` (raw output was Dark Mode OLED, Inter, indigo
#1E1B4B/#4338CA + green, and was replaced). Kept from the skill: App Shell pattern (no marketing hero,
optimise for scan speed, keyboard and density), Dark Mode a11y checklist, Minimalism/Swiss rules (single
accent, no gradients, sharp or no shadows), Podcast palette idea "dark audio + warm accent", Dashboard Data
sans+mono split, nextjs stack (next/font, variable fonts), shadcn stack (semantic CSS variables via
`@theme inline`, never hardcode palette colours in components), ux rules (contrast 4.5:1, 44px targets,
reduced motion, animate 1-2 elements per view max, focus-not-obscured, color-not-only, number-tabular),
pro-rules (icon size/stroke tokens, 3:1 boundaries, stable press states, 4/8 rhythm, scrim legibility).

---

## 1. Palette (dark only, `color-scheme: dark`)

No blue, purple, indigo, gradients or glows anywhere. Every neutral is warm-tinted. Contrast is WCAG 2.x
against bg / panel / raised / well.

| Token (CSS var) | Hex | Role | Contrast |
|---|---|---|---|
| `--background` | `#121211` | chassis, flat (no body gradient) | |
| `--card` / `--panel` | `#1A1A18` | module faceplate | |
| `--popover` / `--panel-raised` / `--secondary` / `--muted` | `#22221F` | key face, selected key, menus | |
| `--accent` (hover fill) | `#2A2A27` | hover step, unlit LED meter segment | |
| `--well` | `#0B0B0A` | inset screens: waveform, BPM, filename, meter, dropzone | |
| `--border` | `#3A3934` | decorative hairlines, module edges (never the only control boundary) | 1.6 |
| `--input` / `--control-edge` | `#75736A` | inputs, switch tracks, unselected keys, segmented selectors, checkbox boxes | 3.94 / 3.67 / 3.35 |
| `--foreground` | `#ECE8DF` | engraving / text | 15.33 / 14.25 / 13.04 / 16.10 |
| `--muted-foreground` | `#A3A095` | labels, secondary text | 7.16 / 6.66 / 6.09 / 7.52 |
| `--faint` | `#8A877D` | rack numbers, hints. bg/panel/well only, NEVER on raised (4.44) | 5.21 / 4.85 / 5.48 |
| `--primary` / `--signal` / `--ring` | `#FF7A1A` | the one accent | 7.19 / 6.68 / 6.11 / 7.55 |
| `--primary-foreground` / `--on-signal` | `#121211` | text on orange (7.19). Light text on orange is banned (2.13) | |
| `--signal-wash` | `#2B1C10` | optional tint behind an armed key / active segment, always paired with an orange edge | |
| `--ok` | `#8FCB6B` | LOCAL LED, "cached" | 9.75 |
| `--destructive` | `#FF6B5B` | errors, Clear; dark text when used as fill | 6.70 |

**Signal orange is used only for things that are live or armed:** armed part LED + key top edge, primary CTA
fill, playhead, loop region edges (12% fill), downbeat lamp, progress segments, active nav underline,
active segment LED, focus ring, manual section numbers. Nothing decorative.

**Waveform canvas** (read with `getComputedStyle`, no hex in TSX): `--wave-unplayed #5A5850`,
`--wave-played #ECE8DF` at 85%, `--wave-removed` orange at 55%, `--wave-beat #3A3934`, `--wave-bar #75736A`,
playhead 2px `#FF7A1A` with a small triangle cap, no glow. Loop: orange 12% fill + 1px orange edges + mono
"A" / "B" flags.

**Charts:** chart-1..5 = `#FF7A1A`, `#ECE8DF`, `#8FCB6B`, `#A3A095`, `#FF6B5B`.

**Remove:** body radial gradient; `--color-violet*`, `--color-blue*`; every `#8b5cf6 #a78bfa #3b82f6 #60a5fa
rgb(139 92 246)` (InstrumentPicker, MetronomeControls, Waveform, Logo, ProcessingPanel, icons); every
`linear-gradient`/`radial-gradient`; glow box-shadows. `themeColor`, manifest `background_color` and
`theme_color` become `#121211`.

---

## 2. Typography

Loaded with `next/font/google` in `layout.tsx` (no `<link>` / `@import`). Inter and JetBrains Mono are dropped.

```ts
Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' })
IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' })
Newsreader({ subsets: ['latin'], axes: ['opsz'], style: ['normal', 'italic'], variable: '--font-newsreader', display: 'swap' })
```

`@theme`: `--font-sans` and `--font-heading` = Archivo; `--font-mono` = IBM Plex Mono; `--font-serif` = Newsreader.

| Job | Face | Spec |
|---|---|---|
| Engraved module label | Archivo wdth 75, wght 600 | 11-12px/14, UPPERCASE, tracking 0.12em, muted. Labels only |
| UI / controls | Archivo wdth 100, 400-500 | 13/18 dense, 14/20 default |
| CTA keys | Archivo wdth 87, wght 650 | 14-15px UPPERCASE, tracking 0.06em |
| Headings | Archivo wdth 87, wght 700 | sentence case, tracking -0.01em. H1 32/36 at 375, 44/48 at 1280. H2 24/30 |
| Wordmark | Archivo wdth 112, wght 700 | lowercase, tracking -0.02em |
| Manual prose (content pages only) | Newsreader, opsz auto | 17/27, max 68ch. Italic for "Note." asides. Never for controls |
| Every value | IBM Plex Mono 400/500 | `tabular-nums slashed-zero`: timecode 20px, BPM readout 40 (375) / 48 (1280), sizes, sample rate, filenames, section numbers, kbd |

Rules: headings sentence case; uppercase only for engraved labels and CTA keys (CTAs must stay uppercase for
e2e). Every number that changes over time is mono and tabular. Keep the `.tabular` utility. Never Inter, never
Space Grotesk.

---

## 3. Spacing, radius, elevation, grid

- Base 4px. Steps 4, 8, 12, 16, 24, 32, 48, 64.
- Radius `--radius: 4px`: sm 2, md 4, lg 6. Nothing above 6px (map shadcn xl..4xl to 6px). Circles only for
  LED dots and the beat lamps may be square. No `rounded-xl`/`rounded-2xl`/`rounded-full` pills.
- No soft drop shadows. Module = background step + 1px `--border`. Keys get a milled edge:
  `inset 0 1px 0 rgba(255,255,255,.05), 0 1px 0 #000`. Wells: `inset 0 1px 2px rgba(0,0,0,.6)`.
- Container max-w 1200, 12 columns, 16px gutter. Page padding 16 (375) / 24 (1280). Module padding 16 / 20.
- Module header: 40px row = mono rack number in `--faint` ("01") + engraved label ("PARTS") + right-aligned
  actions. No header icons.
- Touch targets 44px minimum, 8px minimum gap.

---

## 4. Components (shadcn restyled through tokens; APIs and e2e roles unchanged)

- **Button** variants: `signal` (orange fill, dark text; the one primary per view), `key` (`#22221F` face,
  control-edge border, milled edge), `light` (`#ECE8DF` fill, dark text: Download, Browse files, Play),
  `outline`, `ghost`/text (Replace, Clear, Select all), `destructive` (outline coral). Height 44 default; 36
  only inside a 44px hit area on dense desktop rows. Press: `translateY(1px)` and bottom edge removed, 80ms.
  Disabled: native `disabled`/`aria-disabled`, faint text on `#22221F` with control-edge border.
- **Module** (was Panel): `<section>`, radius 6, `#1A1A18`, 1px `#3A3934`, 40px header with optional `index`
  prop ("01") + engraved h2. Inset highlight and PanelHeader icons removed.
- **Well**: `#0B0B0A`, inset shadow, radius 4.
- **LED**: 8px circle. Off `#3A3934`; on = token colour + 1px inner highlight. No halo. Always paired with text
  or `aria-checked`/`aria-pressed` (color-not-only).
- **Switch**: rectangular slide toggle 40x22, radius 3, control-edge border. Thumb 16px `#ECE8DF` square,
  radius 2. On: orange track, dark thumb. A mono "ON"/"OFF" micro-label sits beside it. Hit area 44px.
- **Slider**: 2px `#3A3934` track, orange fill to value, 12x20 `#ECE8DF` fader-cap thumb with a 1px dark centre
  line, 44px hit area, mono value readout to the right.
- **Segmented selector** (ToggleGroup, radio groups: monitor, meter, quality): joined keys, shared
  control-edge border. Active: orange LED dot + foreground text (+ optional `--signal-wash`). Inactive muted.
- **Select**: well-coloured trigger, 44px, mono values, chevron only. Popover `#22221F`, 1px border, no blur.
- **Progress**: 40-segment LED meter in a well, 2px gaps; lit orange, unlit `#2A2A27`. Keeps
  `role=progressbar` + `aria-valuenow`. No shimmer, no stripes.
- **Badge**: square corners, mono 11-12px, 1px border, no fill ("90 MB", "cached" in ok green, "Note").
- **Alert**: 1px (2px for errors) left rule in destructive or orange, mono label "ERROR" / "NOTE", plain text,
  no icon tile. Renders inside `main` so `[role=alert]` stays in main.
- **Dialog / Sheet** (InstallPrompt, mobile nav): solid `#1A1A18`, 1px border, scrim `rgba(0,0,0,.72)`, no
  `backdrop-blur`.
- **Tooltip**: `#ECE8DF` bg, `#121211` text, 12px, radius 2. Only for icon-only controls (which also have
  aria-labels).
- **Kbd** (new): Plex Mono 12px, 1px control-edge box, radius 2, padding 2x6.
- **Icons**: Lucide only for transport (play, pause, stop, repeat, volume), menu, chevrons, upload, close.
  Sizes 16/20, stroke 1.75 throughout. Decorative icons (steps, cards, panel headers, instruments, ShieldCheck,
  Sparkles) removed. Icons next to text are `aria-hidden`.

**Accessibility:** global `:focus-visible` = 2px `#FF7A1A` outline, 2px offset. Meaningful boundaries use
`#75736A` (3:1+). Skip link orange with dark text. Text 4.5:1 minimum everywhere.

---

## 5. Motion (level 2/10)

Tokens: `--dur-press 80ms`, `--dur-ui 140ms`, `--dur-panel 180ms`; easing `cubic-bezier(.2,0,0,1)`, linear for
meters. Animate only transform, opacity, color, background-color. No GSAP dependency.

Functional motion only: playhead + played fill (rAF); beat lamps (instant on, 90ms fade off, each lamp under
20x20px); meter segments step on; LED turns on with key press. Nothing else: no entrance animations, scroll
reveals, page transitions, parallax, hover lifts, scale-ups, pulses, shimmer, animated gradients.

Reduced motion: keep the global kill block. Beat lamps still change state without fade. Playhead still
updates. Menus and details open instantly. `scroll-behavior: auto`.

---

## 6. Brand

- Visible name is **unpick**, always lowercase, also in prose (avoid starting a sentence with it). Title
  default "unpick · Take a part out of any song, in your browser", template `%s · unpick`. Manifest
  `name`/`short_name` "unpick", `applicationName`/`appleWebApp.title` "unpick". Logo link aria-label
  "unpick home". pwa.ts console prefix `[unpick]`. package.json/package-lock name `unpick`.
- **Mark** (512 viewBox; also icon.svg and icon-maskable.svg): full-bleed `#121211` rect, no inner plate. Four
  bars 40 high, rx 6, at y = 156, 216, 276, 336. Bars 1, 3, 4 `#ECE8DF` at x 136-376. Bar 2 `#FF7A1A` shifted
  +56 to x 192-432 ("one thread pulled out"). All inside the maskable safe zone. Favicon 16/32: three 4px bars
  with 3px gaps, middle one orange and offset. Regenerate icon-192, icon-512, icon-maskable-512,
  apple-touch-icon (180, opaque) and favicon.ico.
- **Wordmark**: live text "unpick", Archivo wdth 112 / 700, `#ECE8DF`; the tittle of the i is a small orange
  rectangle offset slightly right (dotless ı U+0131 + positioned span, or inline SVG). Lockup: mark 20px, 8px
  gap, wordmark 18px.
- **Internal keys never renamed** (comment each: "legacy key, kept so existing users keep their cache/prefs"):
  `drumless-models-v1`, `drumless:prefs:v1`, `drumless:install-dismissed`, `drumless-shell-*`, IndexedDB names,
  model URLs/ids, manifest `id`/`start_url`/`scope`, COOP/COEP headers.
- The track names "Original" / "Drumless" / "Drums only" and the export suffix `-drumless` stay: they describe
  the result, and unit + e2e tests depend on them.

---

## 7. Copy voice

A musician who builds tools, explaining it to a bandmate. Second person, short sentences, real numbers instead
of adjectives, sentence-case headings, admits limits. Practice vocabulary: part, click, downbeat, count, play
along. Name HTDemucs in the manual; never "AI" in headings ("a separation model called HTDemucs").

- No em dashes in visible copy (use full stops, commas, colons, parentheses or a middle dot ·).
- No exclamation marks, no rhetorical questions.
- Banned words: unleash, elevate, seamless, revolutionize, effortless, magic, powerful, cutting-edge,
  state-of-the-art, studio-quality, AI-powered.
- Real numbers only: models about 90 MB each (guitar + piano share one 60 MB model), 30-minute limit, browsers
  supported, detected BPM. No fake stats, no testimonials.
- Errors give cause + fix: "This file is 41 minutes. unpick handles up to 30, so trim it first."

Samples: home H1 "Take a part out. Play it yourself." / blurb "Load a song, pick what to remove, and practise
along to what's left. It runs on this computer, so the file is never uploaded." How it works H1 "How unpick
takes a song apart". Formats H1 "What it opens, what it saves". Background-tab note "Keep this tab in front
while it works. Browsers slow down background tabs." Settings CPU line "No WebGPU here, so unpick will use the
CPU. It works, just slower."

**Literal strings kept for e2e:** `PRIVACY_STATEMENT` (starts "Your music never leaves your device"), CTA
labels (SELECT INSTRUMENTS, REMOVE DRUMS, REMOVE DRUMS + BASS, REMOVE n INSTRUMENTS, REMOVE ALL INSTRUMENTS,
CANCEL), stage strings ("Downloading drums model", "Separating drums", "Analysing audio", "remaining",
"Complete in"), "Detected", aria-labels ("Remove drums" etc., "Metronome", "Include metronome", "Tempo and
metronome"), `#song-title`, `#exp-source`, `#exp-format` and their option labels, Download button name
`/^Download/`, FileInformation stays the first `<dl>` on the page.

---

## 8. Page layouts (summary; studio details in `pages/studio.md`)

**Header (all pages):** 56px, solid `#121211`, 1px bottom border, no blur. Left: lockup. Nav text tabs Archivo
14/500, active = 2px orange underline + `aria-current`. Right: status readout = 8px `--ok` LED + mono 12px
"LOCAL · NO UPLOAD" (links to /how-it-works#privacy; replaces the pill + ShieldCheck). Install = ghost key.
At 375: lockup, LED (text sr-only), 44px menu key opening `nav#mobile-nav` as a solid dropdown sheet with 72%
scrim.

**Content pages (/how-it-works, /formats, /settings) = operator's manual:**
- 1280: columns 1-3 sticky "Contents" (mono section numbers 1.0, 2.0 in orange; links muted, foreground when
  active). Columns 4-10: H1 44px (Archivo), one plain lede, prose in Newsreader at 68ch. Section heads = mono
  number + sentence-case H2 over a hairline.
- 375: contents become a `<details>` "On this page" under the H1.
- How it works: 8 steps as an ordered list with mono numbers hanging in the margin, bold run-in lead, serif
  body, hairlines between, no icons, no boxes. Requirements as a hairline spec table (mono figures).
  Privacy, then `#credits` as a colophon table (Model | Licence | Source).
- Formats: real tables, 1px row rules, no zebra, header row as engraved labels, extensions/bitrates/filenames
  mono, figures right-aligned, footnotes in serif italic. At 375 tables become stacked definition rows.
- Settings: preferences pane, label + help left, control right, hairline between rows. Device readout with a
  word ("WebGPU: available"). Model cache rows: model name, mono size, LED + word "cached", Clear key; "Clear
  all". Empty: "No models downloaded yet."

**Footer:** one hairline, then wordmark, "Your music never leaves your device.", model credit ("Separation by
HTDemucs, MIT licence") and credits link. One row at 1280, stacked at 375. Muted 13px.

---

## 9. Banned AI tells (reject in review)

1. Purple/violet/indigo anything, any gradient (incl. body radial glow), neon or coloured glows.
2. Glassmorphism, `backdrop-blur`, translucent headers.
3. Gradient text.
4. Blobs, decorative shapes, fake decorative waveforms.
5. Sparkle icons, emoji.
6. `rounded-xl`+ cards, soft drop shadows, pill badges.
7. Centred hero + three icon feature cards; marketing sections, big empty section gaps.
8. Inter everywhere (or Space Grotesk, Poppins, Righteous).
9. Marketing verbs (list in section 7), "AI-powered".
10. Title-case headings, em-dash flourishes.
11. Fake testimonials, invented stats, count-up numbers.
12. A decorative icon on every line.
13. Scroll reveals, staggered entrances, hover lifts, pulses, shimmer.
14. A second accent colour (the old blue Download button). Orange is the only accent.

## 10. Pre-delivery checklist

- [ ] No hex colours in TSX (tokens only; canvas reads CSS vars)
- [ ] `grep -riE "violet|indigo|purple|8b5cf6|3b82f6|gradient|backdrop-blur|rounded-(xl|2xl|3xl|full)"` clean
      (except LED dots)
- [ ] Text 4.5:1, boundaries 3:1, `--faint` never on raised
- [ ] 44px targets, visible orange focus ring, nothing hidden under the mobile mini-transport
- [ ] Reduced motion honoured; beat lamps still change state
- [ ] Internal storage keys unchanged; e2e strings unchanged
- [ ] No em dashes or banned words in visible copy
- [ ] Checked at 375, 768, 1024, 1280
