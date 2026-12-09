/**
 * Edits as they are kept on disk, one small JSON document per photo:
 *
 * ```json
 * {
 *   "format": 1,
 *   "adjustments": {"exposure": 0.5, "straighten": -2.5},
 *   "geometry": {
 *     "flip_horizontal": false, "flip_vertical": true, "quarter_turns": 1,
 *     "crop": {"left": 0.1, "top": 0, "width": 0.8, "height": 1},
 *     "aspect_ratio": "3:2", "is_portrait": true
 *   }
 * }
 * ```
 *
 * Only adjustments that differ from their default are written. Flips are those
 * of the original image, as the engine applies them, so a thumbnail can be
 * rendered from saved edits without opening the photo for editing.
 */

export const savedEditsFormat = 1;

/** Edits that change nothing. */
export const noEdits = Object.freeze({
    format: savedEditsFormat,
    adjustments: Object.freeze({}),
    geometry: Object.freeze({
        flip_horizontal: false,
        flip_vertical: false,
        quarter_turns: 0,
        crop: null,
        aspect_ratio: 'free',
        is_portrait: null,
    }),
});

const quarterTurnsPerTurn = 4;

/**
 * Describes the current edits of the open photo, ready to be saved.
 *
 * @param {object} edits - the edits of the open photo
 * @param {import('./adjustment-values.js').AdjustmentValues} edits.adjustmentValues - its adjustments
 * @param {import('./image-geometry.js').ImageGeometry} edits.imageGeometry - its flips, turns and crop
 * @returns {object} the saved form, as described above
 */
export function describeEdits({adjustmentValues, imageGeometry}) {
    return {
        format: savedEditsFormat,
        adjustments: adjustmentValues.changedValues(),
        geometry: imageGeometry.toSaved(),
    };
}

/**
 * Reads saved edits, keeping only what is well formed: a damaged or foreign
 * file must never stop a photo from opening.
 *
 * @param {string} text - the saved JSON document
 * @returns {object|null} the edits, or null when the text is not saved edits
 */
export function parseSavedEdits(text) {
    let document;
    try {
        document = JSON.parse(text);
    } catch {
        return null;
    }
    if (document?.format !== savedEditsFormat) {
        return null;
    }
    return {
        format: savedEditsFormat,
        adjustments: numbersOnly(document.adjustments),
        geometry: wellFormedGeometry(document.geometry),
    };
}

/**
 * The geometry as the engine's render commands take it.
 *
 * @param {object} geometry - the `geometry` of saved edits
 * @param {number} straightenDegrees - the straightening angle
 * @param {object} options - what to leave out
 * @param {boolean} options.includeCrop - false to render the whole image
 * @returns {object} the `geometry` object of a render command
 */
export function engineGeometry(geometry, straightenDegrees, {includeCrop}) {
    const isCropped = includeCrop && geometry.crop !== null && !isWholeImage(geometry.crop);
    return {
        flip_horizontal: geometry.flip_horizontal,
        flip_vertical: geometry.flip_vertical,
        quarter_turns: geometry.quarter_turns,
        straighten_degrees: straightenDegrees,
        crop: isCropped ? {...geometry.crop} : null,
    };
}

/**
 * Saved edits as a render command takes them.
 *
 * @param {object|null} savedEdits - edits from `parseSavedEdits`, or null for none
 * @returns {{adjustments: object, geometry: object}} the fields of a render command
 */
export function engineEdits(savedEdits) {
    const {adjustments, geometry} = savedEdits ?? noEdits;
    return {
        adjustments,
        geometry: engineGeometry(geometry, adjustments.straighten ?? 0, {includeCrop: true}),
    };
}

/**
 * @param {{left: number, top: number, width: number, height: number}} crop - a crop, in fractions
 * @returns {boolean} whether it keeps the whole image
 */
export function isWholeImage(crop) {
    return crop.left <= 0 && crop.top <= 0 && crop.width >= 1 && crop.height >= 1;
}

function numbersOnly(values) {
    const entries = Object.entries(values ?? {}).filter(([, value]) => Number.isFinite(value));
    return Object.fromEntries(entries);
}

function wellFormedGeometry(geometry) {
    const {flip_horizontal: flipHorizontal, flip_vertical: flipVertical, quarter_turns: quarterTurns} = geometry ?? {};
    return {
        flip_horizontal: flipHorizontal === true,
        flip_vertical: flipVertical === true,
        quarter_turns: Number.isInteger(quarterTurns) ? ((quarterTurns % quarterTurnsPerTurn) + quarterTurnsPerTurn) % quarterTurnsPerTurn : 0,
        crop: wellFormedCrop(geometry?.crop),
        aspect_ratio: typeof geometry?.aspect_ratio === 'string' ? geometry.aspect_ratio : 'free',
        is_portrait: typeof geometry?.is_portrait === 'boolean' ? geometry.is_portrait : null,
    };
}

function wellFormedCrop(crop) {
    const sides = [crop?.left, crop?.top, crop?.width, crop?.height];
    const isInside = sides.every(side => Number.isFinite(side) && side >= 0 && side <= 1);
    if (!isInside || crop.width === 0 || crop.height === 0) {
        return null;
    }
    return {left: crop.left, top: crop.top, width: crop.width, height: crop.height};
}
