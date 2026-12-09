import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

const indexFormat = 1;
const textDecoder = new TextDecoder();

/**
 * One photo of the library.
 *
 * Signals:
 * - `edited`: its edits were saved, so pictures of it are out of date.
 */
export const LibraryPhoto = GObject.registerClass({
    Signals: {'edited': {}},
}, class LibraryPhoto extends GObject.Object {
    /**
     * @param {object} photo - what is known of the photo
     * @param {Gio.File} photo.file - the photo's file
     * @param {number} photo.editedMilliseconds - when it was last edited or added, in milliseconds since 1970
     */
    constructor({file, editedMilliseconds}) {
        super();
        this.file = file;
        this.editedMilliseconds = editedMilliseconds;
        this.revision = 0;
    }

    /** Records that its edits were just saved. */
    markEdited() {
        this.editedMilliseconds = currentMilliseconds();
        this.revision++;
        this.emit('edited');
    }
});

/**
 * The photos added to JARE, most recently edited first, kept in a small JSON
 * index between runs:
 *
 * ```json
 * {"format": 1, "photos": [{"uri": "file:///home/me/a.jpg", "edited_milliseconds": 1765300000000}]}
 * ```
 *
 * The index is rewritten whole and atomically after every change; it holds a
 * line per photo, so this stays cheap even for large libraries.
 */
export const Library = GObject.registerClass(
class Library extends GObject.Object {
    #indexPath;
    #photos = new Gio.ListStore({itemType: LibraryPhoto.$gtype});

    /**
     * @param {object} location - where the library is kept
     * @param {string} location.indexPath - the index file, created when first needed
     */
    constructor({indexPath}) {
        super();
        this.#indexPath = indexPath;
    }

    /** @returns {Gio.ListModel} the photos, most recently edited first */
    get photos() {
        return this.#photos;
    }

    /** Reads the index. A missing or unreadable index means an empty library. */
    load() {
        this.#photos.remove_all();
        const savedPhotos = this.#readIndex()
            .filter(saved => typeof saved?.uri === 'string' && Number.isFinite(saved.edited_milliseconds))
            .sort((first, second) => second.edited_milliseconds - first.edited_milliseconds)
            .map(saved => new LibraryPhoto({file: Gio.File.new_for_uri(saved.uri), editedMilliseconds: saved.edited_milliseconds}));
        this.#photos.splice(0, 0, savedPhotos);
    }

    /**
     * Adds photos that are not in the library yet, in front, in the given order.
     *
     * @param {Gio.File[]} files - the photos to add
     */
    add(files) {
        const newFiles = files.filter((file, index) => this.find(file) === null &&
            files.findIndex(other => other.equal(file)) === index);
        if (newFiles.length === 0) {
            return;
        }
        const editedMilliseconds = currentMilliseconds();
        this.#photos.splice(0, 0, newFiles.map(file => new LibraryPhoto({file, editedMilliseconds})));
        this.#writeIndex();
    }

    /**
     * Moves a photo to the front, after its edits were saved.
     *
     * @param {Gio.File} file - the photo; added first when it is not in the library
     */
    markEdited(file) {
        this.add([file]);
        const {photo, position} = this.find(file);
        photo.markEdited();
        if (position !== 0) {
            this.#photos.remove(position);
            this.#photos.insert(0, photo);
        }
        this.#writeIndex();
    }

    /**
     * Takes a photo out of the library. Its file and its edits are kept.
     *
     * @param {Gio.File} file - the photo
     * @returns {{photo: LibraryPhoto, position: number}|null} what to give `putBack` to undo it, or
     *   null when the photo was not in the library
     */
    remove(file) {
        const found = this.find(file);
        if (found !== null) {
            this.#photos.remove(found.position);
            this.#writeIndex();
        }
        return found;
    }

    /**
     * Undoes `remove`.
     *
     * @param {{photo: LibraryPhoto, position: number}} removed - what `remove` returned
     */
    putBack({photo, position}) {
        if (this.find(photo.file) !== null) {
            return;
        }
        this.#photos.insert(Math.min(position, this.#photos.get_n_items()), photo);
        this.#writeIndex();
    }

    /**
     * @param {Gio.File} file - a photo
     * @returns {{photo: LibraryPhoto, position: number}|null} the photo and where it is, or null
     */
    find(file) {
        for (let position = 0; position < this.#photos.get_n_items(); position++) {
            const photo = this.#photos.get_item(position);
            if (photo.file.equal(file)) {
                return {photo, position};
            }
        }
        return null;
    }

    #readIndex() {
        try {
            const [, contents] = GLib.file_get_contents(this.#indexPath);
            const index = JSON.parse(textDecoder.decode(contents));
            return index?.format === indexFormat && Array.isArray(index.photos) ? index.photos : [];
        } catch (readError) {
            if (!readError.matches?.(GLib.FileError, GLib.FileError.NOENT)) {
                logError(readError, 'Could not read the library');
            }
            return [];
        }
    }

    #writeIndex() {
        const photos = [...this.#photos].map(photo => ({uri: photo.file.get_uri(), edited_milliseconds: photo.editedMilliseconds}));
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(this.#indexPath), 0o700);
            GLib.file_set_contents(this.#indexPath, JSON.stringify({format: indexFormat, photos}));
        } catch (writeError) {
            logError(writeError, 'Could not save the library');
        }
    }
});

function currentMilliseconds() {
    return Math.floor(GLib.get_real_time() / 1000);
}
