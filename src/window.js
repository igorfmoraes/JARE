import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {AdjustmentsSidebar} from './adjustments-sidebar.js';
import {CropFrame} from './crop-frame.js';
import {ExportDialog} from './export-dialog.js';
import {createImageFileFilter, isSupportedImage} from './image-file-types.js';
import {LibraryView} from './library-view.js';
import {PhotoView} from './photo-view.js';

Gio._promisify(Gtk.FileDialog.prototype, 'open_multiple', 'open_multiple_finish');

const fallbackPreviewBounds = Object.freeze({widthPixels: 2560, heightPixels: 1600});
const zoomActionNames = Object.freeze(['zoom-in', 'zoom-out', 'zoom-to-fit', 'zoom-to-original-size', 'toggle-zoom']);

/**
 * The main window. Images arrive through the Open dialog, by dropping files on
 * the window, or from the file manager through {@link Window#openImages}, and
 * join the library.
 *
 * The window shows one of three pages: an invitation to open images while the
 * library is empty, the library grid, and the editor. Edits are saved by
 * themselves; going back to the library saves what is still waiting.
 *
 * While the Crop & Rotate panel is open, the whole photo is fitted to the view
 * with the crop frame over it, and zooming is paused.
 */
export const Window = GObject.registerClass({
    GTypeName: 'JareWindow',
    Template: 'resource:///io/github/igorfmoraes/JARE/window.ui',
    InternalChildren: [
        'toast_overlay', 'header_bar', 'window_title', 'original_badge', 'back_button', 'open_button', 'export_button', 'pages', 'empty_state', 'library_area',
        'editor', 'photo_area', 'loading_spinner', 'zoom_controls', 'zoom_level',
    ],
}, class Window extends Adw.ApplicationWindow {
    #editingSession;
    #adjustmentValues;
    #imageGeometry;
    #library;
    #editStore;
    #editAutosaver;
    #settings;
    #photoExporter;
    #editedFile = null;
    #libraryView;
    #photoView;
    #sidebar;
    #cropFrame;

    /**
     * @param {object} properties - the window's GObject properties, plus:
     * @param {import('./editing-session.js').EditingSession} properties.editingSession - the
     *   image being edited, whose previews this window shows
     * @param {import('./adjustment-values.js').AdjustmentValues} properties.adjustmentValues - the
     *   adjustments of that image, which the sidebar shows and changes
     * @param {import('./image-geometry.js').ImageGeometry} properties.imageGeometry - the flips,
     *   turns and crop of that image, which the sidebar and the crop frame show and change
     * @param {import('./library.js').Library} properties.library - the photos added to JARE
     * @param {import('./edit-store.js').EditStore} properties.editStore - the saved edits of every photo
     * @param {import('./edit-autosaver.js').EditAutosaver} properties.editAutosaver - saves the
     *   edits of the photo being edited
     * @param {import('./thumbnail-renderer.js').ThumbnailRenderer} properties.thumbnailRenderer - renders
     *   the pictures of the library grid
     * @param {Gio.Settings} properties.settings - the user's preferences, such as the last export choices
     * @param {import('./photo-exporter.js').PhotoExporter} properties.photoExporter - saves edited copies
     */
    constructor({editingSession, adjustmentValues, imageGeometry, library, editStore, editAutosaver, thumbnailRenderer, settings, photoExporter, ...properties}) {
        super(properties);
        this.#settings = settings;
        this.#photoExporter = photoExporter;
        this.#editingSession = editingSession;
        this.#adjustmentValues = adjustmentValues;
        this.#imageGeometry = imageGeometry;
        this.#library = library;
        this.#editStore = editStore;
        this.#editAutosaver = editAutosaver;
        this.#libraryView = new LibraryView({library, thumbnailRenderer});
        this.#libraryView.connect('photo-activated', (_view, file) => this.#openImage(file));
        this._library_area.child = this.#libraryView;
        this.#library.photos.connect('items-changed', () => this.#followLibrarySize());
        this.#editingSession.connect('preview-changed', () => this.#showPhoto());
        this.#sidebar = new AdjustmentsSidebar({adjustmentValues, imageGeometry});
        this._editor.append(this.#sidebar);
        this.#photoView = new PhotoView({editingSession});
        this._photo_area.child = this.#photoView;
        this.#photoView.connect('notify::zoom-factor', () => this.#showZoomLevel());
        this.#cropFrame = new CropFrame({photoView: this.#photoView, imageGeometry, visible: false});
        this._photo_area.add_overlay(this.#cropFrame);
        this.#sidebar.connect('notify::open-category', () => this.#followCropEditing());
        this.#addOpenAction();
        this.#addLibraryActions();
        this.add_action(new Gio.PropertyAction({name: 'show-original', object: editingSession, propertyName: 'shows-original'}));
        editingSession.bind_property('shows-original', this._original_badge, 'visible', GObject.BindingFlags.SYNC_CREATE);
        this.#addZoomActions();
        this.#acceptDroppedFiles(this._empty_state);
        this.#acceptDroppedFiles(this._library_area);
        this.#acceptDroppedFiles(this._photo_area);
        this.#showLibrary();
        this.#showOnlyCloseButton();
        this.#compactSidebarWhenNarrow();
    }

    #compactSidebarWhenNarrow() {
        const narrow = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 860sp')});
        narrow.add_setter(this.#sidebar, 'compact', true);
        this.add_breakpoint(narrow);
    }

    #showOnlyCloseButton() {
        const settings = Gtk.Settings.get_default();
        const followLayout = () => {
            this._header_bar.decorationLayout = withoutResizeButtons(settings.gtkDecorationLayout ?? '');
        };
        settings.connect('notify::gtk-decoration-layout', followLayout);
        followLayout();
    }

    /**
     * Adds the supported images among the given files to the library. A single
     * image opens for editing; several are shown in the library. Files that are
     * not supported images are skipped, and a notice says so.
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
        this.#library.add(images);
        if (images.length === 1) {
            this.#openImage(images[0]);
        } else {
            this.#showLibrary();
        }
    }

    async #openImage(image) {
        this.#editAutosaver.stopFollowing();
        this.#editedFile = image;
        this.#library.add([image]);
        this.#showPage('editor', image.get_basename());
        this._loading_spinner.visible = true;
        try {
            const isShown = await this.#editingSession.open(image, this.#previewBounds(), this.#editStore.load(image));
            if (isShown) {
                this.#editAutosaver.follow(image);
            }
        } catch (openError) {
            logError(openError, `Could not open ${image.get_uri()}`);
            this._loading_spinner.visible = false;
            this.#showToast(_('Could not open “%s”. Check that the file still exists and is a JPEG, PNG, TIFF, WebP or camera RAW image.').format(image.get_basename()));
            this.#showLibrary();
        }
    }

    #showLibrary() {
        this.#editAutosaver.stopFollowing();
        this.#editedFile = null;
        this.#showPage(this.#library.photos.get_n_items() > 0 ? 'library' : 'empty', '');
        this.#libraryView.showStart();
    }

    #followLibrarySize() {
        const page = this._pages.visibleChildName;
        if (page !== 'editor') {
            this.#showPage(this.#library.photos.get_n_items() > 0 ? 'library' : 'empty', '');
        }
    }

    #showPage(name, subtitle) {
        this._pages.visibleChildName = name;
        this._back_button.visible = name === 'editor';
        this._open_button.visible = name === 'library';
        this._export_button.visible = name === 'editor';
        this.lookup_action('export').enabled = name === 'editor';
        this._window_title.subtitle = subtitle;
    }

    #removePhoto(file) {
        const removed = this.#library.remove(file);
        if (removed === null) {
            return;
        }
        const toast = new Adw.Toast({
            title: _('“%s” was removed from the library').format(file.get_basename()),
            buttonLabel: _('_Undo'),
            useMarkup: false,
        });
        toast.connect('button-clicked', () => this.#library.putBack(removed));
        this._toast_overlay.add_toast(toast);
    }

    #addLibraryActions() {
        const showLibraryAction = new Gio.SimpleAction({name: 'show-library'});
        showLibraryAction.connect('activate', () => this.#showLibrary());
        this.add_action(showLibraryAction);
        const removeAction = new Gio.SimpleAction({name: 'remove-photo', parameterType: new GLib.VariantType('s')});
        removeAction.connect('activate', (_action, uri) => this.#removePhoto(Gio.File.new_for_uri(uri.unpack())));
        this.add_action(removeAction);
        const resetGeometryAction = new Gio.SimpleAction({name: 'reset-geometry'});
        resetGeometryAction.connect('activate', () => this.#resetGeometry());
        this.add_action(resetGeometryAction);
        const exportAction = new Gio.SimpleAction({name: 'export', enabled: false});
        exportAction.connect('activate', () => this.#export(this.#editedFile));
        this.add_action(exportAction);
        const exportPhotoAction = new Gio.SimpleAction({name: 'export-photo', parameterType: new GLib.VariantType('s')});
        exportPhotoAction.connect('activate', (_action, uri) => this.#export(Gio.File.new_for_uri(uri.unpack())));
        this.add_action(exportPhotoAction);
    }

    #resetGeometry() {
        const previousGeometry = this.#imageGeometry.toSaved();
        const previousStraightenDegrees = this.#adjustmentValues.get('straighten');
        this.#imageGeometry.resetChanges();
        const toast = new Adw.Toast({title: _('Crop and rotation reset'), buttonLabel: _('_Undo'), useMarkup: false});
        toast.connect('button-clicked', () => {
            this.#adjustmentValues.set('straighten', previousStraightenDegrees);
            this.#imageGeometry.restore(previousGeometry);
        });
        this._toast_overlay.add_toast(toast);
    }

    #export(photoFile) {
        if (photoFile === null) {
            return;
        }
        this.#editAutosaver.saveNow();
        const dialog = new ExportDialog({settings: this.#settings, photoExporter: this.#photoExporter, photoFile});
        dialog.connect('exported', (_dialog, outputFile) => this.#showExported(outputFile));
        dialog.present(this);
    }

    #showExported(outputFile) {
        const toast = new Adw.Toast({
            title: _('Exported “%s”').format(outputFile.get_basename()),
            buttonLabel: _('_Show in Files'),
            useMarkup: false,
        });
        toast.connect('button-clicked', () => {
            new Gtk.FileLauncher({file: outputFile}).open_containing_folder(this, null, (launcher, result) => {
                try {
                    launcher.open_containing_folder_finish(result);
                } catch (launchError) {
                    logError(launchError, `Could not show ${outputFile.get_uri()}`);
                }
            });
        });
        this._toast_overlay.add_toast(toast);
    }

    #showPhoto() {
        this._loading_spinner.visible = false;
        this._zoom_controls.visible = !this.#isCropEditing;
    }

    get #isCropEditing() {
        return this.#sidebar.openCategory === 'crop-and-rotate';
    }

    #followCropEditing() {
        const isCropEditing = this.#isCropEditing;
        this.#editingSession.setCropEditing(isCropEditing);
        this.#cropFrame.visible = isCropEditing;
        this._zoom_controls.visible = !this._loading_spinner.visible && !isCropEditing;
        for (const name of zoomActionNames) {
            this.lookup_action(name).enabled = !isCropEditing;
        }
        if (isCropEditing) {
            this.#photoView.zoomToFit();
        }
    }

    #showZoomLevel() {
        this._zoom_level.label = _('%d%%').format(Math.round(this.#photoView.zoomFactor * 100));
    }

    #addZoomActions() {
        const zoomActions = {
            'zoom-in': () => this.#photoView.zoomIn(),
            'zoom-out': () => this.#photoView.zoomOut(),
            'zoom-to-fit': () => this.#photoView.zoomToFit(),
            'zoom-to-original-size': () => this.#photoView.zoomToOriginalSize(),
            'toggle-zoom': () => this.#photoView.toggleZoom(),
        };
        for (const [name, zoom] of Object.entries(zoomActions)) {
            const action = new Gio.SimpleAction({name});
            action.connect('activate', zoom);
            this.add_action(action);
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

/**
 * @param {string} layout - a window button layout such as `icon:minimize,maximize,close`
 * @returns {string} the same layout without the minimize and maximize buttons
 */
function withoutResizeButtons(layout) {
    return layout.split(':')
        .map(side => side.split(',').filter(button => button !== 'minimize' && button !== 'maximize').join(','))
        .join(':');
}
