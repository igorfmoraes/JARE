import Gdk from 'gi://Gdk';
import GObject from 'gi://GObject';

/**
 * The image being edited, kept in step with the engine.
 *
 * The engine holds the decoded image. This side remembers which file it is and
 * how large previews should be, so that when the engine restarts after a crash
 * the image is opened again and the preview comes back by itself.
 *
 * Every render applies the current adjustments and geometry. While the crop is
 * being edited, the image is rendered whole so the crop frame can be drawn over
 * it. When anything changes, the preview is rendered again. Only one such render runs at a time, and the next one uses
 * whatever the values are by then, so dragging a slider never piles up work.
 *
 * While `shows-original` is set, renders leave out the adjustments but keep
 * the geometry, so the original lines up with the edited image. Changing an
 * adjustment or opening another image shows the edits again.
 *
 * Signals:
 * - `image-opened` (widthPixels, heightPixels): a different image is now open,
 *   with this original size. Always followed by `image-size-changed`.
 * - `image-size-changed` (widthPixels, heightPixels): the image shown is now
 *   this large at full size, because another image was opened or it was turned
 *   or cropped. Regions are measured in it. Always followed by `preview-changed`.
 * - `preview-changed` (texture): a new preview of the whole image is ready.
 *   Previously rendered regions are out of date.
 */
export const EditingSession = GObject.registerClass({
    Properties: {
        'shows-original': GObject.ParamSpec.boolean(
            'shows-original', null, 'Whether renders leave out the adjustments',
            GObject.ParamFlags.READWRITE, false),
    },
    Signals: {
        'image-opened': {param_types: [GObject.TYPE_UINT, GObject.TYPE_UINT]},
        'image-size-changed': {param_types: [GObject.TYPE_UINT, GObject.TYPE_UINT]},
        'preview-changed': {param_types: [Gdk.Texture.$gtype]},
    },
}, class EditingSession extends GObject.Object {
    #engine;
    #previewFrames;
    #file = null;
    #previewBounds = null;
    #savedGeometry = null;
    #loadNumber = 0;
    #adjustmentValues;
    #imageGeometry;
    #isCropEditing = false;
    #geometryKey = '';
    #imageSize = null;
    #isLoading = false;
    #isRefreshing = false;
    #wantsRefresh = false;
    #showsOriginal = false;

    /**
     * @param {object} dependencies - the services the session works with
     * @param {import('./engine.js').Engine} dependencies.engine - decodes and renders the image
     * @param {import('./preview-frames.js').PreviewFrames} dependencies.previewFrames - where
     *   rendered previews are exchanged
     * @param {import('./adjustment-values.js').AdjustmentValues} dependencies.adjustmentValues - the
     *   edits applied to every render, replaced by the saved ones whenever an image is opened
     * @param {import('./image-geometry.js').ImageGeometry} dependencies.imageGeometry - how every
     *   render is flipped, turned and cropped, reset whenever an image is opened
     */
    constructor({engine, previewFrames, adjustmentValues, imageGeometry}) {
        super();
        this.#engine = engine;
        this.#previewFrames = previewFrames;
        this.#adjustmentValues = adjustmentValues;
        this.#imageGeometry = imageGeometry;
        this.#engine.connect('restarted', () => this.#reloadAfterRestart());
        this.#adjustmentValues.connect('changed', () => {
            this.showsOriginal = false;
            this.#refreshPreview();
        });
        this.#imageGeometry.connect('changed', () => this.#followGeometry());
    }

    /** @returns {boolean} whether renders leave out the adjustments, to compare with the original */
    get showsOriginal() {
        return this.#showsOriginal;
    }

    /** @param {boolean} showsOriginal - true to render without the adjustments */
    set showsOriginal(showsOriginal) {
        if (showsOriginal === this.#showsOriginal) {
            return;
        }
        this.#showsOriginal = showsOriginal;
        this.notify('shows-original');
        this.#refreshPreview();
    }

    /**
     * Shows the whole image, uncropped, while the crop is edited; or the cropped
     * image once editing is done.
     *
     * @param {boolean} isCropEditing - whether the crop is being edited
     */
    setCropEditing(isCropEditing) {
        this.#isCropEditing = isCropEditing;
        this.#followGeometry();
    }

    /**
     * Opens an image and renders its first preview, announced by `preview-changed`.
     * Opening another image before this one is ready abandons this one.
     *
     * @param {Gio.File} file - a local image file
     * @param {object} previewBounds - the largest preview worth rendering
     * @param {number} previewBounds.widthPixels - the widest the preview may be
     * @param {number} previewBounds.heightPixels - the tallest the preview may be
     * @param {object|null} savedEdits - the photo's saved edits, from `EditStore.load`, shown from
     *   the first preview on; null to start unedited
     * @returns {Promise<boolean>} true once the preview is shown, false if abandoned
     * @throws {Error} when the file is not local, or the engine cannot open it
     */
    open(file, previewBounds, savedEdits) {
        this.#file = file;
        this.#previewBounds = previewBounds;
        this.#imageSize = null;
        this.#savedGeometry = savedEdits?.geometry ?? null;
        const loading = this.#load({isNewImage: true});
        this.#adjustmentValues.restore(savedEdits?.adjustments ?? {});
        return loading;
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
        const geometryKey = this.#geometryKey;
        const {texture} = await this.#render(bounds, {
            x_pixels: region.leftPixels,
            y_pixels: region.topPixels,
            width_pixels: region.widthPixels,
            height_pixels: region.heightPixels,
        });
        const isCurrent = loadNumber === this.#loadNumber && geometryKey === this.#geometryKey;
        return isCurrent ? texture : null;
    }

    /**
     * Gives up the preview directory. Call once, when quitting.
     */
    close() {
        this.#previewFrames.remove();
    }

    async #load({isNewImage}) {
        const loadNumber = ++this.#loadNumber;
        this.#isLoading = true;
        if (isNewImage) {
            this.showsOriginal = false;
        }
        try {
            return await this.#openAndRender(loadNumber, isNewImage);
        } finally {
            this.#finishLoading(loadNumber);
        }
    }

    async #openAndRender(loadNumber, isNewImage) {
        const isCurrent = () => loadNumber === this.#loadNumber;
        const image = await this.#engine.request({command: 'open_image', path: this.#localPath()});
        if (!isCurrent()) {
            return false;
        }
        if (isNewImage) {
            this.#restoreGeometry({widthPixels: image.width_pixels, heightPixels: image.height_pixels});
        }
        this.#wantsRefresh = false;
        const rendered = await this.#render(this.#previewBounds, null);
        if (!isCurrent()) {
            return false;
        }
        if (isNewImage) {
            this.emit('image-opened', image.width_pixels, image.height_pixels);
        }
        this.#showPreview(rendered);
        return true;
    }

    #restoreGeometry(sourceSize) {
        this.#imageGeometry.reset(sourceSize);
        if (this.#savedGeometry !== null) {
            this.#imageGeometry.restore(this.#savedGeometry);
        }
    }

    #showPreview({texture, imageSize}) {
        const isResized = this.#imageSize?.widthPixels !== imageSize.widthPixels ||
            this.#imageSize?.heightPixels !== imageSize.heightPixels;
        this.#imageSize = imageSize;
        if (isResized) {
            this.emit('image-size-changed', imageSize.widthPixels, imageSize.heightPixels);
        }
        this.emit('preview-changed', texture);
    }

    #followGeometry() {
        const geometryKey = JSON.stringify(this.#engineGeometry());
        if (geometryKey === this.#geometryKey) {
            return;
        }
        this.#geometryKey = geometryKey;
        this.#refreshPreview();
    }

    #engineGeometry() {
        return this.#imageGeometry.toEngine({includeCrop: !this.#isCropEditing});
    }

    #finishLoading(loadNumber) {
        if (loadNumber !== this.#loadNumber) {
            return;
        }
        this.#isLoading = false;
        if (this.#wantsRefresh) {
            this.#refreshPreview();
        }
    }

    #refreshPreview() {
        this.#wantsRefresh = true;
        if (this.#file === null || this.#isLoading || this.#isRefreshing) {
            return;
        }
        this.#renderLatestPreviews();
    }

    async #renderLatestPreviews() {
        this.#isRefreshing = true;
        while (this.#wantsRefresh && !this.#isLoading) {
            this.#wantsRefresh = false;
            await this.#renderPreviewIfStillCurrent();
        }
        this.#isRefreshing = false;
    }

    async #renderPreviewIfStillCurrent() {
        const loadNumber = this.#loadNumber;
        try {
            const rendered = await this.#render(this.#previewBounds, null);
            if (loadNumber === this.#loadNumber) {
                this.#showPreview(rendered);
            }
        } catch (renderError) {
            logError(renderError, 'Could not render the adjusted preview');
        }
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
            adjustments: this.#showsOriginal ? {} : this.#adjustmentValues.toObject(),
            geometry: this.#engineGeometry(),
        });
        return {
            texture: this.#previewFrames.takeTexture(framePath, frame),
            imageSize: {widthPixels: frame.image_width_pixels, heightPixels: frame.image_height_pixels},
        };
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
