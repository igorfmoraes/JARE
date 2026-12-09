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

## License

JARE is free as in freedom software, licensed under the
[GNU Affero General Public License v3.0](LICENSE).
