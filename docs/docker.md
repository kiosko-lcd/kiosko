# Kiosko in Docker

For a home server, a NAS or a Raspberry Pi that already runs everything in
containers: Kiosko's image is each npm release on Node 24, with the fonts for
Chinese, Japanese and Korean, published for `amd64` and `arm64`.

```sh
docker run -d --name kiosko --restart unless-stopped --network host \
  -v kiosko-data:/data ghcr.io/kiosko-lcd/kiosko:latest
```

The editor answers only with a session. Ask the container for a link that
opens it signed in (once, within a minute):

```sh
docker exec kiosko kiosko editor --print
```

and open it on that machine. On a machine you reach over SSH (a NAS, a Pi),
bring the editor to yours first, on the same port:

```sh
ssh -N -L 7420:127.0.0.1:7420 you@the-server
```

then open the link on your computer. Or open http://127.0.0.1:7420/ and type
the code `docker exec kiosko kiosko editor --code` gives. The editor listens
on `127.0.0.1` only, in the container as anywhere else.

With Docker Compose: [docker/compose.yaml](../docker/compose.yaml), then
`docker compose up -d`.

## What goes where

| | |
|---|---|
| `/data` | everything Kiosko keeps: `config.json`, the plugins installed from the store, their data, the network screens' certificates. The one volume to keep (and to back up). |
| `--network host` | the host's network, as Kiosko needs it: phones, tablets and TVs used as screens open this machine's address (the editor shows it, with a QR code), and ESP32 screens are found by mDNS. With Docker's own network they would be given the container's address, which nothing outside can reach. |
| `TZ` | your time zone (`-e TZ=Europe/Madrid`), for clocks, calendars and quiet hours. |
| `--port` | another port for the editor: `docker run … ghcr.io/kiosko-lcd/kiosko start --port 7421` (and `-e KIOSKO_PORT=7421`, for the health check). |

Other commands work the same way: `docker exec kiosko kiosko doctor`,
`docker exec kiosko kiosko plugins list`.

## Screens

- **Phones, tablets, TVs, Kindles** (browser screens): nothing more to do.
  Turn on **Screens → Network screens** in the editor and open the address
  it shows on the device.
- **ESP32 screens**: found on the network as usual.
- **USB panels**: the container needs the USB devices, and the user in it
  (`node`, uid 1000) permission to open the panel. On the host:

  ```
  # /etc/udev/rules.d/99-kiosko-lcd.rules
  SUBSYSTEM=="usb", ENV{DEVTYPE}=="usb_device", ATTR{idVendor}=="0416", ATTR{idProduct}=="540[89]", MODE="0666"
  ```

  (`sudo udevadm control --reload && sudo udevadm trigger`, then replug the
  panel), and run the container with `--device /dev/bus/usb:/dev/bus/usb`
  (in Compose, the commented `devices:` lines). See [usb.md](usb.md).
- **Frame files** for a sender running on the host: mount the folder the
  sender reads, and give that path in the screen's settings.

## Updating

A new version is a new image:

```sh
docker pull ghcr.io/kiosko-lcd/kiosko:latest
docker rm -f kiosko && docker run -d … # the same command as before
```

or `docker compose pull && docker compose up -d`. The config and the plugins
stay in the volume. The editor tells you when there is a new version, with
the command; its **Update** button stays off in the container, since
whatever it installed there would go with the container. Pin a version
(`ghcr.io/kiosko-lcd/kiosko:0.2.35`) to choose when.

## What a container doesn't see

Widgets that read this computer read the container's view of it. CPU,
memory, network and disks are the host's, but:

- **Processes and services** (`system` failed units, the `runners` plugin's
  Docker) need the host's: mount `/var/run/docker.sock` for Docker, and
  expect less than on a normal install.
- **AI agent sessions** (`agents`, `usage`, `cats`) are read from folders in
  your home: mount them read-only where the plugin's options point (for
  Claude Code, `-v ~/.claude/projects:/home/node/.claude/projects:ro`).
- **Programs on your desktop** (the `shortcuts` plugin's buttons, media keys,
  locking the screen) act on the container, not on your desktop: for those,
  install Kiosko itself.

On a desktop computer, the normal install (the Windows installer, or
`npm install -g kiosko`) is simpler and sees everything. On macOS and Windows
Docker runs in a virtual machine that can't reach USB panels nor the
network as Kiosko needs: install Kiosko itself there.
