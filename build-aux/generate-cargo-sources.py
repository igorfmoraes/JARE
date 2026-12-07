#!/usr/bin/env python3
"""Lists every crate in a Cargo.lock as a Flatpak source, so the engine builds offline.

Usage: generate-cargo-sources.py <Cargo.lock> <output.json>

Rerun it whenever engine/Cargo.lock changes. The output follows the layout
produced by flatpak-cargo-generator: crates are unpacked into cargo/vendor and a
cargo/config.toml redirects crates.io there. Only crates.io dependencies are
supported, which is all JARE uses.
"""

import json
import sys
import tomllib

CRATES_IO_DOWNLOAD_URL = "https://static.crates.io/crates"
CRATES_IO_SOURCE = "registry+https://github.com/rust-lang/crates.io-index"
CARGO_HOME = "cargo"
VENDOR_DIRECTORY = f"{CARGO_HOME}/vendor"
VENDORED_SOURCE_NAME = "vendored-sources"


def main():
    lock_path, output_path = sys.argv[1:3]
    packages = read_registry_packages(lock_path)
    sources = [source for package in packages for source in package_sources(package)]
    sources.append(cargo_configuration_source())
    write_json(output_path, sources)


def read_registry_packages(lock_path):
    with open(lock_path, "rb") as lock_file:
        lock = tomllib.load(lock_file)
    packages = [package for package in lock["package"] if "source" in package]
    unsupported = [package["name"] for package in packages if package["source"] != CRATES_IO_SOURCE]
    if unsupported:
        sys.exit(f"Only crates.io dependencies are supported, not: {', '.join(unsupported)}")
    return packages


def package_sources(package):
    name, version, checksum = package["name"], package["version"], package["checksum"]
    destination = f"{VENDOR_DIRECTORY}/{name}-{version}"
    archive = {
        "type": "archive",
        "archive-type": "tar-gzip",
        "url": f"{CRATES_IO_DOWNLOAD_URL}/{name}/{name}-{version}.crate",
        "sha256": checksum,
        "dest": destination,
    }
    cargo_checksum = {
        "type": "inline",
        "contents": json.dumps({"package": checksum, "files": {}}),
        "dest": destination,
        "dest-filename": ".cargo-checksum.json",
    }
    return [archive, cargo_checksum]


def cargo_configuration_source():
    configuration = "\n".join([
        "[source.crates-io]",
        f'replace-with = "{VENDORED_SOURCE_NAME}"',
        "",
        f"[source.{VENDORED_SOURCE_NAME}]",
        f'directory = "{VENDOR_DIRECTORY}"',
        "",
    ])
    return {
        "type": "inline",
        "contents": configuration,
        "dest": CARGO_HOME,
        "dest-filename": "config.toml",
    }


def write_json(output_path, sources):
    with open(output_path, "w", encoding="utf-8") as output_file:
        json.dump(sources, output_file, indent=4)
        output_file.write("\n")


if __name__ == "__main__":
    main()
