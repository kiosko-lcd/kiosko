# Kioskito on your desk, with a real face

![Kioskito with a screen for a face](renders/kioskito-desk-front.png)

The figure whose head is a Kiosko screen. Behind the glass sits a 1.47" Wi-Fi
screen running Kiosko's screen firmware, and its face is the `core/kioskito`
widget:

- **surprised** while an AI agent waits for you (a permission, a question);
- **pleased** for ten minutes after one finishes its turn;
- **asleep** outside your work hours;
- **smiling** otherwise, and now and then it blinks or winks.

The USB-C cable that powers it leaves through the back of its head and is its
tail, as in the character sheet ([../README.md](../README.md)).

| Front | Back | Parts |
| --- | --- | --- |
| ![front](renders/kioskito-desk-front.png) | ![back](renders/kioskito-desk-back.png) | ![parts](renders/kioskito-desk-exploded.png) |

Its faces, as the widget paints them on the 320×172 screen:

![Smile, pleased, wink, surprised, in love, asleep](renders/kioskito-faces.png)

**Status: a design, not printed yet.** The board's outline comes from the
maker's figures. Where its LCD sits on it and how tall the parts on its back are
are estimates. Print `head_front` and `glass` first, try the board, and adjust
`lcd_dx`, `board_t` or `fit` in the `.scad` before printing the rest.

## What you need

- A **Waveshare ESP32-C6-LCD-1.47** (172×320), flashed with Kiosko's
  screen firmware ([docs/remote-screens.md](../../../docs/remote-screens.md)).
- A **right-angle USB-C cable** (an L-shaped plug), at most 4.6 mm thick. A
  straight plug does not fit inside the head.
- A USB charger, or a free USB port on your computer.
- A 3D printer: the parts add up to 45 cm³ at 100 mm tall, under 60 g of PLA
  even printed solid. Orange for the head,
  cream for the body, dark grey or black for the glass. One colour works too:
  paint the glass, the hands and the feet.
- A drop of glue for the neck, and a bit of foam to keep the board pressed
  against the glass.

## Printing

| Part | File | Lay it | Supports |
| --- | --- | --- | --- |
| Body | `stl/kioskito-desk-body.stl` | on its feet | under the hands |
| Head, front | `stl/kioskito-desk-head_front.stl` | glass side down | none |
| Head, back | `stl/kioskito-desk-head_back.stl` | logo up | none |
| Glass | `stl/kioskito-desk-glass.stl` | flat | none |

0.2 mm layers and 15 % infill are enough. The parts come out in millimetres,
standing as in the pictures. Turn the head parts on your slicer as the table
says.

## Putting it together

1. Glue the glass into its pocket on the front of the head.
2. Lay the board in its frame behind the window, LCD towards the glass, with
   its USB-C port towards the side with the cable slot.
3. Plug in the right-angle cable so that the cable points back. Put a piece of
   foam behind the board.
4. Slide the cable into the slot of the back cover and press the cover on.
   Its lip holds by friction.
5. Glue the head onto the neck pin.

## In Kiosko

1. Pair the screen (**Screens → Add screen**, or `kiosko remote pair`): the code
   shows on its LCD.
2. In its settings (**Size and orientation**), set **Orientation** to 90°. If the face comes out upside
   down, use 270°.
3. Give it a page with a single tile over the whole screen and the
   **Kioskito** widget in it (Essentials).
4. For its moods, install the **agents** plugin. Without it, Kioskito smiles,
   and sleeps outside your work hours.

## Changing it

Everything is in [`kioskito-desk.scad`](kioskito-desk.scad), with the 3D model's
proportions (packages/web/src/mascot/model.ts). `./build.sh` rebuilds the STL
files and the pictures with OpenSCAD in Docker, and checks that the board and
its plug clear the head. Pass variables on: `./build.sh -D U=110` makes it
110 mm tall. The board needs at least about 90 mm.
