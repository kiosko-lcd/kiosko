# Kiosko remote screens

A **remote screen** is a small display on the network that runs Kiosko's
screen firmware ([`firmware/esp32-screen`](../firmware/esp32-screen)) and
shows what one Kiosko sends it. The first board is the Waveshare
ESP32-C6-LCD-1.47 (172×320). Several can share a network, each with its own
name and orientation.

In the editor: **Screens → Add screen → Detect panels** lists the remote
screens heard on the network. **Pair** makes the screen show a 6-digit code.
Type it in, and the screen becomes a Kiosko screen like any other. The setup
wizard offers remote screens the same way.

From the command line:

```sh
kiosko remote list                      # the screens on the LAN and which Kiosko screen uses each
kiosko remote pair a085e3ae92d0         # by uid (or by address); asks for the code it shows
kiosko remote ota "Desk" kiosko_screen.bin
kiosko remote logs "Desk"
kiosko remote unpair "Desk"
kiosko doctor                           # also lists the remote screens it hears
```

How to set one up, step by step: [remote-screens.md](remote-screens.md).

This document is the protocol, version 2 (and what is left of version 1:
see [Protocol versions](#protocol-versions)). The firmware
(`firmware/esp32-screen/main/ks_proto.c`, `session.c`) and the driver
(`packages/core/src/remote/`) implement it together. They share test vectors:
`firmware/esp32-screen/test/vectors.h` comes from
`packages/core/src/remote/vectors.ts`, and `firmware/esp32-screen/test/run.sh`
checks the C code against them on the host. **Change both sides together.**

## Discovery

A screen announces itself over mDNS/DNS-SD when it joins the Wi-Fi:

- Service `_kiosko-screen._tcp`, port **7428**. The instance name is the
  screen's `id`.
- Host name `kiosko-<id>.local`. There is also `_http._tcp` on port 80, the
  read-only status page.
- TXT records:

| key | meaning |
|---|---|
| `id` | the name the user gave it: `[a-z0-9-]`, 1–24 characters. Default `screen-<last 4 hex of the MAC>` |
| `uid` | stable unique id: the 12 hex digits of its Wi-Fi MAC. Kiosko's config keeps this one |
| `model` | the board, e.g. `waveshare-esp32c6-lcd-1.47` |
| `w`, `h` | native size of the glass (172, 320) |
| `rot` | the rotation it shows at now (0/90/180/270) |
| `fw` | firmware version |
| `proto` | the newest protocol it speaks: `2` (from firmware 0.1.6) |
| `paired` | `1` if it holds a pairing key |

Kiosko's browser (`remote/mdns.ts`) is plain Node over UDP, with no
dependency. It shares port 5353 with Avahi or Bonjour (`SO_REUSEADDR`) so it
hears announcements as they happen. Where it can't share the port, it asks
from a port of its own, and the screens answer it directly. A screen's
config can also give an address (`host`), for another subnet or a network
without multicast.

## Messages

All traffic is one TCP connection to port 7428. Every message is a `u32`
big-endian length `L` followed by `L` bytes. Kiosko rejects messages over 1 MiB.
The screen rejects messages over its `max` (98 304 bytes on the C6), and over
3 KiB before authentication (protocol 2's `AUTH` and `PAIR_X` carry an
ML-KEM key).

- **Plain** (before the session is up): `type` (1 byte), then UTF-8 JSON.
- **Sealed** (after `AUTH_OK`): ChaCha20-Poly1305 over `type || payload`.
  - Each direction has its own key.
  - Nonce: `00000000 || u64 BE seq`. `seq` counts that direction's messages
    from 0 and never goes on the wire.
  - AAD: the 4 length bytes. The 16-byte tag goes last.
  - A message replayed, reordered, cut or forged doesn't open. The receiver
    then closes the connection.

| type | name | dir | payload |
|---|---|---|---|
| 01 | HELLO | K→S | `{"proto":1,"protos":[1,2],"nonce":hex32,"want":"session"\|"pair"\|"info"}` |
| 02 | INFO | S→K | `{"proto","uid","id","model","w","h","rot","fw","max","nonce":hex32,"paired","pairing","patch"?,"input"?}` |
| 03 | AUTH | K→S | `{"mac":hex32,"ek":hex1184}` (protocol 1: no `ek`) |
| 04 | AUTH_OK | S→K | `{"mac":hex32,"ct":hex1088}` (protocol 1: no `ct`); everything after this is sealed |
| 05 | ERROR | S→K | `{"code","msg"}`; the screen then closes |
| 06 | PAIR_START | K→S | `{"name":"Kiosko on <host>"}` |
| 07 | PAIR_READY | S→K | `{"ttl":120}` (the code is on the glass) |
| 08 | PAIR_X | K→S | `{"X":hex65,"ek":hex1184}` |
| 09 | PAIR_Y | S→K | `{"Y":hex65,"ct":hex1088,"c":hex32}` (cB) |
| 0A | PAIR_CONFIRM | K→S | `{"c":hex32}` (cA) |
| 0B | PAIR_OK | S→K | `{}` |
| 10 | FRAME | K→S | `u32 BE frame number`, then a baseline JPEG |
| 11 | ACK | S→K | `{"n","ok","rx":ms,"dec":ms,"err"?}` |
| 12 | SET | K→S | `{"rot"?,"id"?,"tz"?,"lang"?,"idle"?,"bright"?,"dim"?,"input"?,"ring"?}`; answered with STATE |
| 13 | STATE | S→K | `{"uid","id","model","w","h","rot","fw","max","last","up","heap","rssi","ip","part","resend"?,"bright"?,"dim"?,"tempC"?,"heapMin"?,"heapLargest"?,"patch"?}` |
| 14 | LED | K→S | `{"rgb":"rrggbb","blink":ms}` (`000000` = off) |
| 15/16 | PING/PONG | both | `{}` |
| 17 | UNPAIR | K→S | `{}`; the screen forgets the key, answers UNPAIR and closes |
| 18 | OTA_BEGIN | K→S | `{"size":n,"sha256":hex32}` |
| 19 | OTA_ACK | S→K | `{"off":n}` (after BEGIN and after each DATA) |
| 1A | OTA_DATA | K→S | raw bytes, in order (16 KiB pieces) |
| 1B | OTA_END | K→S | `{}` |
| 1C | OTA_DONE | S→K | `{"ok":true}` or `{"ok":false,"err"}`; on success it restarts into the new image |
| 1D | LOGS | both | K→S `{}`; S→K `{"text"}` (the last ~6 KB of its log; from 0.1.2, then the time in each power mode) |
| 1E | INPUT | S→K | `{"k":"tap","x","y","n","age"}`: a tap ([Touch](#touch)); only from a screen that says `"input":["tap"]` |
| 1F | PATCH | K→S | parts of a frame in steps, each shown at its time ([Frames in parts](#frames-in-parts)); only to a screen that says `"patch":1` |
| 20 | TIME | both | K→S `{"k":id}`; S→K `{"k":id,"d":its clock, ms}` ([A shared clock](#a-shared-clock)) |

ERROR codes: `proto`, `notPaired`, `badKey`, `busy` (pairing or update in
progress), `pairingClosed`, `tooManyTries`, `badCode`.

## Protocol versions

Protocol 2 (firmware 0.1.6) adds **ML-KEM-768** (FIPS 203) to the pairing
and to every session. SPAKE2 and the session handshake stand on P-256, which
a large enough quantum computer would break: traffic recorded today could be
opened then. With protocol 2, the keys also depend on an ML-KEM secret, so
breaking P-256 alone opens nothing.

- `HELLO` says `"proto":1` (all a screen from before 0.1.6 reads) and
  `"protos":[1,2]`. A screen that speaks 2 answers `INFO` with `"proto":2`;
  an older one, with `"proto":1`.
- **Pairing is protocol 2 only** on firmware 0.1.6: an older Kiosko gets
  `ERROR proto` and must be updated.
- A **session** with protocol 1 is still taken on a key from before 0.1.6,
  so a screen updated before Kiosko keeps working. Once the key has had a
  protocol 2 session, or came from a protocol 2 pairing, the screen refuses
  protocol 1 for it (`ERROR proto`), whatever `HELLO` says: something on the
  network stripping `protos` can't force the old protocol.
- Kiosko marks a screen it paired with protocol 2 (`device.pq: true` in its
  config) and then refuses a session that falls back to protocol 1 with that
  screen.
- A key from a protocol 1 pairing is still SPAKE2 over P-256 alone. Each
  protocol 2 session on it has its own ML-KEM secret, so sessions from then
  on are safe, but a recording of that pairing could still give away the key.
  Kiosko's log says so once per screen: **pair those screens again** (BOOT,
  then *Pair*) to make their key quantum-safe too.

**Protocol 1 is deprecated. Its support ends on 2027-02-03.** The first
Kiosko and screen firmware released after that date drop it: a screen still
on firmware before 0.1.6, or a Kiosko from before protocol 2, then stops
connecting until it is updated. Until then each side warns in its log when it
has to speak protocol 1.

Kiosko makes the ML-KEM keys (a fresh one for each pairing and each
session) and the screen only encapsulates to them. The screen's code is
PQClean's (`firmware/esp32-screen/components/mlkem768/`); Kiosko's is
`@noble/post-quantum`. The test vectors check one against the other.

## Pairing

Pairing needs someone in front of the screen. A screen accepts a pairing
when it isn't paired yet. Once paired, it accepts one only for 2 minutes
after a short press of its **BOOT** button.

1. Kiosko sends `HELLO want=pair`, then `PAIR_START`. The screen picks a
   uniform random 6-digit code and shows it for 120 s. The LED blinks blue.
2. The user types the code in Kiosko. Both sides run **SPAKE2 (RFC 9382)**
   over P-256 with SHA-256, together with **ML-KEM-768**. Kiosko is A
   (identity `kiosko`), the screen is B (identity = its `uid`). M and N are
   the RFC's points.
   - `w = SHA256("KSv2 pake w" || uid || ":" || code) mod n`.
   - `X = x·G + w·M`, `Y = y·G + w·N`, `K = h·x·(Y − w·N) = h·y·(X − w·M)`.
   - Kiosko sends `X` and a fresh ML-KEM-768 encapsulation key `ek`
     (`PAIR_X`). The screen checks `ek` (FIPS 203's modulus check),
     encapsulates to it and gets the ciphertext `ct` and the secret `ss`;
     Kiosko gets `ss` from `ct`.
   - `TT = len‖"kiosko" ‖ len‖uid ‖ len‖X ‖ len‖Y ‖ len‖K ‖ len‖w ‖ len‖ek ‖ len‖ct`.
     Each `len` is 8 bytes, little-endian. The points are SEC1 uncompressed and
     `w` is 32 bytes big-endian.
   - Key schedule, with `IKM = SHA256(TT) ‖ ss`:
     - `KcA‖KcB = HKDF(IKM, info "KSv2 confirm", 64)`
     - `cA = HMAC(KcA, TT)`, `cB = HMAC(KcB, TT)`
     - **pairing key = `HKDF(IKM, info "KSv2 pair key", 32)`**
3. The screen sends `Y`, `ct` and `cB`. Kiosko checks `cB`, then sends `cA`.
   The screen checks `cA`, stores the key in NVS and answers `PAIR_OK`.
   Kiosko stores the key in the screen's config (`device.key`, marked
   `x-secret`), with `device.pq: true`. The editor never shows it.

Protocol 1 was the same without `ek`, `ct` and `ss`: `w` with
`"KSv1 pake w"`, `h = SHA256(TT)` and the labels `"KSv1 confirm"` and
`"KSv1 pair key"`.

What this protects against:

- A passive listener learns nothing usable about the key or the code, now or
  later with a quantum computer: the key also needs the ML-KEM secret.
- An active attacker gets **one guess per code**: 1 in 10⁶. The confirmations
  cover `ek` and `ct`, so changing either fails the pairing.
- A wrong confirmation burns the code. Each failure makes the screen refuse
  pairings for longer: 5 s, 10 s, 20 s… up to 5 min.

The code is never sent, in clear or otherwise.

## Session

1. Kiosko sends `HELLO want=session` with a fresh 32-byte nonce `nk`. The
   screen answers `INFO` with its own fresh nonce `nd`.
2. Kiosko makes a fresh ML-KEM-768 key for this session and sends `AUTH`
   with its `ek` and
   `HMAC(key, "KSv2 auth kiosko" ‖ nk ‖ nd ‖ uid ‖ SHA256(ek))`.
   The screen checks it, encapsulates to `ek` (`ct`, `ss`) and answers
   `AUTH_OK` with `ct` and
   `HMAC(key, "KSv2 auth screen" ‖ nk ‖ nd ‖ uid ‖ SHA256(ek) ‖ SHA256(ct))`,
   which Kiosko checks. Each side has proved the key, with nonces never used
   before, and that the ML-KEM messages are the ones it sent.
3. Session keys: `HKDF(ikm = key ‖ ss, salt = nk‖nd‖SHA256(ek)‖SHA256(ct),
   info "KSv2 session", 64)`. The first 32 bytes seal Kiosko→screen, the last
   32 screen→Kiosko. Neither side keeps the ML-KEM key or secret after the
   handshake, so a session recorded today stays closed even to someone who
   later gets the pairing key.

Protocol 1: `AUTH` and `AUTH_OK` carry only the MAC, over
`"KSv1 auth kiosko"`/`"KSv1 auth screen" ‖ nk ‖ nd ‖ uid`, and the keys are
`HKDF(key, salt = nk‖nd, info "KSv1 session", 64)`.

There is one session at a time. A new authenticated one (Kiosko back on a
half-open link) replaces the old one. Nothing that changes state is reachable
without a session. The HTTP status page (`/`, `/status.json`) is read-only
and carries no secrets.

The key lives in the screen's NVS. **NVS encryption and flash encryption**
can be turned on for a production fleet (`menuconfig → Security`). They are
not on by default here: turning them on is irreversible on the chip
(eFuses), and a lost key means reflashing.

## Frames and flow control

- Kiosko paints the page at its **logical** size: 320×172 for this board
  turned 90°, 172×320 upright. It encodes the page as a baseline JPEG (the
  screen decodes it with the ROM decoder) and sends it as `FRAME`.
- **At most one frame is in flight.** The next one leaves on the ACK and is
  always the newest. Frames painted in the meantime replace each other, so a
  slow link never builds a queue.
- An unchanged picture is not sent again. A `PING` every 5 s keeps the
  session. Firmware 0.1.2 runs the Wi-Fi in modem sleep, so an answer can
  wait for the next beacon (100–300 ms); while frames come fast (over 2 fps)
  it turns power save off, and turns it on again 5 s after they slow down. A screen hearing nothing for 20 s closes it. Kiosko gives up
  after 16 s without an answer.
- ACK times (`rx`, `dec`) and Kiosko's round trip show in the editor (fps,
  ms a frame, ms decoding).
- A frame bigger than the screen's `max` is not sent, and the editor says
  so. Screens added by pairing get `maxBytes` under it, so Kiosko lowers the
  JPEG quality first.

## Frames in parts

A screen whose `INFO` and `STATE` say `"patch":1` is not sent whole frames
but what changed: a clock ticking on a 1920×462 page is a 144×64 piece of
~2.5 KB instead of a ~66 KB frame, and the screen decodes only that. Kiosko
speaks it since 0.2.22; screens that don't say `patch` get `FRAME`s as
before, and a screen that says it gets nothing new from an older Kiosko.
The screen firmware says it from 0.1.5, and browser screens do too.

What changed is found by comparing the pixels of each frame with the last
one, in cells of 16×16 px (a JPEG's 4:2:0 block), grouped into a few
rectangles on that grid ([frame-parts.ts](../packages/core/src/frame-parts.ts)).
More than half of the picture changed (a new page, the anti burn-in shift),
or more than 24 pieces: the whole frame, as one part.

`PATCH` (binary, big-endian, [patch.ts](../packages/core/src/remote/patch.ts)):

```
u32  n            the message's number, ACKed like a FRAME's
u16  width        the whole picture's size: every part lies inside it
u16  height
u8   flags        bit 0 RESET: forget the steps still waiting to be shown
u8   steps        1..255
per step:
  u32 atHi, atLo  when to show it, on the screen's own clock (ms); 0: as soon as ready
  u8  parts       0..255
  per part:
    u16 x, y, w, h
    u32 len, then len bytes: a baseline JPEG (PNG too, for browsers)
```

The screen keeps the picture and draws parts over it:

- **Steps are shown in order, each whole**: all its parts at once, not
  before its `at`, not before the step before it. A step never shows over a
  newer one.
- **RESET** comes with a whole frame (the first after a connection, an
  alert over an animation sent ahead): the steps still queued are dropped.
- The **ACK** comes when the message is decoded and queued, or, on a
  screen with no room to queue it, once its last step is shown. Kiosko keeps
  one message in flight either way: with an early ACK, batches of an
  animation can go ahead.
  `"ok":false` (a part it can't decode, parts for a picture it doesn't have,
  a picture of another size than the screen's for its rotation): Kiosko
  sends everything again after a RESET. A screen that lost its picture (it
  drew over it, it was hidden) asks with `STATE resend:true`.

On the ESP32 (firmware 0.1.5) there is no room for a second message nor
for decoded pixels, so:

- The steps wait in the receive buffer, still encoded, and the ACK goes
  once the last one is shown (at most a few seconds: Kiosko sends steps up
  to 2 s ahead). Meanwhile the screen answers `TIME`, `PING`, `SET` and
  `LED` at once; anything else waits for the ACK.
- Each part is decoded straight to the glass at its place, turned with the
  rest by the panel. A step's parts go one after another, each as it is
  decoded.
- An `at` more than 5 s after the message came is taken as "at once": a
  clock Kiosko misjudged doesn't hold the screen.
- While the screen shows a page of its own (a pairing code, the BOOT hint),
  frames and parts are taken (`"ok":true`) but not drawn; when the page
  goes, it asks for the picture with `STATE resend:true`.

The browser viewer ([steps.ts](../packages/web/src/viewer/steps.ts))
decodes each step as it queues it and holds at most 8 Mpx decoded (32 MB):
past that, the next step waits for one to be shown, and the ACK with it. It
also takes an `at` more than 5 s ahead as "at once".

What Kiosko keeps ([frame-log.ts](../packages/core/src/frame-log.ts)): every
part given to the screen, newest last, minus those covered later. So:

- **The newest wins**, part by part: a part covered by a newer one before
  it went out is not sent, unless its own time is still to come (a frame of
  an animation sent ahead is meant to be seen). One message is in flight at
  a time, within the screen's `max`; steps due more than 2 s ahead wait.
- **A screen that comes back** (a new session, a reload) gets the picture
  rebuilt from what was kept, at once, after a RESET: the last whole frame
  and the parts since, minus those covered. When the parts kept add up to a
  few whole frames, Kiosko paints a whole one again, so this stays small.
  Steps still to come don't count: a whole frame then would make the screen
  drop an animation sent ahead.

## A shared clock

`at` is on the **screen's** clock (its own: an ESP32's time since boot, a
browser's `performance.now()`), so a screen needs no time of day. Kiosko
asks it for the time (`TIME {"k"}`; the screen answers at once with
`{"k","d"}`), three times in the first second and every 15 s after, and
keeps the exchange with the shortest round trip of the last two minutes: the
screen's clock is Kiosko's plus `d − (asked + rtt/2)`, to within half that
round trip ([clock.ts](../packages/core/src/remote/clock.ts)). On a LAN that
is a few milliseconds.

Every screen is so on **Kiosko's clock** (the system's, ms since the
epoch), and Kiosko turns each step's moment into each screen's clock. What
it gives:

- **Animations on time.** An animation inside a tile goes ahead of time,
  every frame with the moment it is shown (250 ms after it was painted):
  the screen plays them on time whatever the network does, and screens that
  start one at the same moment play it together. Cut short (an alert, new
  data), the next frame is whole, with RESET.
- **Room for the network.** With hundreds of screens the network is the
  limit: a change sent a little before its moment, to each screen when its
  link allows, is shown everywhere at that moment. Kiosko on two NTP-synced
  machines share the timeline too.

## Touch

A screen with touch says so in its INFO (`"input":["tap"]`) and sends each
tap as `INPUT`, sealed, from Kiosko 0.2.23
([docs/es/estudio-tactil.md](es/estudio-tactil.md)):

```json
{"k":"tap","x":120,"y":48,"n":57,"age":180}
```

- `x`, `y`: where, in pixels of the frame it showed (its own turning undone:
  the picture as Kiosko sent it).
- `n`: the number of the FRAME or PATCH that frame came in, the one on the
  glass when the finger went down (not when it came up).
- `age`: ms from the finger going down to sending it.

The screen decides what a tap is (down and up within 500 ms, moving less
than ~3 % of its short side) and sends it when the finger comes up; Kiosko
decides what it does. A tap naming a frame Kiosko didn't send in the last
10 s, or one that isn't a tap, is left out.

Kiosko answers with `SET {"input":true|false,"ring":true|false}` when the
session starts and whenever the screen's `touch` settings change: whether
to send taps at all, and whether to mark the point at once. A screen sends
none until told `input: true`; a firmware that doesn't know the keys ignores
them, and one that doesn't say `input` is a screen without touch.

Browser screens speak the same `INPUT` and `SET` (`packages/web/src/viewer/`).
No ESP32 firmware sends `INPUT` yet.

## Brightness and temperature

Firmware 0.1.2 adds two optional fields, still protocol 1. A side that
doesn't know them ignores them: Kiosko 0.2.10 and older never send `bright`
and don't read `tempC`, and firmware 0.1.1 ignores a `bright` in `SET`.

- **`SET bright`**: the backlight, 0–100 in perceived brightness (0 = off).
  The screen applies it at once and keeps it in NVS, so it stays without
  Kiosko and after a restart. Kiosko pushes it on every connection when the
  screen's config has `device.brightness`; without one, the screen keeps
  its own (70 % by default, or what its setup page set).
- **`STATE bright`**: the brightness it has. Kiosko only offers the control
  for screens that say it.
- **`STATE heapMin`, `heapLargest`** (0.1.3): the lowest free heap since
  boot and the largest free block, in bytes, for diagnosis.
- **`STATE tempC`**: the chip's own temperature sensor, °C with one
  decimal. It reads it every 5 s and sends `STATE` every 30 s on its own, so
  Kiosko sees it change. `status.json` has it too.

### Dimming (firmware 0.1.4)

The screen keeps the shown brightness apart from the saved one. Kiosko dims
it for a while without writing to flash:

- **`SET dim`**: 0–100 (0 = backlight off) for now, or `-1` to go back to
  the saved brightness. It lasts as long as the session: when Kiosko goes
  away the screen lights up again at its own brightness, and on every
  connection Kiosko sends it again if it still applies. The screen's own
  pages (a pairing code, the BOOT hint, an update) always show at the saved
  brightness, even while dimmed.
- **`STATE dim`**: the dimming in force, `-1` for none. Firmware that says
  it can dim; Kiosko only offers night mode for screens that say it.

Kiosko dims a screen (`packages/core/src/remote/backlight.ts`):

- to **0 while it shows the screen black**: switched off from Home
  Assistant or the API, asleep (`sleepWhenIdle`), or disabled;
- to the **night brightness** in the screen's night window
  (`device.night: {"start":"22:30","end":"07:00","brightness":10}`, local
  time, start after end goes across midnight, like an alert's quiet hours);
- never while an alert has the panel: it shows at the saved brightness.

Firmware 0.1.3 and older ignore `dim`: a paused screen still gets the black
picture, with the backlight on, and there is no night mode.

## Firmware updates

Every Kiosko release carries the firmware built from the same commit, as
`kiosko-screen-<fw>-<board>.bin` (the app, for an OTA) and `…-full.bin`
(everything, for USB at 0x0), each with a `.sha256`. Kiosko knows the
firmware version it brings (`SCREEN_FIRMWARE` in
`packages/core/src/remote/firmware.ts`, kept equal to
`firmware/esp32-screen/version.txt` by a test). When a paired screen says an
older `fw` for a board it has an image for, the editor offers *Update
firmware to X*. On that click, and only then, Kiosko downloads the app image
from **its own version's** GitHub release, checks it against the release's
`.sha256` and sends it with `OTA_BEGIN`/`OTA_DATA`/`OTA_END` like a file
chosen by hand. Without GitHub (offline, a development build without a
release) it says so and nothing is sent; *Update firmware…* with a file from
the release page still works.

## Resync

The screen is not always there: unplugged, off the Wi-Fi, rebooting.

- The driver reconnects with an exponential pause (1 s, 2 s, 4 s… up to
  30 s, with jitter). The screen announcing itself again over mDNS ends the
  pause at once.
- While the screen is away, the editor shows it as *offline*, not as an
  error, and the log gets one line per change, not one per retry.
- While it is away (offline after a try, or not paired) its `presence` is
  `absent` and the runtime pauses the screen: nothing is composed, painted
  nor encoded for it until the session is up again (see presence.ts and
  docs/usb.md). Before the first try it is `unknown` and painted as usual.
- On every (re)connection:
  1. The screen reports its state.
  2. Kiosko pushes its settings: **Kiosko's screen config is the truth** for
     the rotation, the language of the screen's own pages, and its time zone
     as a POSIX TZ string.
  3. Kiosko sends the **current frame at once** (in parts: the picture
     rebuilt from what it kept, after a RESET).
- If the screen's rotation changed while it was away, Kiosko's own wins.
  Without Kiosko, the screen keeps the last one it was given.
- When the screen draws over Kiosko's frame (a pairing window, a BOOT hint),
  it asks for the frame again (`STATE resend:true`). A screen that takes
  parts gets the picture rebuilt, after a RESET.

## Orientation

Rotation (0/90/180/270) is applied **on the screen** through the ST7789's
MADCTL, at no cost. For `remote` screens Kiosko doesn't turn the picture
(`paintTurn`): it sends the page as the editor shows it and pushes the
screen's `rotate`.

Its sense matches Kiosko's own turning for USB panels: the picture turned
`rotate` clockwise. As with any panel, 90 and 270 differ by which way the
board stands. If the picture comes out upside down, flip it in the editor.

## On the screen

- **Idle page.** After 15 s without Kiosko (configurable with `SET idle`),
  the screen shows its own page: the time (SNTP, with the time zone Kiosko
  gave it), its name, `kiosko-<id>.local`, its IP and *Waiting for Kiosko*.
  If it isn't paired yet, it says *Not paired yet: add it in Kiosko*. While
  pairing, it shows the code in large digits with a countdown.
- **LED.** Off normally. Kiosko drives it while one of its alerts has the
  screen: critical blinks red, warn is amber, info is blue. The screen's own
  uses come first: blue blinking while pairing, purple while in setup.
- **Provisioning.** With no Wi-Fi saved, or no connection within 20 s, the
  screen opens its own WPA2 network `Kiosko-<id>-setup`. Its password (8
  digits, new each time) is shown on the glass. A captive page at
  `http://192.168.4.1` sets the Wi-Fi network, the screen's name and its
  time zone. It also takes a firmware upload. That page only answers on the
  setup network.
- **BOOT button.**
  - Short press: opens pairing for 2 minutes on a paired screen (or cancels
    a pairing in progress).
  - Hold 5 s: forget the pairing.
  - Hold 10 s: forget the pairing and the Wi-Fi, and restart in setup.
- **OTA.** Only over an authenticated session, or from the setup page
  (physical presence: the password on the glass). The image is checked
  against the SHA-256 Kiosko sent and by ESP-IDF's own image checks. With
  rollback on, a new firmware must be on the Wi-Fi with its server up for
  30 s, or it restarts into the previous one. A firmware that came by
  Kiosko's OTA, or the first one after another firmware, must also have had
  an authenticated Kiosko session within 10 minutes. An update Kiosko can't
  talk to does not stay.
