import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {createImageFileFilter, isSupportedImage} from './image-file-types.js';

Gio._promisify(Gtk.FileDialog.prototype, 'open_multiple', 'open_multiple_finish');

/**
 * The main window. Images arrive through the Open dialog, by dropping files on
 * the window, or from the file manager through {@link Window#openImages}.
 */
export const Window = GObject.registerClass({
    GTypeName: 'JareWindow',
    Template: 'resource:///io/github/igorfmoraes/JARE/window.ui',
    InternalChildren: ['toast_overlay', 'empty_state'],
}, class Window extends Adw.ApplicationWindow {
    constructor(properties) {
        super(properties);
        this.#addOpenAction();
        this.#acceptDroppedFiles();
    }

    /**
     * Opens the given images. Files that are not supported images are skipped,
     * and a notice says so.
     *
     * @param {Gio.File[]} files - the files to open
     */
    openImages(files) {
        const images = files.filter(isSupportedImage);
        if (images.length < files.length) {
            this.#showToast(_('Only JPEG, PNG, TIFF and WebP images can be opened'));
        }
        if (images.length === 0) {
            return;
        }
        console.debug(`Opening ${images.map(image => image.get_uri()).join(', ')}`);
    }

    #addOpenAction() {
        const openAction = new Gio.SimpleAction({name: 'open'});
        openAction.connect('activate', () => this.#chooseImages());
        this.add_action(openAction);
    }

    async #chooseImages() {
        const fileDialog = new Gtk.FileDialog({
            title: _('Open Images'),
            defaultFilter: createImageFileFilter(),
        });
        try {
            const chosenFiles = await fileDialog.open_multiple(this, null);
            this.openImages([...chosenFiles]);
        } catch (dialogError) {
            if (!dialogError.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED)) {
                logError(dialogError, 'Could not choose images');
            }
        }
    }

    #acceptDroppedFiles() {
        const dropTarget = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        dropTarget.connect('drop', (_target, fileList) => {
            this.openImages(fileList.get_files());
            return true;
        });
        this._empty_state.add_controller(dropTarget);
    }

    #showToast(title) {
        this._toast_overlay.add_toast(new Adw.Toast({title}));
    }
});
