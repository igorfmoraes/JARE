import GLib from 'gi://GLib';

import {parseSavedEdits} from './saved-edits.js';

const textDecoder = new TextDecoder();

/**
 * Where the edits of every photo are kept: one small JSON file each, named
 * after a checksum of the photo's location, in a directory of JARE's own.
 * Originals are never written to.
 *
 * Files are read and written whole and at once. They are a few hundred bytes,
 * and writing them atomically means a crash never leaves half an edit behind.
 * The edits of a photo removed from the library are kept, so adding it again
 * brings them back.
 */
export class EditStore {
    #directoryPath;

    /**
     * @param {object} location - where the edits live
     * @param {string} location.directoryPath - the directory holding the edit files, created when first needed
     */
    constructor({directoryPath}) {
        this.#directoryPath = directoryPath;
    }

    /**
     * @param {Gio.File} photo - a photo
     * @returns {object|null} its saved edits, or null when it has none that can be read
     */
    load(photo) {
        try {
            const [, contents] = GLib.file_get_contents(this.#editsPath(photo));
            return parseSavedEdits(textDecoder.decode(contents));
        } catch (readError) {
            if (!readError.matches?.(GLib.FileError, GLib.FileError.NOENT)) {
                logError(readError, `Could not read the edits of ${photo.get_uri()}`);
            }
            return null;
        }
    }

    /**
     * Replaces the saved edits of a photo.
     *
     * @param {Gio.File} photo - a photo
     * @param {object} edits - its edits, in the form `describeEdits` gives
     * @throws {GLib.Error} when the file cannot be written
     */
    save(photo, edits) {
        GLib.mkdir_with_parents(this.#directoryPath, 0o700);
        GLib.file_set_contents(this.#editsPath(photo), JSON.stringify(edits));
    }

    #editsPath(photo) {
        const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, photo.get_uri(), -1);
        return GLib.build_filenamev([this.#directoryPath, `${checksum}.json`]);
    }
}
