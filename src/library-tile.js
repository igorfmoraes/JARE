import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {EngineUnavailableError} from './engine-errors.js';
import {ThumbnailPicture} from './thumbnail-picture.js';

/** The width and height of the square a thumbnail fits in. */
export const tileSizePixels = 180;
const placeholderSizePixels = 48;
const captionCharacters = 20;

/**
 * One photo of the library grid: its thumbnail, with its edits, above its
 * file name. A right click or a long press offers to export or remove it.
 *
 * Until the thumbnail is ready an image icon stands in for it, and a broken
 * image icon when the photo can no longer be read.
 */
export const LibraryTile = GObject.registerClass({
    GTypeName: 'JareLibraryTile',
}, class LibraryTile extends Gtk.Box {
    #thumbnailRenderer;
    #picture = new ThumbnailPicture({
        widthRequest: tileSizePixels,
        heightRequest: tileSizePixels,
        halign: Gtk.Align.CENTER,
    });
    #placeholder = new Gtk.Image({pixelSize: placeholderSizePixels, cssClasses: ['dim-label']});
    #caption = new Gtk.Label({
        ellipsize: Pango.EllipsizeMode.MIDDLE,
        maxWidthChars: captionCharacters,
        cssClasses: ['caption'],
    });
    #contextMenu;
    #photo = null;
    #editedHandlerId = 0;

    /**
     * @param {object} dependencies - what the tile works with
     * @param {import('./thumbnail-renderer.js').ThumbnailRenderer} dependencies.thumbnailRenderer - renders thumbnails
     */
    constructor({thumbnailRenderer}) {
        super({orientation: Gtk.Orientation.VERTICAL, spacing: 6, cssClasses: ['library-tile']});
        this.#thumbnailRenderer = thumbnailRenderer;
        const overlay = new Gtk.Overlay({child: this.#picture});
        overlay.add_overlay(this.#placeholder);
        this.append(overlay);
        this.append(this.#caption);
        this.#contextMenu = this.#createContextMenu();
        this.#openContextMenuOnSecondaryClick();
    }

    /**
     * Shows a photo, rendering its thumbnail again whenever its edits are saved.
     *
     * @param {import('./library.js').LibraryPhoto} photo - the photo to show
     */
    bind(photo) {
        this.#photo = photo;
        this.#caption.label = photo.file.get_basename();
        this.tooltipText = photo.file.get_parse_name();
        this.#picture.texture = null;
        this.#showPlaceholder('image-x-generic-symbolic');
        this.#editedHandlerId = photo.connect('edited', () => this.#showThumbnail());
        this.#showThumbnail();
    }

    /** Stops showing the photo, so the tile can show another. */
    unbind() {
        this.#photo?.disconnect(this.#editedHandlerId);
        this.#photo = null;
        this.#contextMenu.popdown();
    }

    vfunc_dispose() {
        this.#contextMenu?.unparent();
        this.#contextMenu = null;
        super.vfunc_dispose();
    }

    async #showThumbnail() {
        const photo = this.#photo;
        try {
            const texture = await this.#thumbnailRenderer.render(photo, tileSizePixels * this.get_scale_factor());
            if (photo === this.#photo) {
                this.#picture.texture = texture;
                this.#placeholder.visible = false;
            }
        } catch (renderError) {
            // The engine stopped, at quit or in a crash, so the photo itself
            // may be fine: it keeps its placeholder rather than a broken image.
            if (renderError instanceof EngineUnavailableError) {
                return;
            }
            logError(renderError, `Could not show ${photo.file.get_uri()}`);
            if (photo === this.#photo) {
                this.#picture.texture = null;
                this.#showPlaceholder('image-missing-symbolic');
            }
        }
    }

    #showPlaceholder(iconName) {
        this.#placeholder.iconName = iconName;
        this.#placeholder.visible = true;
    }

    #createContextMenu() {
        const actions = new Gio.SimpleActionGroup();
        const exportAction = new Gio.SimpleAction({name: 'export'});
        exportAction.connect('activate', () => this.#activateForPhoto('win.export-photo'));
        actions.add_action(exportAction);
        const removeAction = new Gio.SimpleAction({name: 'remove'});
        removeAction.connect('activate', () => this.#activateForPhoto('win.remove-photo'));
        actions.add_action(removeAction);
        this.insert_action_group('tile', actions);
        const menu = new Gio.Menu();
        menu.append(_('_Export…'), 'tile.export');
        menu.append(_('_Remove from Library'), 'tile.remove');
        const contextMenu = Gtk.PopoverMenu.new_from_model(menu);
        contextMenu.hasArrow = false;
        contextMenu.halign = Gtk.Align.START;
        contextMenu.set_parent(this);
        return contextMenu;
    }

    #openContextMenuOnSecondaryClick() {
        const secondaryClick = new Gtk.GestureClick({button: 3});
        secondaryClick.connect('pressed', (_gesture, _pressCount, left, top) => this.#popUpContextMenu(left, top));
        this.add_controller(secondaryClick);
        const longPress = new Gtk.GestureLongPress({touchOnly: true});
        longPress.connect('pressed', (_gesture, left, top) => this.#popUpContextMenu(left, top));
        this.add_controller(longPress);
    }

    showContextMenu() {
        this.#popUpContextMenu(this.get_width() / 2, this.get_height() / 2);
    }

    #popUpContextMenu(left, top) {
        const pointer = new Gdk.Rectangle({x: Math.round(left), y: Math.round(top), width: 1, height: 1});
        this.#contextMenu.pointingTo = pointer;
        this.#contextMenu.popup();
    }

    #activateForPhoto(actionName) {
        if (this.#photo !== null) {
            this.activate_action(actionName, new GLib.Variant('s', this.#photo.file.get_uri()));
        }
    }
});
