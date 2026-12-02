# Browser screens (tablets, phones)

> **New, experimental.** Any browser on your network can show a Kiosko screen
> full-screen: an old tablet on the wall, a spare phone on the desk. No
> hardware to buy and no firmware: open an address, type a code in the editor,
> done. For small Wi-Fi displays with Kiosko's own firmware, see
> [remote-screens.md](remote-screens.md).

What you get:

- **Pairing with a code.** The browser shows a 6-digit code; you type it in
  the editor. Only a browser you paired gets pictures, and they travel
  encrypted.
- **It follows the device.** The screen takes the size of the browser's
  window and turns when the tablet turns.
- **It comes back by itself.** After the tablet sleeps, the Wi-Fi drops or
  the page is reloaded, it reconnects without pairing again and shows the
  current picture at once.
- **The editor stays private.** Browsers talk to a second, small server that
  serves only the screen page; the editor keeps listening on this computer
  only.

## Turn on network screens

They are off until you switch them on. In the editor, **Screens**, at the
bottom: **Network screens (browsers)**. Turn it on, and choose:

- **Listen on**: *The local network* (every interface, the usual choice),
  *This computer only* (for a tablet on a USB cable, see
  [Cable mode](#cable-mode-android-on-usb)), or one address of this computer.
- **Port**: 7429 unless that one is taken.

The card then shows the address to open (one per network interface of this
computer) and a QR code of it.

In the config file it is:

```json
"networkScreens": { "enabled": true, "host": "0.0.0.0", "port": 7429 }
```

Your firewall must let the tablet reach that port (on Windows, allow Node.js
on private networks when it asks).

## Add a browser

1. On the tablet or phone, open the address the editor shows, e.g.
   `http://192.168.1.20:7429/` (or scan the QR code). The page shows a big
   6-digit code and, under it, what the browser is and 4 characters of its
   id.
2. In the editor: **Screens → Add screen → Browser (tablet, phone…)**. The
   browsers waiting to be paired are listed, with their size and address.
3. Pick yours (when only one is waiting it is already picked) and type its
   code. A wrong code is refused, the browser shows a new one, and the next
   try has to wait a little (longer after each wrong code).
4. A new screen appears, with the browser's size and its first page. Edit it
   like any other.

Tap the page to go full screen. Hold anywhere (or tap the top right corner)
for its menu: full screen, and forgetting the pairing.

To pair a browser to an existing screen instead of a new one, use **Pair
again** on that screen's card.

While no browser shows a screen (the tab closed, the tablet asleep or off
the network), Kiosko paints nothing for it, as for a panel that is
unplugged; when a browser comes back it gets a fresh picture at once.

## Touch

A tap on the picture goes to Kiosko, which decides what it does, in this
order:

1. **An alert** on the screen: dismissed, on every screen (as **Seen** in
   the editor). A critical one asks for a second tap within 3 seconds
   ("Tap again to dismiss"). One that can't be dismissed stays.
2. **A screen asleep** (*Black panel when everything is idle*): it wakes for
   30 seconds, and the tap does nothing else.
3. **An interlude**: cut short, back to the page (not one played from
   **Play**).
4. **A tile with more than one widget**: its next widget.
5. Anything else: **the next page**.

What a tap chose stays for a minute, and the pages stop taking turns
meanwhile: someone is looking. Then they take turns again (a pinned page
comes back).

If what was under the finger had just changed by itself (the tile's widget
turned, the page changed or an alert came up less than 0.7 s before), the
tap doesn't act on the new thing: it brings back what was there, or, on an
alert, does nothing. The next tap counts.

On the page:

- While it isn't full screen, the first tap only makes it full screen, as
  before. Holding still opens its menu, and the top right corner is still
  the page's.
- A tap is a finger down and up within half a second, without moving: a
  drag or a long press is not sent. A mouse click counts.
- A ring marks the point at once; the new picture follows a moment later.
- Taps on the black bars around the picture are ignored.

Each screen can change this in the config file (every field optional):

```json
"touch": { "mode": "navigate", "holdMs": 60000, "wakeMs": 30000, "settleMs": 700, "alerts": "dismiss", "feedback": true }
```

`"mode": "off"` ignores taps; `"alerts": "none"` leaves alerts alone;
`"feedback": false` drops the ring; `"settleMs": 0` drops the 0.7 s rule.

In the editor, **Tap** on a screen's live picture (Screens) taps any screen
with the mouse and says what the tap did: handy to try it without a tablet.

Only a paired browser can tap: taps travel encrypted, in the same session
as the picture.

## Size and orientation

With **Follow the browser's size** on (the default), the screen takes the
size of the browser's window in device pixels (the longer side at most
1920) and turns between landscape and portrait when the device does, with
its pages laid out again as for any panel you turn. Small changes (an
address bar coming and going) are ignored. Turn it off to keep a size you set
yourself: the browser then shows the picture as big as it fits.

## Keeping the screen on

Browsers let the screen sleep unless the page asks them not to. The page
does what it can:

- **Wake Lock**, where the browser allows it: only on secure pages (`https`,
  or `http://127.0.0.1`, see [Cable mode](#cable-mode-android-on-usb)). A page
  at `http://192.168.x.x` is not one of them.
- Elsewhere, a **tiny muted video** that keeps playing, which keeps most
  mobile browsers awake (Chrome counts it whatever its size: it plays a
  stream made by the page). Some don't count a muted video: then use one of
  the options below.

The page's menu says which one is working. More reliable, whatever the
browser:

- The device's own setting: the longest screen timeout; on Android,
  *Developer options → Stay awake* keeps it on while charging.
- A **kiosk browser app** (on Android, apps such as Fully Kiosk Browser; on
  iPad, *Guided Access* with *Auto-Lock: Never*): full screen, kept awake,
  restarted on boot. Point it at the page's address.
- Adding the page to the home screen opens it without the browser's bars.

## Cable mode (Android on USB)

An Android tablet on a USB cable can reach Kiosko without any network at
all, and as a secure page (so Wake Lock works):

1. On the tablet, enable *Developer options → USB debugging*; plug it in and
   accept the computer.
2. In the editor, set network screens to listen on **This computer only**
   (`"host": "127.0.0.1"`): nothing is exposed to the network.
3. On the computer, run `adb reverse tcp:7429 tcp:7429`.
4. On the tablet, open `http://127.0.0.1:7429/` and pair it as above.

`adb reverse` lasts until the cable is unplugged or the tablet restarts: run
it again then (a small script or a udev rule can do it).

## An old phone or tablet as a screen

A phone or tablet you no longer use makes a good screen on a wall or a desk,
on all day. What to know before you leave one there for months.

### Which devices work

The page needs Chrome 80, Firefox 78 or Safari 14 or later (its crypto is
plain JavaScript, which an older browser can't run).

- **Android 5 or later, with Chrome updated** from Play: the newest Chrome
  for Android 5 is 95, for 6 it is 106, for 7 it is 119, for 8 and 9 it is
  138. On Android 4.4 only the Chrome app (81) is new enough: not worth it.
- **Fire tablets** with Fire OS 7 or later (Silk is Chromium).
- **iPad Air 2, iPad mini 4, iPad (5th generation)** or later. Not the iPad
  4 or the iPad mini 2 and 3 (iOS 12).
- **A TV** with a Fire TV Stick or a Chromecast with Google TV: see
  [A TV with a Fire TV Stick or a Chromecast](#a-tv-with-a-fire-tv-stick-or-a-chromecast).

Measured on an emulated phone (720×1280) and tablet (1200×1920) with a CPU
4 to 6 times slower than a desktop's and an 8 Mbit/s Wi-Fi: what goes over
the network, how busy the page keeps the device, and what Kiosko spends
painting for it.

| Page | Network | The device | Kiosko |
|---|---|---|---|
| A clock with seconds | 3–5 KB/s | 1–2 % | 2–7 % of a core |
| A busy page (four graphs every second) | 75–130 KB/s | 2–10 % | 6–20 % |
| An animation in a small tile | 30–50 KB/s | 4–10 % | 10–20 % |
| An animation over most of the screen | 160–240 KB/s | 5–10 % | 20–45 % |
| A full-screen interlude, 12 fps | 230–430 KB/s | 12–38 % | 40 % (phone) to 110 % (tablet) |

A big tablet costs Kiosko the most while things move: lower **Max
animation fps** on its screen if Kiosko's computer is a small one.

### Chrome or a kiosk browser

**Chrome** works: open the address, pair, tap for full screen, and *Add to
Home screen* to open it without the address bar. But it doesn't start by
itself after the phone restarts, and a notification can cover the page.

**Fully Kiosk Browser** (Android 6 or later) is made for this. Set its *Start
URL* to the page's address, and turn on *Keep Screen On* and *Launch on
Boot*; *Kiosk Mode* (in the paid version) keeps people out of the rest of
the phone. It shows the page in the system WebView: keep *Android System
WebView* updated from Play.

On an iPad: *Guided Access* (*Settings → Accessibility*) keeps it in Safari,
and *Settings → Display & Brightness → Auto-Lock: Never* keeps it on.

### Android settings

- *Developer options → Stay awake*: the screen stays on while charging. (To
  see Developer options, tap *Build number* in *About phone* seven times.)
- *Display → Screen timeout*: the longest.
- *Screen lock*: none, so after a restart it goes straight to the browser.
- *Battery* (or *Apps → the browser → Battery*): *Unrestricted* or *Don't
  optimize* for the browser, so power saving doesn't cut its network.
- Android 7 and earlier: *Wi-Fi → Advanced → Keep Wi-Fi on during sleep:
  Always*.
- *Auto-rotate* off on a phone fixed to a wall: the screen follows the
  device, and should not turn when it is bumped.

### Battery care

A phone plugged in day and night for months **swells its battery**, and a
swollen battery can catch fire. Two ways out:

- **A charge limit**, where the device has one: Samsung's *Protect battery*
  (85 %), Sony's *Battery Care*, Lenovo tablets' battery protection mode.
  Turn it on and leave it plugged in.
- **A smart plug** that charges it between, say, 30 and 80 %. Home
  Assistant can drive it: the *Home Assistant Companion* app on the phone
  reports its battery level, and an automation switches the plug:

```yaml
- alias: "Kitchen phone: charge between 30 and 80 %"
  trigger:
    - platform: numeric_state
      entity_id: sensor.kitchen_phone_battery_level
      below: 30
      id: low
    - platform: numeric_state
      entity_id: sensor.kitchen_phone_battery_level
      above: 80
      id: full
  action:
    - service: "switch.turn_{{ 'on' if trigger.id == 'low' else 'off' }}"
      target:
        entity_id: switch.kitchen_phone_charger
```

A battery that has already swollen (the back bulges, the screen lifts):
unplug the phone and stop using it.

### AMOLED screens

An AMOLED screen (most phones from the last years, few tablets) **burns
in** what stays still for months: tile edges, titles, a clock. An LCD
doesn't; for a screen on all day, prefer one.

- *Pixel shift (anti burn-in)*, in the screen's settings, moves the picture a
  little every 8 minutes. On a phone 2 pixels is little: in the config file,
  give it more, `"pixelShift": { "enabled": true, "amplitude": 6, "periodMs":
  480000 }`.
- A dark theme: on AMOLED, black pixels are off.
- Off at night: an automation on the screen's *Display* switch in Home
  Assistant (see [homeassistant.md](homeassistant.md)) makes it black.
- Brightness no higher than the room needs.

### Mounting and placement

- Keep the charging port reachable, with a cable that comes out at a right
  angle, and a good 5 V charger.
- Let it breathe: no closed case, out of the sun and away from a radiator.
  Heat and charging together wear the battery fastest.
- Within good reach of the Wi-Fi: a weak signal shows as pauses in the
  animations, not in the clock.

### What the page does on its own

- Back after the Wi-Fi drops or Kiosko restarts, with the picture, without a
  reload: it tries again after about 2 s, then less often, up to every 15 s,
  and at once when the device says it is online again; a connection that
  doesn't open in 10 s is tried again.
- Hidden for 10 s (the screen off, another app in front): it lets go of the
  connection, so Kiosko stops painting for it and the phone stops taking
  frames. Back in front, the picture comes at once.
- When Kiosko is updated, a page left open loads again once, when nothing
  moves on it, to get the new page.
- The frames of an animation sent ahead are decoded a few at a time (32 MB
  at most), so a big animated tile doesn't exhaust an old tablet's memory.

## A TV with a Fire TV Stick or a Chromecast

A streaming stick makes any TV with HDMI a big screen for Kiosko. The ones
that can run the page by themselves have Android underneath, so they take
the same kiosk browser as a phone, Fully Kiosk Browser. Not tried on a real
stick yet: if you set one up, tell us how it went.

- **Fire TV** with Fire OS 7 or later (*Settings → My Fire TV → About*).
  Not the **Fire TV Stick 4K Select** or the other Fire TVs with Vega OS:
  they don't install Android apps. Their Silk browser shows the page, but
  doesn't open it by itself after a restart.
- **Chromecast with Google TV** (HD or 4K) and **Google TV Streamer**. Not
  the older Chromecasts without a remote: they only show what a phone or a
  computer casts to them.

On a Fire TV:

1. *Settings → My Fire TV → About*: select the device's name seven times,
   and *Developer options* appear in *My Fire TV*.
2. Install **Downloader** from the Appstore, and allow it in *My Fire TV →
   Developer options → Install unknown apps*.
3. In Downloader, open `fully-kiosk.com` and install Fully Kiosk Browser's
   APK.
4. In Fully: the page's address as *Start URL*, and *Keep Screen On* and
   *Launch on Boot* on. The pairing code shows on the TV; type it in the
   editor, as with a phone.
5. *Settings → Display & Sounds → Screensaver → Start time: Never*.

On a Google TV: *Settings → System → About*, select *Android TV OS build*
seven times; install **Downloader** from Google Play and allow it in
*Settings → Apps → Security & restrictions → Unknown sources*; then steps 3
and 4. With *Keep Screen On*, the ambient screensaver doesn't start.

And the TV:

- **Power the stick from its own adapter**, not from the TV's USB port:
  that one goes off with the TV, and the stick starts from scratch every
  time (*Launch on Boot* brings the page back, a minute later).
- **The TV's timers**: many turn off after a few hours without a button
  pressed (*Auto power off*, eco settings). Turn that off, or use it for the
  night: a TV draws 60–120 W, far more than a phone. Home Assistant can
  turn it off and on too.
- **OLED TVs** burn in like AMOLED phones: see
  [AMOLED screens](#amoled-screens).
- **Size**: the page asks for 1920×1080 on any TV, as much as a big tablet.
  On a small computer, lower **Max animation fps** on that screen.

## Security

What the network-screens server exposes, to anyone on your network:

- the viewer page (its HTML, script, style and icon);
- a WebSocket where a browser either proves it has a pairing key or waits to
  be paired, showing a code.

Everything else answers 404. It is a separate server, not the editor's with
fewer permissions: it has no route to the editor, its API, the config, the
logs or the plugins, and the editor keeps listening on 127.0.0.1 only.

How browsers are trusted:

- **Pairing** is SPAKE2 (the same as the ESP32 screens'), on the code the
  browser shows: someone must read it off the screen and type it in the
  editor. A wrong code gives nothing away, makes the browser draw a new one,
  and makes the next attempt wait (5 s, doubling up to a minute).
- **Sessions**: on every connection both sides prove they have the key
  over fresh nonces, then every message is sealed with ChaCha20-Poly1305
  under keys made for that connection. A browser without a valid key gets
  no frame; a message that doesn't open ends the session.
- **Limits**: 32 connections at once, 4 WebSockets per address, 8 browsers
  waiting, 4 KB per message from a browser; a page from another site can't
  open the WebSocket.
- **Revoking**: *Revoke* on the screen's card drops the key from the config
  and tells the browser to forget it; it goes back to showing a code.
  *Forget the pairing* in the page's menu does the same from the tablet.

What it does not protect against:

- The page is served over plain HTTP: someone who can tamper with your local
  network's traffic could serve a modified page to the tablet. Cable mode, or
  a network you trust, avoids that.
- The pairing key is kept in the browser's storage: whoever has the tablet
  unlocked can copy it. Revoke a tablet you lose.
- Anyone on your network can open the page, and a device may put itself in
  the list of browsers waiting; pairing still needs the code shown on *your*
  tablet. Check the address and the 4 characters before you type it.

## Troubleshooting

- **The page doesn't open**: is the card *On, port 7429*? Is the tablet on
  the same network, and does the firewall let it in? Try the other addresses
  the card lists.
- **No browser in the list**: the page must be open and showing a code. A
  tablet that slept with the page on disappears from the list after half a
  minute; wake it.
- **The picture stops when the tablet sleeps**: see
  [Keeping the screen on](#keeping-the-screen-on). It resumes by itself when
  the tablet wakes.
- **Back to a code after it worked**: the screen was revoked, or removed in
  Kiosko, or the browser's storage was cleared. Pair it again.

The messages are in
[packages/core/src/browser/protocol.ts](../packages/core/src/browser/protocol.ts):
the remote screen protocol's ([remote-screen.md](remote-screen.md)) over a
WebSocket, with the browser connecting and speaking first. The viewer takes
frames in parts, each shown at its moment on a clock shared with Kiosko
([Frames in parts](remote-screen.md#frames-in-parts)): a tablet gets only
what changes (a ticking clock is a few KB, not a whole picture), and a
reload shows the picture again at once.
