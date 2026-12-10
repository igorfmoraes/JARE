import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/**
 * Thumbnails kept on disk between launches, so a library shows at once
 * instead of decoding every photo again.
 *
 * Each photo has a directory, named after a checksum of its location, with
 * one JPEG in it named after a checksum of a fingerprint: whatever the picture
 * depends on, such as when the photo last changed, its edits and the size.
 * A changed fingerprint finds no file, so a stale picture is never shown, and
 * saving a new one removes the old.
 *
 * The engine writes the files; this only names, reads and tidies them.
 */
export class ThumbnailCache {
    #directoryPath;

    /**
     * @param {object} location - where the thumbnails live
     * @param {string} location.directoryPath - the cache directory, created when first needed
     */
    constructor({directoryPath}) {
        this.#directoryPath = directoryPath;
    }

    /**
     * @param {Gio.File} photo - a photo
     * @param {string} fingerprint - everything its thumbnail depends on
     * @returns {Gdk.Texture|null} the kept thumbnail, or null when there is none for this fingerprint
     */
    load(photo, fingerprint) {
        const path = this.#thumbnailPath(photo, fingerprint);
        try {
            return Gdk.Texture.new_from_filename(path);
        } catch (loadError) {
            if (!loadError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) &&
                !loadError.matches?.(GLib.FileError, GLib.FileError.NOENT)) {
                logError(loadError, `Could not read the kept thumbnail ${path}`);
            }
            return null;
        }
    }

    /**
     * Where the engine should write the thumbnail for this fingerprint. The
     * photo's directory is created.
     *
     * @param {Gio.File} photo - a photo
     * @param {string} fingerprint - everything its thumbnail depends on
     * @returns {string} the path to write
     */
    pathToWrite(photo, fingerprint) {
        GLib.mkdir_with_parents(this.#photoDirectoryPath(photo), 0o700);
        return this.#thumbnailPath(photo, fingerprint);
    }

    /**
     * Deletes the photo's thumbnails other than the one for this fingerprint.
     *
     * @param {Gio.File} photo - a photo
     * @param {string} fingerprint - the fingerprint of the thumbnail to keep
     */
    forgetOthers(photo, fingerprint) {
        const keptName = GLib.path_get_basename(this.#thumbnailPath(photo, fingerprint));
        const directory = Gio.File.new_for_path(this.#photoDirectoryPath(photo));
        try {
            for (const information of directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null)) {
                if (information.get_name() !== keptName) {
                    directory.get_child(information.get_name()).delete(null);
                }
            }
        } catch (tidyError) {
            logError(tidyError, `Could not remove old thumbnails of ${photo.get_uri()}`);
        }
    }

    #photoDirectoryPath(photo) {
        return GLib.build_filenamev([this.#directoryPath, checksum(photo.get_uri())]);
    }

    #thumbnailPath(photo, fingerprint) {
        return GLib.build_filenamev([this.#photoDirectoryPath(photo), `${checksum(fingerprint)}.jpg`]);
    }
}

function checksum(text) {
    return GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, text, -1);
}
