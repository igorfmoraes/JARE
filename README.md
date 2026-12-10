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

<table>
  <tr>
    <td><img src="data/screenshots/editor-light.png" alt="JARE's editor in the light style: a photo of a studded metal ball on red fabric, with the Light adjustments open beside it"></td>
    <td><img src="data/screenshots/editor-dark.png" alt="The same editor in the dark style"></td>
  </tr>
</table>

## Status

Every planned feature is implemented, and JARE is getting ready for its first release, 0.1.0. It is new software, so expect rough edges, and please [report anything that goes wrong](https://github.com/igorfmoraes/JARE/issues).

## Features

- **Opens** JPEG, PNG, TIFF and WebP images, and camera RAW files from most
  manufacturers (Canon, Nikon, Sony, Fujifilm and many more).
- **Light**: exposure, contrast, highlights, shadows, whites and blacks.
- **Color**: temperature, tint, vibrance and saturation.
- **Effects**: texture, clarity, dehaze, vignette (amount, midpoint, feather,
  roundness) and film grain (amount, size, roughness).
- **Detail**: sharpening, noise reduction and color noise reduction.
- **Crop and rotate**: aspect ratio presets (free, original, square, 5:4, 4:3,
  3:2, 16:9) in landscape or portrait, straightening, rotating and flipping.
- **Real values**: every slider shows its exact number, and double-clicking one
  puts it back to its default.
- **Show Original**: click it or press <kbd>\\</kbd> to switch between the
  edited and the unedited photo, or hold it for a quick look.
- **High quality**: edits are processed in 32-bit floating point, and RAW and
  16-bit images keep their full depth, so pushed shadows stay smooth and
  lowering Whites brings back highlights that raising Exposure pushed past white.
- **Library**: every photo you edit is kept in a grid, most recently edited
  first, with thumbnails that show your edits. Edits are saved as you go.
- **Export** to JPEG (with a quality setting), PNG, 16-bit TIFF or lossless
  WebP, at full size or scaled down to 4K, 2048 or 1080 pixels.
- **Keyboard shortcuts** for everything common, all of which can be changed in
  Preferences, where you can also free the space thumbnails take.
- **Light and dark** styles, following the system or chosen in the menu.

## Installing

Download the `.flatpak` file from the
[latest release](https://github.com/igorfmoraes/JARE/releases/latest) and run:

```sh
flatpak install --user JARE-0.1.0.flatpak
```

Flatpak downloads the GNOME runtime from [Flathub](https://flathub.org/setup)
if you do not have it yet.

## Architecture

| Part   | Technology                                  |
|--------|---------------------------------------------|
| UI     | GJS, GTK 4, LibAdwaita                      |
| Engine | Rust (`jare-engine`), run as a child process |
| Bridge | Line-delimited JSON commands over stdio, preview pixels through memory-mapped files |
| Build  | Meson, packaged with Flatpak                |

App ID: `io.github.igorfmoraes.JARE`

## Building from source

JARE is built and run as a Flatpak. You need `flatpak` and `flatpak-builder`,
and the [Flathub](https://flathub.org/setup) remote added for your user.

```sh
git clone https://github.com/igorfmoraes/JARE.git
cd JARE
flatpak-builder --user --install-deps-from=flathub --install --force-clean build-dir io.github.igorfmoraes.JARE.json
flatpak run io.github.igorfmoraes.JARE
```

The first build also downloads the GNOME 51 SDK and the Rust SDK extension.
Every build runs the test suite and stops if a test fails.

On Fedora Atomic (Silverblue, Kinoite…), where `flatpak-builder` usually runs
inside a toolbox, add `--disable-rofiles-fuse` to the build command.

## Development

To see the application's debug messages, run it with:

```sh
flatpak run --env=G_MESSAGES_DEBUG=Gjs-Console io.github.igorfmoraes.JARE
```

Linting the JavaScript sources:

```sh
npm install
npm run lint
```

Checking the engine (needs a Rust toolchain and a C linker):

```sh
cargo test --manifest-path engine/Cargo.toml
cargo clippy --manifest-path engine/Cargo.toml --all-targets
```

The Flatpak build has no network access, so the engine's crates are listed in
`build-aux/cargo-sources.json`. Regenerate it whenever `engine/Cargo.lock` changes:

```sh
python3 build-aux/generate-cargo-sources.py engine/Cargo.lock build-aux/cargo-sources.json
```

## Releasing

Every push and pull request is checked on GitHub Actions: lint, engine tests
and clippy, and a full Flatpak build that runs every test. To release:

1. Set the version in `meson.build`, and add a `<release>` entry with its date
   and notes to `data/io.github.igorfmoraes.JARE.metainfo.xml.in`.
2. Commit, then tag and push: `git tag v0.1.0 && git push origin v0.1.0`.

The release workflow checks the tag matches both, runs the same checks, and
publishes a GitHub release with the Flatpak bundle attached.

## License

JARE is free as in freedom software, licensed under the
[GNU Affero General Public License v3.0](LICENSE).
