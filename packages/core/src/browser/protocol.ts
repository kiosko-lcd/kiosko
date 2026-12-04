/**
 * Browser screens (docs/browser-screens.md): what the viewer page and Kiosko
 * say to each other over the WebSocket of the network-screens server. Pure:
 * the viewer bundles it.
 *
 * The messages are the remote screen protocol's (docs/remote-screen.md),
 * one per WebSocket binary message, framed the same way (u32 length, type,
 * body; sealed ones with ChaCha20-Poly1305 under the session key, the length
 * as associated data). The difference: the browser can't listen, so it
 * connects, and it speaks first.
 *
 * Protocol 2 (the remote screen protocol's 2): ML-KEM-768 in the pairing and
 * in every session, so what is recorded today can't be opened by breaking
 * P-256 later. Kiosko speaks no other: a page from before it gets ERROR
 * {code: "proto"} and loads again.
 *
 *   viewer → INFO {proto: 2, uid, id, w, h, want: "pair" | "session", nonce: nd, patch?, input?: ["tap"], sound?: 1}
 *   Kiosko → HELLO {proto: 2, nonce: nk, ek?, viewer}
 *            `ek`: an ML-KEM-768 key for this session (want "session" only)
 *            `viewer`: a tag of the viewer code the server serves; a page
 *            that sees it change (Kiosko was updated) loads again
 *
 *   want "session" (it has a key):
 *     viewer → AUTH {ct, mac: HMAC(key, "KSv2 auth screen" || nk || nd || uid || SHA256(ek) || SHA256(ct))}
 *              `ct`: its ML-KEM ciphertext for `ek`
 *     Kiosko → AUTH_OK {mac: HMAC(key, "KSv2 auth kiosko" || nk || nd || uid || SHA256(ek))}
 *              or ERROR {code: "badKey"} and closes: the viewer forgets its key
 *     session keys: HKDF(key || ML-KEM secret, nk || nd || SHA256(ek) || SHA256(ct), "KSv2 session")
 *     then sealed: Kiosko → FRAME (u32 BE number, JPEG or PNG), PING, UNPAIR,
 *                           and to a viewer that said `patch: 1` in its INFO:
 *                           PATCH (parts of a frame, remote/patch.ts) and
 *                           TIME {k} (its clock, remote/clock.ts);
 *                           to one that said `input`: SET {input, ring}
 *                           (send taps or not, mark them or not);
 *                           to one that said `sound`: CUE {chime, say, lang,
 *                           vol} (a chime and a sentence to read aloud; old
 *                           viewers never get it, and would ignore it)
 *                  viewer → STATE {w, h}, ACK {n, ok, dec}, PONG, PING,
 *                           TIME {k, d: performance.now()},
 *                           INPUT {k: "tap", x, y, n, age} (a tap: where,
 *                           in pixels of frame n, the one it showed when
 *                           the finger went down, and ms since then)
 *
 *   want "pair" (it shows a 6-digit code; the editor lists it as waiting):
 *     Kiosko → PAIR_X {X, ek}                when someone types the code in the editor
 *     viewer → PAIR_Y {Y, ct, c: cB}
 *     Kiosko → PAIR_CONFIRM {c: cA}          or ERROR {code: "badCode"}: the viewer makes a new code
 *     viewer → PAIR_OK {}                    it keeps the key
 *     Kiosko → PAIR_OK {}                    the screen is in the config: connect with the key
 */
export const BROWSER_PROTO = 2;
/** The network-screens server's port unless the config says another. */
export const BROWSER_PORT = 7429;

/** The same numbers as the remote screen protocol's (remote/link.ts `T`). */
export const BT = {
  HELLO: 0x01,
  INFO: 0x02,
  AUTH: 0x03,
  AUTH_OK: 0x04,
  ERROR: 0x05,
  PAIR_X: 0x08,
  PAIR_Y: 0x09,
  PAIR_CONFIRM: 0x0a,
  PAIR_OK: 0x0b,
  FRAME: 0x10,
  ACK: 0x11,
  SET: 0x12,
  STATE: 0x13,
  PING: 0x15,
  PONG: 0x16,
  UNPAIR: 0x17,
  INPUT: 0x1e,
  PATCH: 0x1f,
  TIME: 0x20,
  /** A sound to play (browser screens only: Wi-Fi screens have no speaker). */
  CUE: 0x21,
} as const;

/** The sound version this viewer plays (CUE), said in its INFO as `sound`. */
export const SOUND_VERSION = 1;

/** The parts protocol this viewer speaks (PATCH and TIME), said in its INFO as `patch`. */
export const PATCH_VERSION = 1;

/** The largest message a viewer may send (small JSON; the largest, AUTH and PAIR_Y with an ML-KEM ciphertext, ~2.4 KB). */
export const MAX_VIEWER_MESSAGE = 4096;
/** A viewer's id: 12 hex digits, made once and kept in its localStorage. */
export const VIEWER_UID = /^[0-9a-f]{12}$/;

/** The picture size a viewer asks for: its viewport in device pixels, the longer side at most this. */
export const MAX_SIDE = 1920;
export const MIN_SIDE = 120;
