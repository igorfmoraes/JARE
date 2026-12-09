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
 * - `preview-changed` (texture): a new preview of the open image is ready.
 */
export const EditingSession = GObject.registerClass({
    Signals: {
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
        return this.#load();
    }

    /**
     * Gives up the preview directory. Call once, when quitting.
     */
    close() {
        this.#previewFrames.remove();
    }

    async #load() {
        const loadNumber = ++this.#loadNumber;
        const isCurrent = () => loadNumber === this.#loadNumber;
        await this.#engine.request({command: 'open_image', path: this.#localPath()});
        if (!isCurrent()) {
            return false;
        }
        const preview = await this.#renderPreview();
        if (!isCurrent()) {
            return false;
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

    async #renderPreview() {
        const framePath = this.#previewFrames.nextFramePath();
        const frame = await this.#engine.request({
            command: 'render_preview',
            max_width_pixels: this.#previewBounds.widthPixels,
            max_height_pixels: this.#previewBounds.heightPixels,
            output_path: framePath,
        });
        return this.#previewFrames.takeTexture(framePath, frame);
    }

    async #reloadAfterRestart() {
        if (this.#file === null) {
            return;
        }
        try {
            await this.#load();
        } catch (reloadError) {
            logError(reloadError, 'Could not reopen the image after the engine restarted');
        }
    }
});
