import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {createImageFileFilter, isSupportedImage} from './image-file-types.js';

Gio._promisify(Gtk.FileDialog.prototype, 'open_multiple', 'open_multiple_finish');

const fallbackPreviewBounds = Object.freeze({widthPixels: 2560, heightPixels: 1600});

/**
 * The main window. Images arrive through the Open dialog, by dropping files on
 * the window, or from the file manager through {@link Window#openImages}.
 */
export const Window = GObject.registerClass({
    GTypeName: 'JareWindow',
    Template: 'resource:///io/github/igorfmoraes/JARE/window.ui',
    InternalChildren: ['toast_overlay', 'pages', 'empty_state', 'photo_area', 'photo', 'loading_spinner'],
}, class Window extends Adw.ApplicationWindow {
    #editingSession;

    /**
     * @param {object} properties - the window's GObject properties, plus:
     * @param {import('./editing-session.js').EditingSession} properties.editingSession - the
     *   image being edited, whose previews this window shows
     */
    constructor({editingSession, ...properties}) {
        super(properties);
        this.#editingSession = editingSession;
        this.#editingSession.connect('preview-changed', (_session, preview) => this.#showPreview(preview));
        this.#addOpenAction();
        this.#acceptDroppedFiles(this._empty_state);
        this.#acceptDroppedFiles(this._photo_area);
    }

    /**
     * Opens the first supported image among the given files. Files that are not
     * supported images are skipped, and a notice says so.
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
        this.#openImage(images[0]);
    }

    async #openImage(image) {
        this._pages.visibleChildName = 'editor';
        this._loading_spinner.visible = true;
        try {
            await this.#editingSession.open(image, this.#previewBounds());
        } catch (openError) {
            logError(openError, `Could not open ${image.get_uri()}`);
            this._loading_spinner.visible = false;
            this.#showToast(_('Could not open “%s”').format(image.get_basename()));
            this.#showEmptyStateIfNothingOpen();
        }
    }

    #showPreview(preview) {
        this._photo.paintable = preview;
        this._loading_spinner.visible = false;
        this._pages.visibleChildName = 'editor';
    }

    #showEmptyStateIfNothingOpen() {
        if (this._photo.paintable === null) {
            this._pages.visibleChildName = 'empty';
        }
    }

    #previewBounds() {
        const surface = this.get_surface();
        const monitor = surface ? this.get_display().get_monitor_at_surface(surface) : null;
        if (monitor === null) {
            return fallbackPreviewBounds;
        }
        const {width, height} = monitor.get_geometry();
        const scale = monitor.get_scale();
        return {widthPixels: Math.ceil(width * scale), heightPixels: Math.ceil(height * scale)};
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

    #acceptDroppedFiles(dropArea) {
        const dropTarget = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        dropTarget.connect('drop', (_target, fileList) => {
            this.openImages(fileList.get_files());
            return true;
        });
        dropArea.add_controller(dropTarget);
    }

    #showToast(title) {
        this._toast_overlay.add_toast(new Adw.Toast({title}));
    }
});
