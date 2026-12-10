import GObject from 'gi://GObject';

import {aspectRatios} from './aspect-ratios.js';
import {fitShape} from './crop-rectangle.js';
import {engineGeometry, isWholeImage} from './saved-edits.js';

const wholeImage = Object.freeze({left: 0, top: 0, width: 1, height: 1});
const quarterTurnsPerTurn = 4;

/**
 * How the open image is flipped, turned and cropped, as the user sees it.
 *
 * Flips and turns are always relative to what is on screen: "flip
 * horizontally" mirrors the picture left to right however it has been turned.
 * The crop is kept in fractions of the turned image, and follows the picture
 * when it is flipped or turned.
 *
 * The engine applies flips before turns, so a horizontal flip of a picture
 * turned on its side is a vertical flip of the original. `toEngine()` gives
 * the engine's form.
 *
 * The straightening angle is the `straighten` adjustment, so it gets a slider
 * like the others. Flipping negates it: a level picture stays level when mirrored.
 *
 * Signals:
 * - `changed`: anything about the geometry changed.
 */
export const ImageGeometry = GObject.registerClass({
    Signals: {'changed': {}},
}, class ImageGeometry extends GObject.Object {
    #sourceSize = {widthPixels: 1, heightPixels: 1};
    #flipsOriginalHorizontally = false;
    #flipsOriginalVertically = false;
    #quarterTurns = 0;
    #crop = wholeImage;
    #aspectRatioName = 'free';
    #isPortrait = false;
    #adjustmentValues;

    /**
     * @param {object} dependencies - what the geometry works with
     * @param {import('./adjustment-values.js').AdjustmentValues} dependencies.adjustmentValues - where
     *   the straightening angle is kept
     */
    constructor({adjustmentValues}) {
        super();
        this.#adjustmentValues = adjustmentValues;
        this.#adjustmentValues.connect('changed', (_values, name) => {
            if (name === 'straighten') {
                this.emit('changed');
            }
        });
    }

    /**
     * Forgets every change, for a newly opened image.
     *
     * @param {{widthPixels: number, heightPixels: number}} sourceSize - the size of the original image
     */
    reset(sourceSize) {
        this.#sourceSize = sourceSize;
        this.#flipsOriginalHorizontally = false;
        this.#flipsOriginalVertically = false;
        this.#quarterTurns = 0;
        this.#crop = wholeImage;
        this.#aspectRatioName = 'free';
        this.#isPortrait = sourceSize.heightPixels > sourceSize.widthPixels;
        this.emit('changed');
    }

    /** Forgets every flip, turn, straightening and crop made to the current image. */
    resetChanges() {
        this.#adjustmentValues.reset('straighten');
        this.reset(this.#sourceSize);
    }

    /** @returns {{left: number, top: number, width: number, height: number}} the crop, in fractions */
    get crop() {
        return {...this.#crop};
    }

    /** @returns {string} the name of the crop shape, from `aspectRatios` */
    get aspectRatioName() {
        return this.#aspectRatioName;
    }

    /** @returns {boolean} whether the crop shape is taller than it is wide */
    get isPortrait() {
        return this.#isPortrait;
    }

    /** @returns {boolean} whether the crop shape can be turned between landscape and portrait */
    get canChangeOrientation() {
        const ratio = this.#landscapeWidthToHeight();
        return ratio !== null && ratio !== 1 && this.#aspectRatioName !== 'original';
    }

    /** @returns {{widthPixels: number, heightPixels: number}} the size of the turned, uncropped image */
    get turnedSize() {
        const {widthPixels, heightPixels} = this.#sourceSize;
        return this.#quarterTurns % 2 === 0 ? {widthPixels, heightPixels} : {widthPixels: heightPixels, heightPixels: widthPixels};
    }

    /** @returns {number|null} the width-to-height ratio the crop keeps, or null for any shape */
    get widthToHeight() {
        if (this.#aspectRatioName === 'original') {
            const {widthPixels, heightPixels} = this.turnedSize;
            return widthPixels / heightPixels;
        }
        const ratio = this.#landscapeWidthToHeight();
        if (ratio === null) {
            return null;
        }
        return this.#isPortrait ? 1 / ratio : ratio;
    }

    /** @returns {{left: number, top: number, width: number, height: number}} the crop, in pixels of the turned image */
    get cropPixels() {
        const {widthPixels, heightPixels} = this.turnedSize;
        return {
            left: this.#crop.left * widthPixels,
            top: this.#crop.top * heightPixels,
            width: this.#crop.width * widthPixels,
            height: this.#crop.height * heightPixels,
        };
    }

    /**
     * @param {{left: number, top: number, width: number, height: number}} crop - the new crop, in
     *   pixels of the turned image
     */
    set cropPixels(crop) {
        const {widthPixels, heightPixels} = this.turnedSize;
        this.#crop = {
            left: crop.left / widthPixels,
            top: crop.top / heightPixels,
            width: crop.width / widthPixels,
            height: crop.height / heightPixels,
        };
        this.emit('changed');
    }

    /** Turns the picture a quarter clockwise. */
    rotateClockwise() {
        const {left, top, width, height} = this.#crop;
        this.#crop = {left: 1 - top - height, top: left, width: height, height: width};
        this.#turnBy(1);
    }

    /** Turns the picture a quarter counterclockwise. */
    rotateCounterclockwise() {
        const {left, top, width, height} = this.#crop;
        this.#crop = {left: top, top: 1 - left - width, width: height, height: width};
        this.#turnBy(quarterTurnsPerTurn - 1);
    }

    /** Mirrors the picture left to right. */
    flipHorizontally() {
        this.#crop = {...this.#crop, left: 1 - this.#crop.left - this.#crop.width};
        this.#mirrorStraightening();
        this.#flipOriginal({vertically: this.#quarterTurns % 2 === 1});
    }

    /** Mirrors the picture top to bottom. */
    flipVertically() {
        this.#crop = {...this.#crop, top: 1 - this.#crop.top - this.#crop.height};
        this.#mirrorStraightening();
        this.#flipOriginal({vertically: this.#quarterTurns % 2 === 0});
    }

    /**
     * Picks the crop shape, and reshapes the crop to the largest of that shape.
     *
     * @param {string} name - a name from `aspectRatios`
     */
    setAspectRatio(name) {
        this.#aspectRatioName = name;
        if (name === 'original') {
            this.#isPortrait = this.turnedSize.heightPixels > this.turnedSize.widthPixels;
        }
        this.#fitCropToShape();
    }

    /** Turns the crop shape between landscape and portrait. */
    toggleOrientation() {
        this.#isPortrait = !this.#isPortrait;
        this.#fitCropToShape();
    }

    /**
     * The geometry as the engine's `render_preview` command takes it.
     *
     * @param {object} options - what to leave out
     * @param {boolean} options.includeCrop - false to show the whole image while the crop is edited
     * @returns {object} the `geometry` object of the command
     */
    toEngine({includeCrop}) {
        return engineGeometry(this.toSaved(), this.#adjustmentValues.get('straighten'), {includeCrop});
    }

    /**
     * @returns {object} the geometry in the form edits are saved in; see `saved-edits.js`
     */
    toSaved() {
        return {
            flip_horizontal: this.#flipsOriginalHorizontally,
            flip_vertical: this.#flipsOriginalVertically,
            quarter_turns: this.#quarterTurns,
            crop: isWholeImage(this.#crop) ? null : {...this.#crop},
            aspect_ratio: this.#aspectRatioName,
            is_portrait: this.#isPortrait,
        };
    }

    /**
     * Brings back saved geometry, after `reset` for the same image.
     *
     * @param {object} saved - the `geometry` of edits read by `parseSavedEdits`
     */
    restore(saved) {
        this.#flipsOriginalHorizontally = saved.flip_horizontal;
        this.#flipsOriginalVertically = saved.flip_vertical;
        this.#quarterTurns = saved.quarter_turns;
        this.#crop = saved.crop ?? wholeImage;
        this.#aspectRatioName = isKnownAspectRatio(saved.aspect_ratio) ? saved.aspect_ratio : 'free';
        this.#isPortrait = saved.is_portrait ?? this.turnedSize.heightPixels > this.turnedSize.widthPixels;
        this.emit('changed');
    }

    #mirrorStraightening() {
        this.#adjustmentValues.set('straighten', -this.#adjustmentValues.get('straighten'));
    }

    #turnBy(quarterTurns) {
        this.#quarterTurns = (this.#quarterTurns + quarterTurns) % quarterTurnsPerTurn;
        this.#isPortrait = !this.#isPortrait;
        this.emit('changed');
    }

    #flipOriginal({vertically}) {
        if (vertically) {
            this.#flipsOriginalVertically = !this.#flipsOriginalVertically;
        } else {
            this.#flipsOriginalHorizontally = !this.#flipsOriginalHorizontally;
        }
        this.emit('changed');
    }

    #landscapeWidthToHeight() {
        if (this.#aspectRatioName === 'original') {
            const {widthPixels, heightPixels} = this.#sourceSize;
            return Math.max(widthPixels, heightPixels) / Math.min(widthPixels, heightPixels);
        }
        return aspectRatios.find(aspectRatio => aspectRatio.name === this.#aspectRatioName)?.widthToHeight ?? null;
    }

    #fitCropToShape() {
        const widthToHeight = this.widthToHeight;
        if (widthToHeight === null) {
            this.emit('changed');
            return;
        }
        this.cropPixels = fitShape(this.cropPixels, widthToHeight, this.turnedSize);
    }
});

function isKnownAspectRatio(name) {
    return aspectRatios.some(aspectRatio => aspectRatio.name === name);
}
