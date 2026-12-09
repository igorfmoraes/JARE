project(
  'jare',
  version: '0.1.0',
  license: 'AGPL-3.0-only',
  meson_version: '>= 1.0.0',
)

application_id = 'io.github.igorfmoraes.JARE'
pkgdatadir = get_option('prefix') / get_option('datadir') / application_id

gnome = import('gnome')
i18n = import('i18n')

subdir('engine')
subdir('data')
subdir('src')
subdir('po')
subdir('tests')

gnome.post_install(
  glib_compile_schemas: true,
  gtk_update_icon_cache: true,
  update_desktop_database: true,
)
