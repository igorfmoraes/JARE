cargo = find_program('cargo')
cargo_profile = get_option('buildtype') == 'debug' ? 'dev' : 'release'
cargo_options = [
  '--manifest-path', meson.current_source_dir() / 'Cargo.toml',
  '--target-dir', meson.current_build_dir() / 'target',
  '--profile', cargo_profile,
  '--locked',
]

engine_executable = custom_target(
  'jare-engine',
  output: 'jare-engine',
  command: [
    find_program(meson.project_source_root() / 'build-aux' / 'cargo-build.sh'),
    cargo,
    meson.current_source_dir() / 'Cargo.toml',
    meson.current_build_dir() / 'target',
    cargo_profile,
    '@OUTPUT@',
  ],
  build_by_default: true,
  build_always_stale: true,
  console: true,
  install: true,
  install_dir: get_option('libexecdir'),
)

test(
  'Engine unit tests',
  cargo,
  args: ['test', cargo_options],
  timeout: 600,
  is_parallel: false,
)
