import {engineEdits} from './saved-edits.js';

const keptThumbnailCount = 300;

/**
 * Renders small pictures of library photos with their saved edits, and keeps
 * the latest few hundred so scrolling back and forth renders nothing again.
 *
 * The engine renders thumbnails on a thread of their own, so filling a large
 * library never slows down the photo being edited.
 */
export class ThumbnailRenderer {
    #engine;
    #editStore;
    #previewFrames;
    #thumbnails = new Map();

    /**
     * @param {object} dependencies - what thumbnails are made with
     * @param {import('./engine.js').Engine} dependencies.engine - renders the pictures
     * @param {import('./edit-store.js').EditStore} dependencies.editStore - the saved edits of every photo
     * @param {import('./preview-frames.js').PreviewFrames} dependencies.previewFrames - where
     *   rendered pictures are exchanged
     */
    constructor({engine, editStore, previewFrames}) {
        this.#engine = engine;
        this.#editStore = editStore;
        this.#previewFrames = previewFrames;
    }

    /**
     * @param {import('./library.js').LibraryPhoto} photo - a library photo
     * @param {number} sizePixels - the largest the picture may be, in either direction
     * @returns {Promise<Gdk.Texture>} a picture of the photo with its current edits
     * @throws {Error} when the photo cannot be read
     */
    async render(photo, sizePixels) {
        const key = photo.file.get_uri();
        const kept = this.#thumbnails.get(key);
        if (kept?.revision === photo.revision && kept.sizePixels >= sizePixels) {
            this.#thumbnails.delete(key);
            this.#thumbnails.set(key, kept);
            return kept.texture;
        }
        const revision = photo.revision;
        const texture = await this.#renderNow(photo.file, sizePixels);
        this.#keep(key, {revision, sizePixels, texture});
        return texture;
    }

    async #renderNow(file, sizePixels) {
        const path = file.get_path();
        if (path === null) {
            throw new Error(`${file.get_uri()} is not a local file`);
        }
        const framePath = this.#previewFrames.nextFramePath();
        const frame = await this.#engine.request({
            command: 'render_thumbnail',
            path,
            max_width_pixels: sizePixels,
            max_height_pixels: sizePixels,
            output_path: framePath,
            ...engineEdits(this.#editStore.load(file)),
        });
        return this.#previewFrames.takeTexture(framePath, frame);
    }

    #keep(key, thumbnail) {
        this.#thumbnails.delete(key);
        this.#thumbnails.set(key, thumbnail);
        if (this.#thumbnails.size > keptThumbnailCount) {
            const [oldestKey] = this.#thumbnails.keys();
            this.#thumbnails.delete(oldestKey);
        }
    }
}
