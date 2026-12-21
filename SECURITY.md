# Security

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately, by email to
[**security@kioskolcd.dev**](mailto:security@kioskolcd.dev), or on GitHub:
[**Security → Report a vulnerability**](https://github.com/kiosko-lcd/kiosko/security/advisories/new)
in this repository, or in the repository of the plugin it affects
(`kiosko-lcd/kiosko-plugin-*`, each has the same button).

Say what is affected (Kiosko's version, the plugin and its version), how to
reproduce it and what an attacker gains. The advisory is published with
the fix.

## What is supported

The latest release of Kiosko (npm `kiosko`, the Windows installer) and of
each official plugin. Fixes are not backported.

## Worth knowing

- **Plugins run with your user's rights.** What a plugin declares
  (`permissions`: hosts, programs, files) is shown before you install it,
  but it is a promise, not a fence. Install plugins you trust.
- **The editor listens on 127.0.0.1** by default, and its API only accepts
  changes that carry the `X-Kiosko` header (no cross-site forms). Exposing
  it with `--host` to a network hands that network the editor.
- **Network screens** (browsers showing a screen) are off until you turn
  them on; then a separate server serves the screen page alone, and each
  paired browser's frames are encrypted. With HTTPS on (Kiosko's own
  certificate or yours), everything on that port is, and nothing is served
  in plain http: see
  [browser-screens.md](docs/browser-screens.md#https-encrypted-pages).
- **Configs from elsewhere** (one an AI wrote, someone else's): `kiosko
  config import <file>` lists every value that runs a program, contacts a
  host or reads a path before applying it.
- **Dependencies are audited before every release.** Known
  vulnerabilities and npm registry signatures, of Kiosko and of the plugins
  its installer includes, are checked on every change, every week and before
  anything is published (`scripts/audit.mjs`); Dependabot's alerts are on.
  The Docker image is scanned for known vulnerabilities (Grype) before it
  is pushed, and the published one every week.

## Contact

Vulnerabilities: security@kioskolcd.dev. Anything else (the website, the
npm packages): info@kioskolcd.dev.
