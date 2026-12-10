import Gio from 'gi://Gio';

import {engineEdits} from './saved-edits.js';

/** The extended attribute the document portal gives files chosen through it. */
const hostPathAttribute = 'xattr::document-portal.host-path';

/** Raised instead of writing over the photo being exported: originals are never changed. */
export class OriginalFileError extends Error {
    name = 'OriginalFileError';
}

/**
 * Saves photos with their saved edits as new image files. The engine renders
 * and writes the file; the original is only read.
 */
export class PhotoExporter {
    #engine;
    #editStore;

    /**
     * @param {object} dependencies - what exporting works with
     * @param {import('./engine.js').Engine} dependencies.engine - renders and writes the file
     * @param {import('./edit-store.js').EditStore} dependencies.editStore - the edits to apply
     */
    constructor({engine, editStore}) {
        this.#engine = engine;
        this.#editStore = editStore;
    }

    /**
     * Writes `photoFile`, with its saved edits, to `outputFile`. Save edits
     * still waiting before calling this.
     *
     * @param {Gio.File} photoFile - the photo to export
     * @param {Gio.File} outputFile - the file to write, replaced when it exists
     * @param {object} options - how to write it
     * @param {string} options.formatName - a name from `exportFormats`
     * @param {number} options.qualityPercent - the JPEG quality, from 1 to 100
     * @param {number} options.longSidePixels - the longest the longer side may be, or 0 for full size
     * @returns {Promise<{width_pixels: number, height_pixels: number}>} the size written
     * @throws {OriginalFileError} when `outputFile` is the photo itself
     * @throws {Error} when either file is not local, or the engine fails
     */
    export(photoFile, outputFile, {formatName, qualityPercent, longSidePixels}) {
        const outputPath = localPath(outputFile);
        if (hostPath(outputFile) === localPath(photoFile)) {
            return Promise.reject(new OriginalFileError(`${outputPath} is the original photo`));
        }
        return this.#engine.request({
            command: 'export_image',
            path: localPath(photoFile),
            output_path: outputPath,
            format: formatName,
            quality_percent: qualityPercent,
            max_long_side_pixels: longSidePixels > 0 ? longSidePixels : null,
            ...engineEdits(this.#editStore.load(photoFile)),
        });
    }
}

function localPath(file) {
    const path = file.get_path();
    if (path === null) {
        throw new Error(`${file.get_uri()} is not a local file`);
    }
    return path;
}

// A file chosen through the document portal has a path of its own inside the
// sandbox; the portal records where it really is. A new file has no record.
function hostPath(file) {
    try {
        const information = file.query_info(hostPathAttribute, Gio.FileQueryInfoFlags.NONE, null);
        return information.get_attribute_string(hostPathAttribute) ?? file.get_path();
    } catch {
        return file.get_path();
    }
}
