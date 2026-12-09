import GObject from 'gi://GObject';

import {allAdjustments} from './adjustment-definitions.js';

/**
 * The current value of every adjustment of the open image.
 *
 * Values are kept inside each adjustment's range and rounded to the precision
 * it is shown with, so what is stored is exactly what the user sees.
 *
 * Signals:
 * - `changed` (name, value): one adjustment now has a different value.
 */
export const AdjustmentValues = GObject.registerClass({
    Signals: {
        'changed': {param_types: [GObject.TYPE_STRING, GObject.TYPE_DOUBLE]},
    },
}, class AdjustmentValues extends GObject.Object {
    #definitions = new Map(allAdjustments().map(definition => [definition.name, definition]));
    #values = new Map();

    constructor() {
        super();
        this.#values = new Map([...this.#definitions.values()].map(definition => [definition.name, definition.defaultValue]));
    }

    /**
     * @param {string} name - an adjustment name from `adjustmentPanels`
     * @returns {number} its current value
     */
    get(name) {
        return this.#values.get(this.#definition(name).name);
    }

    /**
     * Changes one adjustment, clamped to its range and rounded to its precision.
     * Emits `changed` only when the stored value actually changes.
     *
     * @param {string} name - an adjustment name from `adjustmentPanels`
     * @param {number} value - the new value
     */
    set(name, value) {
        const definition = this.#definition(name);
        const storedValue = clampAndRound(value, definition);
        if (storedValue === this.#values.get(name)) {
            return;
        }
        this.#values.set(name, storedValue);
        this.emit('changed', name, storedValue);
    }

    /**
     * Puts one adjustment back to the value that changes nothing.
     *
     * @param {string} name - an adjustment name from `adjustmentPanels`
     */
    reset(name) {
        this.set(name, this.#definition(name).defaultValue);
    }

    /** Puts every adjustment back to the value that changes nothing. */
    resetAll() {
        for (const name of this.#definitions.keys()) {
            this.reset(name);
        }
    }

    /**
     * @returns {Record<string, number>} every adjustment's value, by name
     */
    toObject() {
        return Object.fromEntries(this.#values);
    }

    #definition(name) {
        const definition = this.#definitions.get(name);
        if (definition === undefined) {
            throw new Error(`There is no adjustment named ${name}`);
        }
        return definition;
    }
});

function clampAndRound(value, definition) {
    const clamped = Math.min(Math.max(value, definition.minimum), definition.maximum);
    const precision = 10 ** definition.digits;
    return Math.round(clamped * precision) / precision;
}
