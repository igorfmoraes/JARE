# JARE

**Just a Raw Editor**: a fast, native GNOME photo editor.

JARE sits between the heavyweight tools (RawTherapee, darktable) and the
oversimplified ones. It gives you the adjustments you actually reach for
(light, color, effects, detail, crop and rotate) with real numeric values, and
nothing else, no catalog management, no curve editors, no color-grading suite.

- **Native**: GJS and LibAdwaita, following the GNOME Human Interface Guidelines.
- **Fast**: image processing runs in a Rust engine on background threads, so
  sliders stay smooth and the interface never blocks.
- **Non-destructive**: your originals are never modified. Edits are stored
  separately and applied when you export.

## Status

Early development. Nothing is usable yet.

## Architecture

| Part   | Technology                                  |
|--------|---------------------------------------------|
| UI     | GJS, GTK 4, LibAdwaita                      |
| Engine | Rust (`jare-engine`), run as a child process |
| Bridge | Line-delimited JSON commands over stdio, preview pixels through shared memory |
| Build  | Meson, packaged with Flatpak                |

App ID: `io.github.igorfmoraes.JARE`

## Development

Linting the JavaScript sources:

```sh
npm install
npm run lint
```

## License

JARE is free as in freedom software, licensed under the
[GNU Affero General Public License v3.0](LICENSE).
