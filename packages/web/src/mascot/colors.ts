/**
 * Kioskito's colours, in one place: the 3D model (model.ts) paints its parts in
 * them, and the flat drawings (scripts/mascot-art.mjs) add a lighter and a darker
 * tone for their shading. Plain data, no imports, so a script can read it.
 *
 * «tangerine» is Kioskito's own: a warm orange that stands out on a shelf and on
 * a dark desk (and away from the purples and blues of tech brands), complementary
 * to the cyan of its face. «cloud» is for a limited edition. Kiosko's brand orange
 * elsewhere (the editor, the site, the panels' boot animation in core's welcome.ts)
 * is the same #FF7A1A.
 */
export const KIOSKITO_COLORWAYS = {
  tangerine: {
    shell: '#FF7A1A', // the head
    shellLight: '#FFA45C', // flat drawings: its lit side
    shellDark: '#E25F00', // flat drawings: its shaded side
    body: '#F4EFE6', // torso, arms, legs, cable
    limb: '#2B2F38', // hands, feet, antenna ball
    limbLight: '#4B5260', // flat drawings: their highlight
    screen: '#0B1020', // the screen's glass
    screenTop: '#172554', // flat drawings: the glass's sheen
    face: '#A5F3FC', // eyes and mouth, lit
    cheek: '#FF8FAB', // blush
    port: '#2B2F38', // the USB-C port on the belly, the plug's mouth
    plug: '#2B2F38', // the cable's plug
    line: '#2B2F38', // flat drawings: outlines
  },
  cloud: {
    shell: '#F4EFE6',
    shellLight: '#FFFFFF',
    shellDark: '#DDD5C7',
    body: '#F4EFE6',
    limb: '#FF7A1A',
    limbLight: '#FFA45C',
    screen: '#0B1020',
    screenTop: '#172554',
    face: '#A5F3FC',
    cheek: '#FF8FAB',
    port: '#2B2F38',
    plug: '#FF7A1A',
    line: '#2B2F38',
  },
} as const;
