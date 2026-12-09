test(
  'Engine client',
  find_program('gjs'),
  args: [
    '-m', files('engine-test.js'),
    engine_executable,
    meson.current_source_dir() / 'fake-engines',
  ],
  depends: engine_executable,
  timeout: 60,
)
