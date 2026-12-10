import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {createKeyboardShortcutsDialog} from './keyboard-shortcuts-dialog.js';
import {PreferencesDialog} from './preferences-dialog.js';
import {Window} from './window.js';

const colorSchemes = Object.freeze({
    default: Adw.ColorScheme.DEFAULT,
    light: Adw.ColorScheme.FORCE_LIGHT,
    dark: Adw.ColorScheme.FORCE_DARK,
});
const developerName = 'igorfmoraes';
const websiteUrl = 'https://github.com/igorfmoraes/JARE';

export const Application = GObject.registerClass(
class Application extends Adw.Application {
    #engine;
    #settings;
    #editingSession;
    #editAutosaver;
    #shortcutSettings;
    #thumbnailCache;
    #library;
    #windowServices;

    /**
     * @param {object} dependencies - the services the application runs on
     * @param {import('./engine.js').Engine} dependencies.engine - the image processing
     *   engine, started with the application and stopped when it quits
     * @param {Gio.Settings} dependencies.settings - the user's preferences
     * @param {import('./editing-session.js').EditingSession} dependencies.editingSession - the
     *   image being edited, closed when the application quits
     * @param {import('./edit-autosaver.js').EditAutosaver} dependencies.editAutosaver - saves the
     *   edits of that image, one last time when the application quits
     * @param {import('./shortcut-settings.js').ShortcutSettings} dependencies.shortcutSettings - the
     *   keyboard shortcuts in use, changed in Preferences
     * @param {import('./thumbnail-cache.js').ThumbnailCache} dependencies.thumbnailCache - the kept
     *   thumbnails, tidied in Preferences
     * @param {object} dependencies.windowServices - everything the window is built with; see `Window`,
     *   whose `library` Preferences also uses
     */
    constructor({engine, settings, editingSession, editAutosaver, shortcutSettings, thumbnailCache, windowServices}) {
        super({
            applicationId: pkg.name,
            flags: Gio.ApplicationFlags.HANDLES_OPEN,
            resourceBasePath: '/io/github/igorfmoraes/JARE',
        });
        this.#engine = engine;
        this.#settings = settings;
        this.#editingSession = editingSession;
        this.#editAutosaver = editAutosaver;
        this.#shortcutSettings = shortcutSettings;
        this.#thumbnailCache = thumbnailCache;
        this.#library = windowServices.library;
        this.#windowServices = windowServices;
    }

    vfunc_startup() {
        super.vfunc_startup();
        this.#addAction('quit', () => this.quit());
        this.#addAction('about', () => this.#presentAboutDialog());
        this.#addAction('preferences', () => this.#presentPreferences());
        this.#addAction('shortcuts', () => createKeyboardShortcutsDialog(this.#shortcutSettings).present(this.activeWindow));
        this.#shortcutSettings.follow(this);
        this.#followColorSchemeSetting();
        this.#startEngine();
    }

    vfunc_shutdown() {
        this.#editAutosaver.saveNow();
        this.#engine.stop();
        this.#editingSession.close();
        super.vfunc_shutdown();
    }

    vfunc_activate() {
        this.#presentWindow();
    }

    vfunc_open(files) {
        this.#presentWindow().openImages(files);
    }

    #presentWindow() {
        const window = this.activeWindow ?? new Window({application: this, ...this.#windowServices});
        window.present();
        return window;
    }

    #followColorSchemeSetting() {
        this.add_action(this.#settings.create_action('color-scheme'));
        this.#settings.connect('changed::color-scheme', () => this.#applyColorScheme());
        this.#applyColorScheme();
    }

    #applyColorScheme() {
        this.styleManager.colorScheme = colorSchemes[this.#settings.get_string('color-scheme')];
    }

    async #startEngine() {
        this.#engine.start();
        try {
            const engineVersion = await this.#engine.ping();
            console.debug(`Engine ${engineVersion} is running`);
        } catch (pingError) {
            logError(pingError, 'The engine did not answer');
        }
    }

    /**
     * Registers an application-wide action, reachable as `app.<name>`. Its
     * shortcuts come from `ShortcutSettings`.
     *
     * @param {string} name - the action name, without the `app.` prefix
     * @param {Function} onActivate - called every time the action is triggered
     */
    #addAction(name, onActivate) {
        const action = new Gio.SimpleAction({name});
        action.connect('activate', onActivate);
        this.add_action(action);
    }

    #presentPreferences() {
        const preferences = new PreferencesDialog({
            shortcutSettings: this.#shortcutSettings,
            thumbnailCache: this.#thumbnailCache,
            library: this.#library,
        });
        preferences.present(this.activeWindow);
    }

    #presentAboutDialog() {
        const aboutDialog = new Adw.AboutDialog({
            applicationName: 'JARE',
            applicationIcon: pkg.name,
            developerName,
            developers: [developerName],
            version: pkg.version,
            website: websiteUrl,
            issueUrl: `${websiteUrl}/issues`,
            licenseType: Gtk.License.AGPL_3_0,
        });
        aboutDialog.present(this.activeWindow);
    }
});
