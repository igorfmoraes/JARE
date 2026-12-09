gjs = find_program('gjs')

test(
  'Engine client',
  gjs,
  args: [
    '-m', files('engine-test.js'),
    engine_executable,
    meson.current_source_dir() / 'fake-engines',
  ],
  depends: engine_executable,
  timeout: 60,
)

test(
  'Editing session',
  gjs,
  args: ['-m', files('editing-session-test.js'), engine_executable],
  depends: engine_executable,
  timeout: 60,
)

test(
  'Viewport',
  gjs,
  args: ['-m', files('viewport-test.js')],
)
