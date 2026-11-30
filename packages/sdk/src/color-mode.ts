// On its own so the pure parts (theme.ts, which the editor imports) don't pull device.ts.
/**
 * The colours a screen shows:
 *
 *   - `rgb`: full colour (an LCD);
 *   - `gray` with `levels` (2–256): evenly spaced grays from black to white
 *     (4 for most e-ink panels in their gray mode, 16 for an Inkplate);
 *   - `mono`: black and white only (the same as 2 levels);
 *   - `palette`: exactly these colours, `#rrggbb` (a Spectra 6 panel:
 *     black, white, red, yellow, blue, green).
 */
export type ColorMode = { kind: 'rgb' } | { kind: 'gray'; levels: number } | { kind: 'mono' } | { kind: 'palette'; colors: readonly string[] };
