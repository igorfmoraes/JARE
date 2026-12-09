import GLib from 'gi://GLib';

import {describeEdits} from './saved-edits.js';

const defaultDelayMilliseconds = 500;

/**
 * Saves the edits of the open photo by itself, so there is no Save button and
 * nothing to lose.
 *
 * A change is saved once changes have paused for a moment, so dragging a
 * slider writes once rather than for every step. Leaving the photo, or
 * quitting, saves what is still waiting straight away. Every save moves the
 * photo to the front of the library.
 */
export class EditAutosaver {
    #adjustmentValues;
    #imageGeometry;
    #editStore;
    #library;
    #delayMilliseconds;
    #file = null;
    #timeoutId = 0;

    /**
     * @param {object} dependencies - what the autosaver works with
     * @param {import('./adjustment-values.js').AdjustmentValues} dependencies.adjustmentValues - the
     *   adjustments of the open photo
     * @param {import('./image-geometry.js').ImageGeometry} dependencies.imageGeometry - its flips, turns and crop
     * @param {import('./edit-store.js').EditStore} dependencies.editStore - where edits are saved
     * @param {import('./library.js').Library} dependencies.library - the photos, most recently edited first
     * @param {number} [dependencies.delayMilliseconds] - how long changes must pause before they are saved
     */
    constructor({adjustmentValues, imageGeometry, editStore, library, delayMilliseconds = defaultDelayMilliseconds}) {
        this.#adjustmentValues = adjustmentValues;
        this.#imageGeometry = imageGeometry;
        this.#editStore = editStore;
        this.#library = library;
        this.#delayMilliseconds = delayMilliseconds;
        this.#adjustmentValues.connect('changed', () => this.#scheduleSave());
        this.#imageGeometry.connect('changed', () => this.#scheduleSave());
    }

    /**
     * Starts saving the edits of a photo whose saved edits are now shown.
     * Changes made before this, while the photo was opened, are not edits.
     *
     * @param {Gio.File} file - the photo
     */
    follow(file) {
        this.saveNow();
        this.#file = file;
    }

    /** Saves what is waiting, and stops saving, for example when going back to the library. */
    stopFollowing() {
        this.saveNow();
        this.#file = null;
    }

    /** Saves straight away the changes still waiting for the pause. */
    saveNow() {
        if (this.#timeoutId === 0) {
            return;
        }
        GLib.source_remove(this.#timeoutId);
        this.#timeoutId = 0;
        this.#save();
    }

    #scheduleSave() {
        if (this.#file === null) {
            return;
        }
        if (this.#timeoutId !== 0) {
            GLib.source_remove(this.#timeoutId);
        }
        this.#timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.#delayMilliseconds, () => {
            this.#timeoutId = 0;
            this.#save();
            return GLib.SOURCE_REMOVE;
        });
    }

    #save() {
        const edits = describeEdits({adjustmentValues: this.#adjustmentValues, imageGeometry: this.#imageGeometry});
        try {
            this.#editStore.save(this.#file, edits);
            this.#library.markEdited(this.#file);
        } catch (saveError) {
            logError(saveError, `Could not save the edits of ${this.#file.get_uri()}`);
        }
    }
}
