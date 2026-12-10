import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

/**
 * The Storage page of Preferences: how much space the library's thumbnails
 * take, with ways to free it. Thumbnails are only previews, made again when
 * needed, so neither way asks first.
 */
export const StoragePreferencesPage = GObject.registerClass({
    GTypeName: 'JareStoragePreferencesPage',
}, class StoragePreferencesPage extends Adw.PreferencesPage {
    #thumbnailCache;
    #library;
    #usedRow;
    #removeUnusedRow;
    #clearRow;

    /**
     * @param {object} dependencies - what the page measures and tidies
     * @param {import('./thumbnail-cache.js').ThumbnailCache} dependencies.thumbnailCache - the kept thumbnails
     * @param {import('./library.js').Library} dependencies.library - the photos whose thumbnails are still used
     */
    constructor({thumbnailCache, library}) {
        super({title: _('Storage'), iconName: 'drive-harddisk-symbolic', name: 'storage'});
        this.#thumbnailCache = thumbnailCache;
        this.#library = library;
        const group = new Adw.PreferencesGroup({
            title: _('Thumbnails'),
            description: _('Kept so the library opens quickly. Removed thumbnails are made again when needed.'),
        });
        this.#usedRow = new Adw.ActionRow({title: _('Space Used'), cssClasses: ['property']});
        this.#removeUnusedRow = new Adw.ButtonRow({title: _('Remove _Unused Thumbnails'), useUnderline: true});
        this.#removeUnusedRow.connect('activated', () => this.#tidy(() => thumbnailCache.removeUnused(this.#keptPhotos()), _('Unused thumbnails removed')));
        this.#clearRow = new Adw.ButtonRow({title: _('_Clear All Thumbnails'), useUnderline: true});
        this.#clearRow.add_css_class('destructive-action');
        this.#clearRow.connect('activated', () => this.#tidy(() => thumbnailCache.clear(), _('Thumbnails cleared')));
        group.add(this.#usedRow);
        group.add(this.#removeUnusedRow);
        group.add(this.#clearRow);
        this.add(group);
        this.connect('map', () => this.#measure());
    }

    #tidy(remove, doneMessage) {
        remove();
        this.#measure();
        this.get_ancestor(Adw.PreferencesDialog.$gtype)?.add_toast(new Adw.Toast({title: doneMessage}));
    }

    #measure() {
        const {totalBytes, unusedBytes} = this.#thumbnailCache.usage(this.#keptPhotos());
        this.#usedRow.subtitle = GLib.format_size(totalBytes);
        this.#removeUnusedRow.sensitive = unusedBytes > 0;
        this.#removeUnusedRow.tooltipText = unusedBytes > 0
            ? _('Frees %s used by photos no longer in the library').format(GLib.format_size(unusedBytes))
            : _('Every thumbnail belongs to a photo in the library');
        this.#clearRow.sensitive = totalBytes > 0;
    }

    #keptPhotos() {
        return [...this.#library.photos].map(photo => photo.file);
    }
});
