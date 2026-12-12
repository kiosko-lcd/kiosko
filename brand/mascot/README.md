# Kioskito, Kiosko's mascot

![Kioskito waving](renders/three-quarter.png)

Kioskito is a little LCD panel that walks: the panel is its head, its face lives on
the screen, and its tail is the USB-C cable that feeds it. It is what Kiosko
does, standing on two feet, and it reads at a glance on a shelf, a sticker or
a loading screen.

- **Personality:** curious, helpful, a bit proud of its screen. It waves hello,
  it naps when nothing is connected, it gets hearts in its eyes for a new plugin.
- **Name:** Kioskito, the Spanish diminutive of Kiosko: the little one of the
  family. It is said the same way in English and German. In Chinese, proposed
  **小亭** (xiǎo tíng, "little kiosk", as in 报亭, a newsstand): the same idea,
  translated rather than spelled out. A native speaker has to confirm it first.
  Avoid spelling out the sound with 基 (jī), which is slang for "gay".
- **Why not Kio:** KIO is a registered trademark for toys in China (class 28) and
  for printed matter, stickers included, in the EU (class 16). On 2026-12-12
  TMview had no Kioskito, and nothing like it, in classes 16, 25 or 28 at the
  EUIPO, OEPM, DPMA, CNIPA, WIPO or USPTO. Have a trademark attorney confirm this
  before anything is made, and register the name.
- **One model for everything:** `packages/web/src/mascot/model.ts` builds it in
  three.js. The editor's start-up animation, the 3D files for the figure and the
  pictures here all come from it. The flat drawings (`scripts/mascot-art.mjs`) use
  the same proportions and colours, seen from the front.

## Colour

**Tangerine** is Kioskito's colour. Violet and indigo are what most tech and AI
brands use now, and blue is the most common colour in tech. A warm orange
stands out on a shop shelf and on a dark PC desk, and it is complementary to the
cyan glow of the face, which makes the face pop. The cream body and the
graphite hands and feet look like a gadget and keep the figure friendly.

| Part | Tangerine (main) | Cloud (limited edition) | Pantone (to check against a physical swatch) |
|---|---|---|---|
| Head (shell) | `#FF7A1A` | `#F4EFE6` | ≈ 1505 C · ≈ 11-0602 TCX |
| Body, arms, legs, cable | `#F4EFE6` | `#F4EFE6` | ≈ 11-0602 TCX (warm white) |
| Hands, feet, antenna ball | `#2B2F38` | `#FF7A1A` | ≈ 433 C · ≈ 1505 C |
| Screen | `#0B1020` | `#0B1020` | ≈ Black 6 C, gloss |
| Face (eyes, mouth) | `#A5F3FC` | `#A5F3FC` | ≈ 317 C, or glow-in-the-dark |
| Cheeks | `#FF8FAB` | `#FF8FAB` | ≈ 1775 C |

The Pantone numbers are the closest guesses from the screen colours. Before
anything is printed or moulded, check them on a physical swatch book. **Cloud**
is a warm white with orange details, close to Pantone's colour of the year 2026
(Cloud Dancer). Keep it for a limited or premium edition. The old violet
(`--colorway violet`) is kept only to compare against.

| | |
|---|---|
| ![front](renders/front.png) | ![side](renders/side.png) |
| ![back](renders/back.png) | ![cloud edition](renders/cloud-edition.png) |

## The figure

`3d/kioskito-wave.glb` (with colours) and `3d/kioskito-wave.stl` (one solid, mm) come
from `node --conditions=source scripts/mascot-export.ts` (also `--pose
stand|hello`, `--colorway cloud`, `--height <mm>`).

- **Size:** 100 mm to the top of the head, 102 mm with the antenna; 75 × 58 mm footprint.
- **Stands by itself:** big flat soles and the cable's plug resting on the floor
  behind, which makes a third foot. The head is the heaviest part, so a
  rotocast (hollow) head or a weighted foot is needed in solid resin.
- **No thin parts:** the thinnest are the antenna's stem and the cable
  (3.6–4.4 mm). Every edge is rounded.
- **How it splits for vinyl:** the head (with the screen as a separate glossy insert,
  pad-printed or as a lenticular that blinks), the torso, two arms on peg joints
  (they turn at the shoulder: wave / hello / stand are the same parts), two legs
  with their feet, and the cable with its plug in a hole in the back.
  That is about six paint colours.
- **Back of the head:** Kiosko's logo in relief, the four tiles of `public/icon.svg`.
  It is also the place for the licence and batch stamp.
- **Who it is for:** as a collectible for adults (14+), the antenna ball and the
  plug are fine. As a toy for children under 3 they are small parts. Then it needs
  EN 71 / ASTM F963 testing and a design change (antenna moulded in one piece, no
  loose plug).
- **From here to a shop:** print the STL as a prototype to check its size and
  balance. Then a sculptor cleans it up from the GLB, which is the usual input for
  a vinyl factory and for a quote. Then the box: a window box, with the
  start-up animation's pose on the front.

## Stickers and print

`node scripts/mascot-art.mjs` writes:

- `kioskito-<pose>-<face>.svg`: the character alone, transparent, for slides, the
  web, posters. Poses `stand`, `wave`, `hello`. Faces `smile`, `happy`, `wink`,
  `wow`, `love`, `sleep`.
- `kioskito-lockup.svg`: Kioskito and the word Kiosko side by side (posters, a stand banner).
  The word is live text (Inter or system UI). Convert it to outlines for print.
- `stickers/*.svg`: die-cut stickers. The white border is the cut line: give the
  print shop its outline as the cut path (most want it as a separate layer or spot
  colour named `CutContour`).
- `stickers/sheet-a4.svg` / `.pdf`: nine stickers 60 mm tall on an A4 sheet, for a
  first order or a test at home.

Orange is at the edge of what CMYK can print: ask for a proof, or for the head's
orange as a spot colour on large runs.

## In the editor

`packages/web/src/mascot/splash.ts`: when the editor opens, Kioskito drops in, its
screen turns on, it blinks and waves, while the editor loads. When loading is
slower it costs nothing; when loading is faster it adds about two seconds, and a
click or a key skips it. It plays once per tab. It is not played for robots
(tests, screenshots), with reduced motion, inside a frame (the site's tour) or
without WebGL. `?splash=1` plays it anyway, `?splash=0` never. Three.js comes in
its own chunk, loaded only when it plays, and everything is freed when it ends.
Dialogs (the first-run wizard) wait for it.

## On the panels

When Kiosko starts, each panel plays Kioskito switching Kiosko on, in about four
seconds. First the logo waits unlit, just its tiles' outlines. Kioskito walks in
from the left, still asleep (its screen dim, a z rising), with the plug of its
cable in its hand, and plugs it into the logo's side. A spark runs along the
cable. The tiles light up one after another in Kioskito's orange, and a glint
crossing them leaves the theme's colours behind it. Kioskito wakes up (surprised,
then glad), the name comes beside the logo, and it turns to the camera and waves.

A strip gets all of that. A square or a screen standing up has no room for the
walk: Kioskito starts beside the logo, and the name goes under them. A panel too
slow to animate (e-paper) gets one still frame of the end.

Kioskito itself is pictures rendered beforehand:
`scripts/mascot-boot-frames.mjs` renders the model on the GPU, walking on the
spot and without its cable, and writes `packages/core/assets/kioskito-boot.webp`
(a sprite sheet, ~0.5 MB) and `kioskito-boot.json`. The JSON also gives the
story's moments and where its belly's port and right hand are in each frame.
Core's `welcome.ts` moves the pictures across the panel and draws the cable, the
plug, the spark, the logo and the name around them, for any size and theme. The
sheet is read once for all the panels starting together and freed after. Without
it, the previous animation (only the logo) plays. `bootAnimation: false` in the
configuration turns it off.

The plug and the z are bigger than on the figure, on purpose: to be seen from
across a room.

On a first run, the card that says how to open the editor has Kioskito too
(the same script, `cardAt` in the model: `kioskito-card.webp`, two stills).
Beside the text on a strip, it points at the address. Above the text on a
square or a screen standing up, it waves.

## In the editor

Kioskito shows up only at the few moments worth it, as flat drawings
(`packages/web/public/kioskito/`, copies of the ones here; `src/kioskito.tsx`):

- `sleep`: no panel to design for yet, and a panel unplugged (paused).
- `wow`: a new Kiosko is out (Plugins → Updates), a widget search with no
  match, and Kiosko unreachable when the editor opens.
- `love`: in the notice when a plugin has just been installed.
- `hello`: the setup wizard's welcome.

Elsewhere it stays out of the way: it is a welcome, not decoration.

## Rules

- Don't recolour Kioskito outside its colourways, stretch it, or add a mouth or eyes
  outside the screen.
- Don't name any panel maker on it or next to it: Kioskito is a generic panel.
- Smallest size: 24 px tall on screen and 15 mm in print. Below that, use the logo.
