// Kioskito with a real screen: the desk figure whose face is a Kiosko screen.
//
// The head holds a Waveshare ESP32-C6-LCD-1.47 (Kiosko's Wi-Fi screen firmware),
// its 1.47" LCD behind the window of the glass, turned to landscape (320×172).
// A right-angle USB-C cable powers it and leaves through the back of the head:
// it is the tail, as in the character sheet (../README.md).
//
// Same proportions as the 3D model (packages/web/src/mascot/model.ts): there,
// 1 unit is the figure's height; here, U millimetres. Standing pose.
//
//   docker run --rm -v "$PWD":/w -w /w openscad/openscad:trixie \
//     openscad --backend=manifold -D 'part="head_front"' -o head_front.stl kioskito-desk.scad
//
// part: "all" (assembled, coloured, for pictures), "body", "head_front",
//       "head_back", "glass", "board" (the board as modelled, to check the fit).
//
// MEASURE YOUR BOARD FIRST: the board sizes below come from the maker's figures
// (36.37 × 20.32 mm without the USB port); where the LCD's visible area sits on it
// and the height of the parts on its back are estimates. Print head_front and
// glass first and try the board before printing the rest.

part = "all";
U = 100;          // figure height, mm (the board needs at least ~90)
$fn = 48;

// --- The board -------------------------------------------------------------
board = [36.4, 20.4];   // x along the long side, USB-C at +x
board_t = 6.5;          // LCD face to the tallest part on the back
lcd_view = [32.4, 17.4];// the LCD's visible area
lcd_dx = 0;             // the visible area's centre minus the board's, along x
usb_len = 11;           // right-angle plug: past the board's end
cable_d = 4.6;          // the cable's diameter (slot is 0.4 wider)
fit = 0.3;              // clearance around the board

// --- The head (model.ts: RoundedBoxGeometry(0.66, 0.5, 0.24, r 0.1) at y 0.66)
head_c = [0, 0.66 * U, 0];
head = [0.66, 0.5, 0.24] * U;
head_r = 0.1 * U;
wall = 2.4;
split_z = -0.05 * U;    // front part in front of this plane, back cover behind
lip = 3;                // how deep the back cover's lip goes into the front part
glass = [0.54, 0.38] * U;
glass_r = 0.06 * U;
glass_t = 2;            // the glass plate (print it in black)
glass_out = 1;          // how far it stands proud of the shell, as in the model

// --- Colours (packages/web/src/mascot/colors.ts, tangerine) ---------------
C_SHELL = "#FF7A1A"; C_BODY = "#F4EFE6"; C_LIMB = "#2B2F38"; C_GLASS = "#0B1020"; C_FACE = "#A5F3FC";

module rbox(size, r) {
  // A box with every edge rounded by r, centred.
  r = min(r, min(size) / 2 - 0.01);
  hull() for (x = [-1, 1], y = [-1, 1], z = [-1, 1])
    translate([x * (size.x / 2 - r), y * (size.y / 2 - r), z * (size.z / 2 - r)]) sphere(r);
}
module rrect(size, r, h) {
  // A rounded rectangle (rounded in plan only), h tall from z = 0.
  r = min(r, min(size.x, size.y) / 2 - 0.01);
  linear_extrude(h) offset(r) square([size.x - 2 * r, size.y - 2 * r], center = true);
}
module capsule(r, len) {
  // CapsuleGeometry(r, len): a cylinder len long with half spheres, along y, centred.
  hull() for (s = [-1, 1]) translate([0, s * len / 2, 0]) sphere(r);
}

// --- Body ---------------------------------------------------------------
module body() {
  HIPS = 0.2 * U;
  // Legs and feet.
  for (s = [-1, 1]) {
    color(C_BODY) translate([s * 0.085 * U, HIPS - 0.085 * U, 0]) capsule(0.046 * U, 0.09 * U);
    color(C_LIMB) translate([s * (0.085 + 0.008) * U, 0.0375 * U, 0.025 * U]) rbox([0.15, 0.075, 0.2] * U, 0.034 * U);
  }
  // Torso and its port, the belly button.
  color(C_BODY) translate([0, 0.3 * U, 0]) rbox([0.34, 0.24, 0.24] * U, 0.1 * U);
  color(C_LIMB) translate([0, 0.285 * U, 0.112 * U]) rbox([0.11, 0.04, 0.03] * U, 0.019 * U);
  // Arms, hanging a little outwards (model.ts setPose: ±0.38 rad).
  for (s = [-1, 1]) translate([s * 0.18 * U, 0.36 * U, 0]) rotate([0, 0, s * 0.38 * 180 / PI]) {
    color(C_BODY) translate([0, -0.1 * U, 0]) capsule(0.038 * U, 0.14 * U);
    color(C_LIMB) translate([0, -0.21 * U, 0]) sphere(0.056 * U);
  }
  // The neck pin: the head sits on it (glue).
  color(C_BODY) translate([0, 0.40 * U, 0]) rotate([-90, 0, 0]) cylinder(r = 3, h = 8);
}

// --- Head ---------------------------------------------------------------
module head_solid() {
  translate(head_c) rbox(head, head_r);
  // The antenna (the panel's status light), kept clear of the split.
  translate([0.17 * U, 0.94 * U, 0]) rotate([0, 0, -0.25 * 180 / PI]) translate([0, -0.045 * U, 0]) rotate([-90, 0, 0]) cylinder(r1 = 0.022 * U, r2 = 0.018 * U, h = 0.09 * U);
  translate([0.185 * U, 0.99 * U, 0]) sphere(0.044 * U);
}
module head_cavity() {
  translate(head_c) rbox(head - [2, 2, 2] * wall, head_r - wall);
}
module view_window(grow = 0) {
  // Through the glass (and, larger, the shell behind it).
  translate([head_c.x + lcd_dx, head_c.y, 0]) rrect(lcd_view + [2, 2] * grow, 1.5 + grow, 100);
}
glass_back = head.z / 2 + glass_out - glass_t; // the glass plate's back face, z
lcd_z = head.z / 2 - wall;                       // the LCD's face rests here: the shell's inner front

module head_front() {
  difference() {
    union() {
      intersection() {
        difference() { head_solid(); head_cavity(); }
        translate([-500, -500, split_z]) cube(1000);
      }
      // A frame that holds the board in place behind the window.
      intersection() {
        translate([head_c.x, head_c.y, lcd_z - 3]) difference() {
          rrect(board + [2, 2] * (fit + 1.2), 1.5, 3 + 0.01);
          translate([0, 0, -1]) linear_extrude(5) square(board + [2, 2] * fit, center = true);
          // Open at the USB-C end, for the plug.
          translate([board.x / 2 - 1, -7, -1]) cube([5, 14, 5]);
        }
        head_cavity();
      }
    }
    // The glass's pocket and the window behind it.
    translate([head_c.x, head_c.y, glass_back]) rrect(glass + [0.4, 0.4], glass_r, 10);
    translate([0, 0, lcd_z - 1]) view_window(0.6);
    // Room for the plug where the shell's inside curves round the corner.
    translate([head_c.x + board.x / 2, head_c.y - 6, lcd_z - board_t]) cube([usb_len + 0.8, 12, board_t]);
    // The neck pin's hole.
    translate([0, 0.40 * U - 1, 0]) rotate([-90, 0, 0]) cylinder(r = 3.25, h = 8.5);
  }
}

module logo() {
  // Kiosko's logo on the back, in relief (model.ts: four tiles on a 64 grid).
  tile = 0.3 * U / 52;
  for (t = [[6, 6, 30, 22], [40, 6, 18, 22], [6, 32, 18, 26], [28, 32, 30, 26]])
    translate([(32 - t[0] - t[2] / 2) * tile, head_c.y + (32 - t[1] - t[3] / 2) * tile, -head.z / 2 - 0.5])
      rbox([t[2] * tile, t[3] * tile, 2.2], 0.012 * U);
}

module tail() {
  // The real cable, for the pictures: out of the slot, down behind the body, its plug on the floor.
  cx = head_c.x + board.x / 2 + usb_len - cable_d / 2;
  pts = [[cx, head_c.y - 6, -3], [cx, head_c.y - 20, -8], [cx - 6, 0.3 * U, -0.14 * U], [0.04 * U, 0.12 * U, -0.25 * U], [0.1 * U, 0.04 * U, -0.32 * U], [0.17 * U, 0.025 * U, -0.36 * U]];
  color(C_BODY) for (i = [0 : len(pts) - 2]) hull() { translate(pts[i]) sphere(cable_d / 2); translate(pts[i + 1]) sphere(cable_d / 2); }
  color(C_LIMB) translate([0.21 * U, 0.025 * U, -0.37 * U]) rotate([0, -0.45 * 180 / PI, 0]) rbox([0.1, 0.05, 0.065] * U, 0.022 * U);
}

module head_back() {
  difference() {
    union() {
      intersection() {
        difference() { head_solid(); head_cavity(); }
        translate([-500, -500, split_z - 1000]) cube(1000);
      }
      // The lip that goes into the front part (friction fit).
      intersection() {
        translate([0, 0, split_z - 0.01]) difference() {
          linear_extrude(lip) projection(cut = true) translate([0, 0, -split_z]) translate(head_c) rbox(head - [2, 2, 2] * (wall + 0.15), head_r - wall - 0.15);
          translate([0, 0, -1]) linear_extrude(lip + 2) projection(cut = true) translate([0, 0, -split_z]) translate(head_c) rbox(head - [2, 2, 2] * (wall + 1.4), head_r - wall - 1.4);
        }
        translate([-500, -500, -500]) cube([1000, 1000, 500 + split_z + lip]);
      }
      logo();
    }
    // The tail leaves here: a slot from the bottom edge up to the plug.
    cx = head_c.x + board.x / 2 + usb_len - cable_d;
    translate([cx, head_c.y - head.y / 2 - 1, -head.z]) hull() {
      cube([cable_d + 0.4, 1, head.z]);
      translate([0, head.y / 2 - 6, 0]) cube([cable_d + 0.4, 1, head.z]);
    }
  }
}

module glass_plate() {
  difference() {
    translate([head_c.x, head_c.y, glass_back]) rrect(glass, glass_r, glass_t);
    translate([0, 0, glass_back - 1]) view_window();
  }
}

module board_model() {
  // The board as modelled: the PCB, the LCD and its visible area, the USB-C plug.
  z0 = lcd_z - 0.05; // a hair behind the shell, so the clash check sees only real overlaps
  translate([head_c.x, head_c.y, z0 - board_t]) {
    color("#1E7F3A") translate([-board.x / 2, -board.y / 2, 0]) cube([board.x, board.y, board_t - 2]);
    color("#111") translate([-board.x / 2, -board.y / 2, board_t - 2]) cube([board.x, board.y, 2]);
    color("#0B1020") translate([lcd_dx - lcd_view.x / 2, -lcd_view.y / 2, board_t]) cube([lcd_view.x, lcd_view.y, 0.1]);
    color("#444") translate([board.x / 2, -4.5, 1]) cube([usb_len, 9, 3.5]);
  }
}

module face() {
  // A smile on the LCD, for the pictures only (Kiosko draws the real one).
  z = lcd_z + 0.15; k = lcd_view.y / 17.4;
  color(C_FACE) translate([head_c.x + lcd_dx, head_c.y, z]) {
    for (s = [-1, 1]) translate([s * 6 * k, 2 * k, 0]) scale([1, 1.45, 1]) cylinder(r = 2 * k, h = 0.2);
    translate([0, -1.5 * k, 0]) difference() { cylinder(r = 3.2 * k, h = 0.2); translate([0, 0, -1]) cylinder(r = 2.1 * k, h = 2); translate([-5, 0, -1]) cube([10, 5, 3]); }
  }
  color("#FF8FAB") for (s = [-1, 1]) translate([head_c.x + lcd_dx + s * 11 * k, head_c.y - 2.5 * k, z]) cylinder(r = 1.8 * k, h = 0.2);
}

// Standing on the bed: the model's y (up) becomes z.
rotate([90, 0, 0]) {
  if (part == "all") {
    body();
    color(C_SHELL) head_front();
    color(C_SHELL) head_back();
    color(C_LIMB) logo();
    color(C_GLASS) glass_plate();
    board_model();
    face();
    tail();
  } else if (part == "exploded") {
    body();
    translate([0, 18, 0]) {
      color(C_SHELL) translate([0, 0, 22]) head_front();
      color(C_GLASS) translate([0, 0, 40]) glass_plate();
      board_model(); face();
      color(C_SHELL) translate([0, 0, -26]) head_back();
    }
  } else if (part == "body") body();
  else if (part == "head_front") head_front();
  else if (part == "head_back") head_back();
  else if (part == "glass") glass_plate();
  else if (part == "board") board_model();
}

// part = "clash": what the board (with its plug) and the head share; should be empty.
if (part == "clash") rotate([90, 0, 0]) intersection() { board_model(); union() { head_front(); head_back(); } }
