import Adw from 'gi://Adw';
import GObject from 'gi://GObject';

import {ShortcutsPreferencesPage} from './shortcuts-preferences-page.js';
import {StoragePreferencesPage} from './storage-preferences-page.js';

/** JARE's Preferences: keyboard shortcuts and the space thumbnails take. */
export const PreferencesDialog = GObject.registerClass({
    GTypeName: 'JarePreferencesDialog',
}, class PreferencesDialog extends Adw.PreferencesDialog {
    /**
     * @param {object} dependencies - what the pages show and change
     * @param {import('./shortcut-settings.js').ShortcutSettings} dependencies.shortcutSettings - the shortcuts in use
     * @param {import('./thumbnail-cache.js').ThumbnailCache} dependencies.thumbnailCache - the kept thumbnails
     * @param {import('./library.js').Library} dependencies.library - the photos whose thumbnails are still used
     */
    constructor({shortcutSettings, thumbnailCache, library}) {
        super({searchEnabled: false});
        this.add(new ShortcutsPreferencesPage({shortcutSettings}));
        this.add(new StoragePreferencesPage({thumbnailCache, library}));
    }
});
