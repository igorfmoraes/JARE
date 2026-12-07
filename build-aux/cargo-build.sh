#!/bin/sh
# Meson cannot name a file cargo produces inside its own target directory as a
# build output, so the binary is built there and then copied to where Meson expects it.
#
# Usage: cargo-build.sh <cargo> <Cargo.toml> <target directory> <dev|release> <output path>
set -eu

cargo_program=$1
manifest_path=$2
target_directory=$3
profile=$4
output_path=$5

"$cargo_program" build \
    --manifest-path "$manifest_path" \
    --target-dir "$target_directory" \
    --profile "$profile" \
    --locked

case "$profile" in
    dev) profile_directory=debug ;;
    *) profile_directory=$profile ;;
esac

cp "$target_directory/$profile_directory/jare-engine" "$output_path"
