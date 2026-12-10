import 'gi://Gdk?version=4.0';
import 'gi://Gtk?version=4.0';
import 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {AdjustmentValues} from './adjustment-values.js';
import {Application} from './application.js';
import {engineExecutablePath} from './config.js';
import {EditAutosaver} from './edit-autosaver.js';
import {EditStore} from './edit-store.js';
import {EditingSession} from './editing-session.js';
import {Engine} from './engine.js';
import {ImageGeometry} from './image-geometry.js';
import {Library} from './library.js';
import {PhotoExporter} from './photo-exporter.js';
import {PreviewFrames} from './preview-frames.js';
import {ShortcutSettings} from './shortcut-settings.js';
import {ThumbnailCache} from './thumbnail-cache.js';
import {ThumbnailRenderer} from './thumbnail-renderer.js';

/**
 * Starts JARE and blocks until the application quits.
 *
 * The library and the edits live in JARE's data directory: inside Flatpak,
 * `~/.var/app/io.github.igorfmoraes.JARE/data/io.github.igorfmoraes.JARE`.
 * Thumbnails live in the cache directory beside it, and can be deleted freely.
 *
 * @param {string[]} commandLineArguments - the program name followed by its arguments
 * @returns {number} the process exit status
 */
export function main(commandLineArguments) {
    const dataDirectoryPath = GLib.build_filenamev([GLib.get_user_data_dir(), pkg.name]);
    const engine = new Engine({commandLine: [engineExecutablePath]});
    const settings = new Gio.Settings({schemaId: pkg.name});
    const previewFrames = new PreviewFrames();
    const adjustmentValues = new AdjustmentValues();
    const imageGeometry = new ImageGeometry({adjustmentValues});
    const editStore = new EditStore({directoryPath: GLib.build_filenamev([dataDirectoryPath, 'edits'])});
    const library = new Library({indexPath: GLib.build_filenamev([dataDirectoryPath, 'library.json'])});
    library.load();
    const editingSession = new EditingSession({engine, previewFrames, adjustmentValues, imageGeometry});
    const editAutosaver = new EditAutosaver({adjustmentValues, imageGeometry, editStore, library});
    const thumbnailCache = new ThumbnailCache({directoryPath: GLib.build_filenamev([GLib.get_user_cache_dir(), pkg.name, 'thumbnails'])});
    const thumbnailRenderer = new ThumbnailRenderer({engine, editStore, previewFrames, thumbnailCache});
    const photoExporter = new PhotoExporter({engine, editStore});
    const windowServices = {
        editingSession, adjustmentValues, imageGeometry, library, editStore, editAutosaver, thumbnailRenderer, settings, photoExporter,
    };
    const shortcutSettings = new ShortcutSettings({settings});
    const application = new Application({engine, settings, editingSession, editAutosaver, shortcutSettings, thumbnailCache, windowServices});
    return application.run(commandLineArguments);
}
