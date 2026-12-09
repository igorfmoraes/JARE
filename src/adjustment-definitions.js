/**
 * Every slider in the editor, grouped by the panel it appears in.
 *
 * A panel is a list of sections, drawn with separators between them; a section
 * may have a title. Each adjustment has:
 * - `name`: its identifier, the same in saved edits and in engine commands
 * - `title`: what the slider is labelled with
 * - `minimum`, `maximum`, `defaultValue`: its range, and the value that changes nothing
 * - `step`: how far one arrow key press moves it
 * - `digits`: how many decimals are shown
 * - `unit`: shown after the value, when the number alone would be ambiguous
 *
 * Ranges follow the conventions of Lightroom, darktable and RawTherapee, so the
 * numbers mean what photographers expect.
 */

const unitsWrittenWithoutSpace = new Set(['°']);

function bipolar(name, title) {
    return {name, title, minimum: -100, maximum: 100, defaultValue: 0, step: 1, digits: 0, unit: null};
}

function percentage(name, title, defaultValue) {
    return {name, title, minimum: 0, maximum: 100, defaultValue, step: 1, digits: 0, unit: null};
}

/** @type {Readonly<Record<string, ReadonlyArray<{title: string|null, adjustments: object[]}>>>} */
export const adjustmentPanels = Object.freeze({
    'crop-and-rotate': [{
        title: null,
        adjustments: [
            {name: 'straighten', title: _('Straighten'), minimum: -45, maximum: 45, defaultValue: 0, step: 0.1, digits: 1, unit: _('°')},
        ],
    }],
    'light': [{
        title: null,
        adjustments: [
            {name: 'exposure', title: _('Exposure'), minimum: -5, maximum: 5, defaultValue: 0, step: 0.05, digits: 2, unit: _('EV')},
            bipolar('contrast', _('Contrast')),
            bipolar('highlights', _('Highlights')),
            bipolar('shadows', _('Shadows')),
            bipolar('whites', _('Whites')),
            bipolar('blacks', _('Blacks')),
        ],
    }],
    'color': [{
        title: null,
        adjustments: [
            bipolar('temperature', _('Temperature')),
            bipolar('tint', _('Tint')),
            bipolar('vibrance', _('Vibrance')),
            bipolar('saturation', _('Saturation')),
        ],
    }],
    'effects': [{
        title: null,
        adjustments: [
            bipolar('texture', _('Texture')),
            bipolar('clarity', _('Clarity')),
            bipolar('dehaze', _('Dehaze')),
        ],
    }, {
        title: _('Vignette'),
        adjustments: [
            bipolar('vignette_amount', _('Amount')),
            percentage('vignette_midpoint', _('Midpoint'), 50),
            percentage('vignette_feather', _('Feather'), 50),
            bipolar('vignette_roundness', _('Roundness')),
        ],
    }, {
        title: _('Grain'),
        adjustments: [
            percentage('grain_amount', _('Amount'), 0),
            percentage('grain_size', _('Size'), 25),
            percentage('grain_roughness', _('Roughness'), 50),
        ],
    }],
    'detail': [{
        title: _('Sharpening'),
        adjustments: [
            {name: 'sharpening_amount', title: _('Amount'), minimum: 0, maximum: 150, defaultValue: 0, step: 1, digits: 0, unit: null},
            {name: 'sharpening_radius', title: _('Radius'), minimum: 0.5, maximum: 3, defaultValue: 1, step: 0.1, digits: 1, unit: _('px')},
            percentage('sharpening_detail', _('Detail'), 25),
            percentage('sharpening_threshold', _('Threshold'), 0),
        ],
    }, {
        title: _('Noise Reduction'),
        adjustments: [
            percentage('noise_reduction_amount', _('Amount'), 0),
            percentage('noise_reduction_detail', _('Detail'), 50),
            percentage('noise_reduction_contrast', _('Contrast'), 0),
        ],
    }, {
        title: _('Color Noise Reduction'),
        adjustments: [
            percentage('color_noise_reduction_amount', _('Amount'), 0),
            percentage('color_noise_reduction_detail', _('Detail'), 50),
            percentage('color_noise_reduction_smoothness', _('Smoothness'), 50),
        ],
    }],
});

/**
 * Every adjustment of every panel, in display order.
 *
 * @returns {object[]} the adjustment definitions
 */
export function allAdjustments() {
    return Object.values(adjustmentPanels)
        .flatMap(sections => sections.flatMap(section => section.adjustments));
}

/**
 * Writes a value the way the slider shows it: with the adjustment's decimals,
 * the reader's decimal separator, a sign when the slider goes both ways, and
 * the unit, if any.
 *
 * @param {object} definition - an adjustment from `adjustmentPanels`
 * @param {number} value - the value to show
 * @returns {string} for example "+0.50 EV", "−12", "1.0 px" or "50"
 */
export function formatAdjustmentValue(definition, value) {
    const number = new Intl.NumberFormat(undefined, {
        minimumFractionDigits: definition.digits,
        maximumFractionDigits: definition.digits,
        signDisplay: definition.minimum < 0 ? 'exceptZero' : 'never',
    }).format(value).replace('-', '−');
    if (definition.unit === null) {
        return number;
    }
    return unitsWrittenWithoutSpace.has(definition.unit) ? `${number}${definition.unit}` : `${number} ${definition.unit}`;
}
