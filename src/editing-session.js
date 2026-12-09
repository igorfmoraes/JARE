import Gdk from 'gi://Gdk';
import GObject from 'gi://GObject';

/**
 * The image being edited, kept in step with the engine.
 *
 * The engine holds the decoded image. This side remembers which file it is and
 * how large previews should be, so that when the engine restarts after a crash
 * the image is opened again and the preview comes back by itself.
 *
 * Signals:
 * - `image-opened` (widthPixels, heightPixels): a different image is now open,
 *   with this full size. Always followed by `preview-changed`.
 * - `preview-changed` (texture): a new preview of the whole image is ready.
 *   Previously rendered regions are out of date.
 */
export const EditingSession = GObject.registerClass({
    Signals: {
        'image-opened': {param_types: [GObject.TYPE_UINT, GObject.TYPE_UINT]},
        'preview-changed': {param_types: [Gdk.Texture.$gtype]},
    },
}, class EditingSession extends GObject.Object {
    #engine;
    #previewFrames;
    #file = null;
    #previewBounds = null;
    #loadNumber = 0;

    /**
     * @param {object} dependencies - the services the session works with
     * @param {import('./engine.js').Engine} dependencies.engine - decodes and renders the image
     * @param {import('./preview-frames.js').PreviewFrames} dependencies.previewFrames - where
     *   rendered previews are exchanged
     */
    constructor({engine, previewFrames}) {
        super();
        this.#engine = engine;
        this.#previewFrames = previewFrames;
        this.#engine.connect('restarted', () => this.#reloadAfterRestart());
    }

    /**
     * Opens an image and renders its first preview, announced by `preview-changed`.
     * Opening another image before this one is ready abandons this one.
     *
     * @param {Gio.File} file - a local image file
     * @param {object} previewBounds - the largest preview worth rendering
     * @param {number} previewBounds.widthPixels - the widest the preview may be
     * @param {number} previewBounds.heightPixels - the tallest the preview may be
     * @returns {Promise<boolean>} true once the preview is shown, false if abandoned
     * @throws {Error} when the file is not local, or the engine cannot open it
     */
    open(file, previewBounds) {
        this.#file = file;
        this.#previewBounds = previewBounds;
        return this.#load({isNewImage: true});
    }

    /**
     * Renders one region of the open image in more detail than the preview,
     * for a zoomed-in view. Never scaled up beyond the image's own pixels.
     *
     * @param {{leftPixels: number, topPixels: number, widthPixels: number, heightPixels: number}} region - the
     *   part of the full-size image to render
     * @param {{widthPixels: number, heightPixels: number}} bounds - the largest size worth rendering
     * @returns {Promise<Gdk.Texture|null>} the region, or null if another image was opened meanwhile
     * @throws {Error} when the engine cannot render it
     */
    async renderRegion(region, bounds) {
        const loadNumber = this.#loadNumber;
        const texture = await this.#render(bounds, {
            x_pixels: region.leftPixels,
            y_pixels: region.topPixels,
            width_pixels: region.widthPixels,
            height_pixels: region.heightPixels,
        });
        return loadNumber === this.#loadNumber ? texture : null;
    }

    /**
     * Gives up the preview directory. Call once, when quitting.
     */
    close() {
        this.#previewFrames.remove();
    }

    async #load({isNewImage}) {
        const loadNumber = ++this.#loadNumber;
        const isCurrent = () => loadNumber === this.#loadNumber;
        const image = await this.#engine.request({command: 'open_image', path: this.#localPath()});
        if (!isCurrent()) {
            return false;
        }
        const preview = await this.#render(this.#previewBounds, null);
        if (!isCurrent()) {
            return false;
        }
        if (isNewImage) {
            this.emit('image-opened', image.width_pixels, image.height_pixels);
        }
        this.emit('preview-changed', preview);
        return true;
    }

    #localPath() {
        const path = this.#file.get_path();
        if (path === null) {
            throw new Error(`${this.#file.get_uri()} is not a local file`);
        }
        return path;
    }

    async #render(bounds, region) {
        const framePath = this.#previewFrames.nextFramePath();
        const frame = await this.#engine.request({
            command: 'render_preview',
            max_width_pixels: bounds.widthPixels,
            max_height_pixels: bounds.heightPixels,
            output_path: framePath,
            region,
        });
        return this.#previewFrames.takeTexture(framePath, frame);
    }

    async #reloadAfterRestart() {
        if (this.#file === null) {
            return;
        }
        try {
            await this.#load({isNewImage: false});
        } catch (reloadError) {
            logError(reloadError, 'Could not reopen the image after the engine restarted');
        }
    }
});
