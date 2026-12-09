configuration_module = configure_file(
  input: 'config.js.in',
  output: 'config.js',
  configuration: {
    'ENGINE_EXECUTABLE_PATH': get_option('prefix') / get_option('libexecdir') / 'jare-engine',
  },
)

gnome.compile_resources(
  application_id + '.src',
  application_id + '.src.gresource.xml',
  source_dir: meson.current_build_dir(),
  dependencies: configuration_module,
  gresource_bundle: true,
  install: true,
  install_dir: pkgdatadir,
)

launcher_configuration = configuration_data()
launcher_configuration.set('GJS', find_program('gjs').full_path())
launcher_configuration.set('PACKAGE_NAME', application_id)
launcher_configuration.set('PACKAGE_VERSION', meson.project_version())
launcher_configuration.set('prefix', get_option('prefix'))
launcher_configuration.set('libdir', get_option('prefix') / get_option('libdir'))
launcher_configuration.set('datadir', get_option('prefix') / get_option('datadir'))

configure_file(
  input: application_id + '.in',
  output: application_id,
  configuration: launcher_configuration,
  install: true,
  install_dir: get_option('bindir'),
  install_mode: 'rwxr-xr-x',
)
