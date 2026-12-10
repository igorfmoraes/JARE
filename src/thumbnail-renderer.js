import Gio from 'gi://Gio';

import {engineEdits} from './saved-edits.js';

const keptThumbnailCount = 300;

/**
 * Renders small pictures of library photos with their saved edits, and keeps
 * the latest few hundred so scrolling back and forth renders nothing again.
 * Every picture is also kept on disk, so the next launch shows it at once.
 *
 * The engine renders thumbnails on a thread of their own, so filling a large
 * library never slows down the photo being edited.
 */
export class ThumbnailRenderer {
    #engine;
    #editStore;
    #previewFrames;
    #thumbnailCache;
    #thumbnails = new Map();

    /**
     * @param {object} dependencies - what thumbnails are made with
     * @param {import('./engine.js').Engine} dependencies.engine - renders the pictures
     * @param {import('./edit-store.js').EditStore} dependencies.editStore - the saved edits of every photo
     * @param {import('./preview-frames.js').PreviewFrames} dependencies.previewFrames - where
     *   rendered pictures are exchanged
     * @param {import('./thumbnail-cache.js').ThumbnailCache} dependencies.thumbnailCache - pictures
     *   kept from earlier launches
     */
    constructor({engine, editStore, previewFrames, thumbnailCache}) {
        this.#engine = engine;
        this.#editStore = editStore;
        this.#previewFrames = previewFrames;
        this.#thumbnailCache = thumbnailCache;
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
        const edits = engineEdits(this.#editStore.load(photo.file));
        const fingerprint = this.#fingerprint(photo.file, edits, sizePixels);
        const texture = this.#thumbnailCache.load(photo.file, fingerprint) ??
            await this.#renderNow(photo.file, sizePixels, {edits, fingerprint});
        this.#keep(key, {revision, sizePixels, texture});
        return texture;
    }

    async #renderNow(file, sizePixels, {edits, fingerprint}) {
        const path = file.get_path();
        if (path === null) {
            throw new Error(`${file.get_uri()} is not a local file`);
        }
        const framePath = this.#previewFrames.nextFramePath();
        const frame = await this.#engine.request({
            command: 'render_thumbnail',
            path,
            cache_path: this.#thumbnailCache.pathToWrite(file, fingerprint),
            max_width_pixels: sizePixels,
            max_height_pixels: sizePixels,
            output_path: framePath,
            ...edits,
        });
        this.#thumbnailCache.forgetOthers(file, fingerprint);
        return this.#previewFrames.takeTexture(framePath, frame);
    }

    // A photo changed on disk, or edited in another way, needs a new picture,
    // and a picture for a smaller screen will not do for a larger one.
    #fingerprint(file, edits, sizePixels) {
        const information = file.query_info('time::modified,standard::size', Gio.FileQueryInfoFlags.NONE, null);
        return JSON.stringify({
            modified: information.get_modification_date_time().to_unix_usec(),
            sizeBytes: information.get_size(),
            sizePixels,
            edits,
        });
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
