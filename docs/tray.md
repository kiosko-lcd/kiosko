# Kioskito in the tray

`kiosko tray` puts Kioskito's head in your desktop's tray, next to the clock:

- **A click opens the editor**, wherever Kiosko listens. If another program
  held port 7420 when Kiosko started, Kiosko took the next free one and wrote
  it next to its config (`config.json.running.json`); the tray reads it there.
- **Its face says how things are:** a smile while Kiosko runs, surprise with a
  dot of the alert's colour (blue, amber, red) while an alert is on, and asleep
  in grey while no Kiosko answers.
- **Each alert comes as a notification**, once: *Open the editor*, *Snooze*
  (10 minutes, as on the panels) and, when the alert can be dismissed, *Seen*.
  A snoozed alert is told again when its snooze is over; a restart of Kiosko
  doesn't tell them all again.

The tray only follows the Kiosko of its config: another program on the port
is not taken for it.

## Linux

```sh
kiosko tray install     # start it with every desktop session
kiosko tray &           # and now
kiosko tray uninstall   # stop starting it
```

`install` writes `~/.config/autostart/kiosko-tray.desktop`. With
`--config file` it follows the Kiosko of that config.

The icon is a StatusNotifierItem on the session's D-Bus: KDE, Xfce,
Cinnamon, MATE and Budgie show it as they are. GNOME shows it with the
AppIndicator extension, which Ubuntu ships turned on; elsewhere install
*AppIndicator and KStatusNotifierItem Support*. Without a tray the
notifications still come, and the icon appears when a tray does.

## Windows

The installer has a box for it, ticked: *Show Kioskito in the notification
area*. With Kiosko from npm, or to change your mind later:

```bat
kiosko tray install     :: start it at every sign-in, and now
kiosko tray uninstall   :: stop it, and stop starting it
kiosko tray             :: run it from this terminal
```

A click on Kioskito opens the editor; the right button shows the menu (open
the editor, the alerts, remove it from the taskbar). An alert comes as a
Windows notification; a click on it opens the editor. Snoozing an alert or
marking it seen is done in the editor: Windows' plain notifications have no
buttons.

`install` registers a scheduled task, *Kiosko Tray*, that runs at sign-in
with your rights through `kioskow.exe`, the windowed Node that starts Kiosko
(no console window). The icon is drawn by `kiosko-tray.exe`, a small program
of Kiosko's own on .NET Framework 4, which every Windows since 8 has: its
source is `packages/server/native/windows-tray/KioskoTray.cs`, and
`node scripts/build-tray-helper.mjs` builds it. Windows hides new icons
behind the arrow by the clock at first; drag Kioskito next to the clock to
keep it in sight.

## macOS

```sh
kiosko tray install     # start it at every login, and now
kiosko tray uninstall   # stop it, and stop starting it
kiosko tray             # run it from this terminal
```

Kioskito sits in the menu bar. A click shows the menu, as with every menu
bar item: open the editor, the alerts, and remove it from the menu bar. An
alert comes as a notification from *Kiosko*; a click on it opens the editor.
The first one asks whether Kiosko may send notifications. If you said no,
turn them on in System Settings, Notifications, Kiosko.

`install` writes the LaunchAgent `~/Library/LaunchAgents/dev.kiosko.tray.plist`
(log in `~/Library/Logs/kiosko-tray.log`). It starts the tray again only if
it crashes: *Remove from the menu bar* ends it until the next login.

The icon is drawn by `kiosko-tray.app`, a small AppKit app of Kiosko's own
with no Dock icon, for Apple silicon and Intel, macOS 11 or later. Its source
is `packages/server/native/macos-tray/KioskoTray.swift`. It is signed ad hoc,
not by Apple: npm doesn't mark what it installs as downloaded, so Gatekeeper
doesn't stop it. The npm package carries the one the CI built on a Mac from
these sources (the *macOS tray helper* workflow); on a Mac,
`node scripts/build-tray-helper.mjs macos` builds it.
