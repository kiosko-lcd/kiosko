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
- **HTTPS when nothing may travel unencrypted**: with a certificate Kiosko
  makes, or your organization's. See [HTTPS](#https-encrypted-pages).
- **Sound**, when you turn it on: a chime and a short sentence read aloud,
  for a waiting room's calls or an alert. See [Sound](#sound).

## Turn on network screens

They are off until you switch them on. In the editor, **Screens**, the last
entry of the list: **Network screens (browsers)**. Turn it on, and choose:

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
again** on that screen's **Connection** tab.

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
alert, does nothing. The next tap counts. A widget that only repaints as
time passes (a clock ticking, a stopwatch counting) has not changed: a tap
on it counts at once.

On the page:

- While it isn't full screen, the first tap only makes it full screen, as
  before. Holding still opens its menu, and the top right corner is still
  the page's.
- A tap is a finger down and up within half a second, without moving: a
  drag or a long press is not sent. A mouse click counts.
- A ring marks the point at once; the new picture follows a moment later.
- Taps on the black bars around the picture are ignored.

Each screen changes what a tap does, and the wait after a change, in the
editor: **Screens → Touch**. **Navigate** (the default) only changes what is
seen: the list above, and widgets that show something else when tapped (a
list's next page, a day of the forecast). **Everything** also hands the tap
to widgets whose tap does something (start a stopwatch, add a point, switch
on a light); with **Navigate**, a tap on them only shows the next widget or
page, and they don't say "Tap to…". **Off** ignores taps. The rest is in the
config file (every field optional):

```json
"touch": { "mode": "navigate", "holdMs": 60000, "wakeMs": 30000, "settleMs": 700, "alerts": "dismiss", "feedback": true }
```

`"mode": "off"` ignores taps; `"alerts": "none"` leaves alerts alone;
`"feedback": false` drops the ring; `"settleMs": 0` drops the 0.7 s rule.

In the editor, **Tap** on a screen's live picture (Screens) taps any screen
with the mouse and says what the tap did: handy to try it without a tablet.

Only a paired browser can tap: taps travel encrypted, in the same session
as the picture.

## Sound

A browser screen can play sound: a short chime and, when asked, a sentence
read aloud by the browser's own voice, in Kiosko's language. It is what a
waiting room needs: a call chimes, and the TV says "Ticket A 42, room 3".

- **Turn it on per screen**: its **Alerts** tab → **Sound: chimes and spoken calls**,
  and its **Volume**. **Test the sound** plays a chime and "Sound test" on
  it now, whether the switch is on or not.
- **What plays**: an alert with `sound` when it takes the screen over
  (`chime`, or `speak` to read its title too); and a widget that asks for
  one: the [waiting room](https://github.com/kiosko-lcd/kiosko-plugin-waiting-room)'s
  calls (for plugins: [plugins.md](plugins.md#sound)). Each plays once per
  screen, and nothing more than a minute old: a restart, or a screen that
  comes back, doesn't repeat old calls.
- **Quiet hours**: the screen's quiet hours (**Full-screen alerts**) silence
  it too, except a critical alert. A screen switched off is silent.
- **The first touch**: a browser plays nothing until someone has touched
  the page (its autoplay rule). A screen with a sound waiting shows **Tap to
  turn the sound on**; one tap and it plays (the last one, if it came less
  than half a minute ago). Touch it once when you set the screen up, and
  after a reload. The page's menu (hold) has **Turn the sound on** too, which
  plays a chime to check. A kiosk browser set to allow autoplay (Chrome with
  `--autoplay-policy=no-user-gesture-required`, Fully Kiosk's *Autoplay
  videos*) needs no touch.
- **The voice** is the device's: its text-to-speech voice for that language
  (Android: Settings → System → Languages → Text-to-speech output). Without
  one, the browser uses another or says nothing; the chime plays anyway.
- **The chimes** are made by the page (no sound files): `ding`, `dingdong`
  (calls, by default) and `soft`. Alerts: `soft` for info, `dingdong` for a
  warning, `ding` for a critical one.
- **Never names**: what is read aloud is tickets and destinations; the
  waiting room never says a name, and a plugin must not either.
- USB panels and Wi-Fi screens (ESP32) have no speaker: they ignore it. A
  page opened before Kiosko 0.2.26 plays nothing: reload it (the screen's
  **Alerts** tab says so).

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

- **Wake Lock**, where the browser allows it: only on secure pages
  (`https` with a certificate the device trusts, see
  [HTTPS](#https-encrypted-pages), or `http://127.0.0.1`, see
  [Cable mode](#cable-mode-android-on-usb)). A page at `http://192.168.x.x`
  is not one of them.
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
4. On the tablet, open `http://127.0.0.1:7429/` (`https://` with
   [HTTPS](#https-encrypted-pages) on) and pair it as above.

`adb reverse` lasts until the cable is unplugged or the tablet restarts: run
it again then (a small script or a udev rule can do it).

## HTTPS (encrypted pages)

Where nothing may travel unencrypted on the network (the rules of a
hospital, an office, a waiting room with screens on the walls), turn on
HTTPS: the page, its script and the WebSocket then go over TLS, on the same
port. Without it, the pictures and taps are already encrypted between Kiosko
and each paired browser (see [Security](#security)), but the page itself
travels as plain http.

HTTPS also makes it a secure page: once the device trusts the certificate,
**Wake Lock** keeps the screen on.

In the editor, **Screens → Network screens → Encryption (HTTPS)**:

- **Off**: plain http, as before.
- **On, with Kiosko's own certificate**: nothing to prepare. See
  [Kiosko's own certificate](#kioskos-own-certificate).
- **On, with my certificate**: a certificate and key you give. See
  [Your own certificate](#your-own-certificate).

The page's address is then `https://192.168.1.20:7429/`. In the config file:

```json
"networkScreens": {
  "enabled": true, "host": "0.0.0.0", "port": 7429,
  "tls": { "mode": "self-signed", "names": ["screens.example.lan"] }
}
```

```json
"tls": { "mode": "files", "cert": "/etc/kiosko/screens.pem", "key": "/etc/kiosko/screens.key" }
```

### Kiosko's own certificate

Kiosko makes, in its folder (`tls/`, next to `config.json`):

- a small **certificate authority** of its own (`ca.crt`, valid for 10
  years), and
- with it, the server's **certificate**, for this computer's host name
  (`desk-pc` and `desk-pc.local`), its addresses and the **Other names** you
  give (its name in your network's DNS, e.g. `screens.example.lan`). It is
  valid for 397 days; Kiosko makes a new one by itself a month before it
  ends, and when this computer gets a new address.

Browsers don't know that authority, so they warn (*Your connection is not
private*) until the device trusts it. Either:

- **Install the authority on the device**, once. Its browser then opens the
  page without a warning, and Wake Lock works. The editor shows the
  authority's fingerprint (SHA-256), a button to download it, and the address
  to open on the device itself, `https://<address>:7429/ca.crt`, with a QR
  code (the browser warns that one time: go ahead). Check that the
  fingerprint the device shows is the editor's before you install it.
  - **Android**: *Settings → Security → Encryption & credentials → Install a
    certificate → CA certificate*, and pick `kiosko-ca.crt` from Downloads
    (makers move this menu around: search the settings for "certificate").
    Chrome trusts it at once. Firefox for Android only with its *Use third
    party CA certificates* setting.
  - **iPad, iPhone**: open the address in Safari and allow the download;
    then *Settings → General → VPN & Device Management*, install the
    profile, and *Settings → General → About → Certificate Trust Settings*:
    turn on full trust for it.
  - **Windows** (a PC as a screen): open the file, *Install Certificate →
    Local Machine → Trusted Root Certification Authorities*. On a domain, the
    IT department can deploy it with a group policy.
  - **macOS**: open the file, and in *Keychain Access* set it to *Always
    Trust*.
  - **Fire TV** and other devices that can't install one: use your own
    certificate, or accept the warning.
- **Or accept the warning** on the device (*Advanced → Proceed*). The page is
  still encrypted, but the browser marks it as not secure, may ask again
  after a restart, and may refuse it Wake Lock. Installing the authority is
  better.

The authority is **fenced**: it can only vouch for this computer's names,
the names given when it was made, the addresses of local networks (`10.x`,
`172.16–31.x`, `192.168.x`, `100.64–127.x`, link-local and their IPv6
counterparts) and the public addresses this computer had then. A device
that installs it trusts it for nothing else, even if someone copied its
key. (A browser that doesn't read the fence still takes its certificates:
install it only on the devices that show screens.) Its key stays in
Kiosko's folder, readable by your user only.

A name, or a public address, added later is outside the fence: the editor
lists it as not covered. **New authority** makes another one that covers it,
and every device must install the new one. Use it too if the key may have
been copied.

### Your own certificate

A certificate from your organization's certificate authority (which its
devices already trust, through MDM or a group policy), or from a public one
such as Let's Encrypt (for a name in public DNS, with a DNS challenge):

- **Certificate file**: PEM, the server's certificate first and the
  intermediate ones after it (a `fullchain.pem`), or a PKCS#12 bundle
  (`.pfx`, `.p12`) that has its key.
- **Private key file**: PEM. Not needed with a `.pfx`, or with a PEM that has
  both.
- **Passphrase**, if the key or the bundle has one.

The certificate must cover the name or the address the screens open (e.g.
`https://screens.example.lan:7429/`): the editor lists the addresses it
doesn't cover, and offers the certificate's names as the page's address.
Kiosko runs as your user, who must be able to read both files (Let's Encrypt
keeps its files readable by root only: copy them with a deploy hook,
`certbot renew --deploy-hook …`).

Kiosko looks at the files every minute: replaced ones (a renewal) are served
from then on, without a restart and without dropping the screens. If the new
ones don't load (a key that isn't the certificate's, halfway through a
copy), it keeps serving the previous one and the editor says why. The editor
also warns two weeks before the certificate expires.

### What changes with HTTPS

- **Nothing in plain http.** A browser that opens `http://…:7429/` gets
  nothing: the connection is closed. Unless you turn on **Redirect http://
  to https://**: then it gets a redirect to the same address over https,
  and nothing else. If the certificate can't be loaded (a missing file, a
  wrong passphrase), the server doesn't listen at all, never plain http
  instead; Kiosko tries again every minute.
- **Pair the browsers again.** To a browser, `https://…` is another site
  than `http://…`, with storage of its own: each browser that was paired
  opens the new address and shows a code; pair it with **Pair again** on its
  screen. A page left open on the http address follows the redirect by
  itself (when it is on).
- **Cable mode** works too: open `https://127.0.0.1:7429/` on the tablet.
- **A browser that refuses the certificate** (it breaks off the connection)
  shows up in the editor, with its address and when: a device still to set
  up.
- **The key exchange is post-quantum** with a browser that offers it (recent
  Chrome, Edge, Firefox and Safari do): X25519MLKEM768, so what is recorded
  today can't be read later by breaking X25519. It needs a Node whose OpenSSL
  is 3.5 or later (`node -p process.versions.openssl`); an older browser gets
  X25519 as before. What a screen shows is sealed by its own protocol anyway
  (protocol 2, with ML-KEM too); HTTPS covers the page itself.

### The rest of Kiosko on the network

For a network where nothing may travel unencrypted:

- **The editor** and its API listen on `127.0.0.1`: they never leave this
  computer. To use it from another one, bring it over SSH: `ssh -N -L
  7420:127.0.0.1:7420 you@kiosko-machine`. Don't open it to the network
  with `--host`: its sessions travel in plain HTTP there.
- **Wi-Fi screens** (ESP32) encrypt every message after pairing
  (ChaCha20-Poly1305, see [remote-screens.md](remote-screens.md)).
- **Pushes** from scripts go to the editor's port: on this computer, or
  through an SSH tunnel. With **Pushes from the network** on, other
  computers push to this server instead, over its HTTPS
  ([rest-webhook.md](rest-webhook.md#from-another-computer)).
- **Home Assistant** over MQTT: give an `mqtts://` broker
  ([homeassistant.md](homeassistant.md)).
- **Plugins** fetch their data from the addresses they are given (most are
  `https` services); a URL you type in a widget is used as written.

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
- **An Echo Show**, Amazon's Alexa speakers with a screen, in its Silk
  browser: see [An Echo Show](#an-echo-show-alexa).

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

- **The editor warns** when a screen's tiles stay in the same place for more
  than 10 minutes with a small pixel shift, on the screen's summary and its
  **Picture** tab, and fixes it in one click: a mirrored page taking turns
  with it every 25 seconds, or a 6-pixel shift.
- *Pixel shift (anti burn-in)*, on the screen's **Picture** tab, moves the
  picture a little every 8 minutes. On a phone 2 pixels is little: in the config file,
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

## An Echo Show (Alexa)

An Echo Show, Amazon's Alexa speaker with a screen, shows a Kiosko screen in
its own browser, Silk, with nothing to install on it. Tried on an Echo Show
5: the picture filled the screen, it stayed on Kiosko without going back to
Alexa's home screen, and a tap dismissed an alert. The other Echo Shows with
Silk (8, 10, 15) should work the same way; not tried yet.

1. [Turn on network screens](#turn-on-network-screens) and leave HTTPS
   off: the Echo can't install Kiosko's certificate, so it opens the plain
   `http://` address.
2. Say "Alexa, open Silk", and type the address the editor shows, e.g.
   `http://192.168.1.20:7429/`. The page shows the pairing code.
3. Type the code in the editor, as for any browser
   ([Add a browser](#add-a-browser)).
4. Tap the picture to go full screen. Kiosko takes the size by itself:
   960×480 on an Echo Show 5 (960×380 while Silk's bar is showing),
   1920×1080 on an Echo Show 15.

Good to know:

- **After a restart or a power cut** Silk doesn't open by itself: say
  "Alexa, open Silk" again and open the page (it is in Silk's history). It
  is still paired: no new code.
- **Alexa still works**: while it answers or shows something, it covers
  the page; Kiosko's picture comes back afterwards.
- **Only plain http**, so no Wake Lock: the page keeps the screen on with
  its muted video (see [Keeping the screen on](#keeping-the-screen-on)).
- **A small screen**: the Echo Show 5's 960×480 takes three or four tiles
  you can read from a desk; for news or a calendar, give them a wide tile.
- **Why not an Alexa skill**: a skill runs in Amazon's cloud, which would
  have to reach your Kiosko from the internet, and it closes after a short
  while. The browser needs neither.

## Security

What the network-screens server exposes, to anyone on your network:

- the viewer page (its HTML, script, style and icon);
- a WebSocket where a browser either proves it has a pairing key or waits to
  be paired, showing a code;
- with [Kiosko's own certificate](#kioskos-own-certificate), its authority's
  certificate (`/ca.crt`), which holds no secret;
- only with **Pushes from the network** on (off by default): `POST` (or
  `PUT`) `/api/push/<name>`, each with its push name's token and the same
  limits as on the editor's port, and the reception page (`/call/`), which
  holds no secret either ([rest-webhook.md](rest-webhook.md#from-another-computer)).
  Reading or forgetting a push stays on the editor's port; an address that
  sends ten wrong tokens in a minute waits for the rest of it.

Everything else answers 404. It is a separate server, not the editor's with
fewer permissions: it has no route to the editor, its API, the config, the
logs or the plugins, and the editor keeps listening on 127.0.0.1 only.

How browsers are trusted:

- **Pairing** is SPAKE2 together with ML-KEM-768 (the same as the ESP32
  screens', protocol 2), on the code the browser shows: someone must read it off the screen and type it in the
  editor. A wrong code gives nothing away, makes the browser draw a new one,
  and makes the next attempt wait (5 s, doubling up to a minute).
- **Sessions**: on every connection both sides prove they have the key
  over fresh nonces and agree on a fresh ML-KEM-768 secret, then every
  message is sealed with ChaCha20-Poly1305 under keys made from both for
  that connection: what is recorded today can't be opened later by breaking
  elliptic curves with a quantum computer. A browser paired before Kiosko
  spoke protocol 2 keeps its key (its sessions get the ML-KEM secret too);
  pair it again to make the key itself quantum-safe. A page from before
  reloads itself to the new viewer. A browser without a valid key gets
  no frame; a message that doesn't open ends the session.
- **Limits**: 32 connections at once, 4 WebSockets per address, 8 browsers
  waiting, 4 KB per message from a browser; a page from another site can't
  open the WebSocket.
- **Revoking**: *Revoke* on the screen's **Connection** tab drops the key from the config
  and tells the browser to forget it; it goes back to showing a code.
  *Forget the pairing* in the page's menu does the same from the tablet.
- **HTTPS**, when on ([HTTPS](#https-encrypted-pages)): TLS 1.2 or later
  around all of the above, and nothing in plain http on the port (or only a
  redirect). Kiosko sends no `Strict-Transport-Security` header: a browser
  that got one would never again let anyone past a certificate warning for
  that name, on any of its ports.

What it does not protect against:

- Without [HTTPS](#https-encrypted-pages), the page is served over plain
  HTTP: someone who can tamper with your local network's traffic could serve
  a modified page to the tablet. HTTPS with a certificate the device trusts,
  cable mode, or a network you trust, avoids that. (A device that only
  accepted a certificate warning can't tell Kiosko's certificate from
  another's.)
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
  Kiosko, or the browser's storage was cleared. Pair it again. Also after
  turning HTTPS on or off: the page is another site to the browser then.
- **A certificate warning, or nothing at all, with HTTPS on**: open the
  `https://` address, not `http://`. Install Kiosko's authority on the device
  ([Kiosko's own certificate](#kioskos-own-certificate)), or check that your
  certificate covers the address you open (the card lists the ones it
  doesn't, and the browsers that refused it).
- **No sound**: is the screen's **Sound** on, and outside its quiet hours?
  Touch the screen once (**Tap to turn the sound on**). **Test the sound**
  on its **Alerts** tab: "no page that plays sound" means an old page, reload it.
  Still silent: the device's media volume, and a text-to-speech voice for
  the language.

The messages are in
[packages/core/src/browser/protocol.ts](../packages/core/src/browser/protocol.ts):
the remote screen protocol's ([remote-screen.md](remote-screen.md)) over a
WebSocket, with the browser connecting and speaking first. The viewer takes
frames in parts, each shown at its moment on a clock shared with Kiosko
([Frames in parts](remote-screen.md#frames-in-parts)): a tablet gets only
what changes (a ticking clock is a few KB, not a whole picture), and a
reload shows the picture again at once. A viewer that plays sound says
`sound: 1` in its INFO, and gets CUE `{chime, say, lang, vol}`, sealed like
the rest; older viewers never get it.
