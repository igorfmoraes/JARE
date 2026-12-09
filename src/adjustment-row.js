import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {formatAdjustmentValue} from './adjustment-definitions.js';

const pageStepsPerStep = 10;

/**
 * One adjustment: its title and current value on one line, the slider below.
 * Double-clicking anywhere on the row puts the adjustment back to its default.
 *
 * The row shows and changes a value kept in an `AdjustmentValues`, so a change
 * made anywhere else, such as resetting every adjustment, shows up here too.
 */
export const AdjustmentRow = GObject.registerClass({
    GTypeName: 'JareAdjustmentRow',
}, class AdjustmentRow extends Gtk.Box {
    #definition;
    #adjustmentValues;
    #valueLabel;
    #scale;

    /**
     * @param {object} properties - the box's GObject properties, plus:
     * @param {object} properties.definition - the adjustment from `adjustmentPanels`
     * @param {import('./adjustment-values.js').AdjustmentValues} properties.adjustmentValues - where
     *   the value is kept
     */
    constructor({definition, adjustmentValues, ...properties}) {
        super({orientation: Gtk.Orientation.VERTICAL, spacing: 4, cssClasses: ['adjustment-row'], ...properties});
        this.#definition = definition;
        this.#adjustmentValues = adjustmentValues;
        const titleLabel = new Gtk.Label({label: definition.title, xalign: 0, hexpand: true, cssClasses: ['caption']});
        this.#valueLabel = new Gtk.Label({xalign: 1, cssClasses: ['caption', 'numeric', 'dim-label']});
        this.#scale = this.#createScale();
        this.append(this.#createHeader(titleLabel));
        this.append(this.#scale);
        this.#followValue();
        this.#resetOnDoubleClick();
    }

    #createHeader(titleLabel) {
        const header = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 6});
        header.append(titleLabel);
        header.append(this.#valueLabel);
        return header;
    }

    #createScale() {
        const definition = this.#definition;
        const scale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                lower: definition.minimum,
                upper: definition.maximum,
                stepIncrement: definition.step,
                pageIncrement: definition.step * pageStepsPerStep,
                value: definition.defaultValue,
            }),
            digits: definition.digits,
            roundDigits: definition.digits,
            drawValue: false,
            hexpand: true,
        });
        scale.update_property([Gtk.AccessibleProperty.LABEL], [definition.title]);
        return scale;
    }

    #followValue() {
        const name = this.#definition.name;
        this.#scale.connect('value-changed', () => this.#adjustmentValues.set(name, this.#scale.get_value()));
        this.#adjustmentValues.connect('changed', (_values, changedName, value) => {
            if (changedName === name) {
                this.#showValue(value);
            }
        });
        this.#showValue(this.#adjustmentValues.get(name));
    }

    #showValue(value) {
        const text = formatAdjustmentValue(this.#definition, value);
        this.#valueLabel.label = text;
        this.#scale.update_property([Gtk.AccessibleProperty.VALUE_TEXT], [text]);
        this.#scale.hasOrigin = value >= 0;
        if (this.#scale.get_value() !== value) {
            this.#scale.set_value(value);
        }
    }

    #resetOnDoubleClick() {
        const clicking = new Gtk.GestureClick({propagationPhase: Gtk.PropagationPhase.CAPTURE});
        clicking.connect('pressed', (_gesture, pressCount) => {
            if (pressCount === 2) {
                this.#adjustmentValues.reset(this.#definition.name);
            }
        });
        this.add_controller(clicking);
    }
});
