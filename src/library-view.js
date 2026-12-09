import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {LibraryTile} from './library-tile.js';

const mostColumns = 12;

/**
 * The library as a grid of thumbnails, most recently edited first, starting
 * at the top left.
 *
 * A click, or Enter, opens a photo. Delete removes the selected photo, as the
 * context menu of a tile does.
 *
 * Signals:
 * - `photo-activated` (file): the user asked to edit this photo.
 */
export const LibraryView = GObject.registerClass({
    GTypeName: 'JareLibraryView',
    Signals: {'photo-activated': {param_types: [Gio.File.$gtype]}},
}, class LibraryView extends Adw.Bin {
    #photos;
    #selection;
    #grid;

    /**
     * @param {object} dependencies - what the view shows
     * @param {import('./library.js').Library} dependencies.library - the photos to show
     * @param {import('./thumbnail-renderer.js').ThumbnailRenderer} dependencies.thumbnailRenderer - renders thumbnails
     */
    constructor({library, thumbnailRenderer}) {
        super();
        this.#photos = library.photos;
        this.#selection = new Gtk.SingleSelection({model: this.#photos, autoselect: false, canUnselect: true});
        this.#grid = new Gtk.GridView({
            model: this.#selection,
            factory: createTileFactory(thumbnailRenderer),
            singleClickActivate: true,
            maxColumns: mostColumns,
            cssClasses: ['library-grid'],
        });
        this.#grid.connect('activate', (_grid, position) => this.emit('photo-activated', this.#photos.get_item(position).file));
        this.#removeSelectedOnDelete();
        this.child = new Gtk.ScrolledWindow({hscrollbarPolicy: Gtk.PolicyType.NEVER, child: this.#grid});
    }

    /** Scrolls back to the most recently edited photo, and gives the grid the keyboard. */
    showStart() {
        if (this.#photos.get_n_items() > 0) {
            this.#grid.scroll_to(0, Gtk.ListScrollFlags.FOCUS, null);
        }
    }

    #removeSelectedOnDelete() {
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, keyValue) => {
            const photo = this.#selection.selectedItem;
            if (keyValue !== Gdk.KEY_Delete || photo === null) {
                return Gdk.EVENT_PROPAGATE;
            }
            this.activate_action('win.remove-photo', new GLib.Variant('s', photo.file.get_uri()));
            return Gdk.EVENT_STOP;
        });
        this.#grid.add_controller(keys);
    }
});

function createTileFactory(thumbnailRenderer) {
    const factory = new Gtk.SignalListItemFactory();
    factory.connect('setup', (_factory, listItem) => {
        listItem.child = new LibraryTile({thumbnailRenderer});
    });
    factory.connect('bind', (_factory, listItem) => {
        listItem.child.bind(listItem.item);
        listItem.accessibleLabel = listItem.item.file.get_basename();
    });
    factory.connect('unbind', (_factory, listItem) => listItem.child.unbind());
    return factory;
}
