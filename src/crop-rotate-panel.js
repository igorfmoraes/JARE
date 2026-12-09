import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {AdjustmentRow} from './adjustment-row.js';
import {adjustmentPanels} from './adjustment-definitions.js';
import {aspectRatios} from './aspect-ratios.js';

/**
 * The Crop & Rotate panel: flip and turn buttons, the crop shape, the
 * straightening slider, and a way to undo all of it. The crop itself is
 * dragged on the photo, in a `CropFrame`.
 *
 * Each control is an action in the panel's `crop` group, so they can be given
 * shortcuts later.
 */
export const CropRotatePanel = GObject.registerClass({
    GTypeName: 'JareCropRotatePanel',
}, class CropRotatePanel extends Gtk.Box {
    #imageGeometry;
    #actions = new Gio.SimpleActionGroup();
    #orientationButton;
    #aspectRatioButton;

    /**
     * @param {object} properties - the box's GObject properties, plus:
     * @param {import('./image-geometry.js').ImageGeometry} properties.imageGeometry - the
     *   geometry the controls show and change
     * @param {import('./adjustment-values.js').AdjustmentValues} properties.adjustmentValues - where
     *   the straightening slider's value is kept
     */
    constructor({imageGeometry, adjustmentValues, ...properties}) {
        super({orientation: Gtk.Orientation.VERTICAL, spacing: 12, cssClasses: ['crop-rotate-panel'], ...properties});
        this.#imageGeometry = imageGeometry;
        this.#addActions();
        this.append(this.#createTransformButtons());
        this.append(this.#createAspectRatioControls());
        for (const definition of adjustmentPanels['crop-and-rotate'].flatMap(section => section.adjustments)) {
            this.append(new AdjustmentRow({definition, adjustmentValues}));
        }
        this.append(new Gtk.Button({
            label: _('_Reset'),
            useUnderline: true,
            actionName: 'crop.reset',
            tooltipText: _('Undo every flip, turn, straightening and crop'),
            halign: Gtk.Align.START,
            cssClasses: ['flat'],
        }));
        this.#imageGeometry.connect('changed', () => this.#showGeometry());
        this.#showGeometry();
    }

    #addActions() {
        const geometry = this.#imageGeometry;
        this.#addAction('flip-horizontally', () => geometry.flipHorizontally());
        this.#addAction('flip-vertically', () => geometry.flipVertically());
        this.#addAction('rotate-left', () => geometry.rotateCounterclockwise());
        this.#addAction('rotate-right', () => geometry.rotateClockwise());
        this.#addAction('toggle-orientation', () => geometry.toggleOrientation());
        this.#addAction('reset', () => geometry.resetChanges());
        const aspectRatioAction = new Gio.SimpleAction({
            name: 'aspect-ratio',
            parameterType: new GLib.VariantType('s'),
            state: new GLib.Variant('s', geometry.aspectRatioName),
        });
        aspectRatioAction.connect('activate', (_action, name) => geometry.setAspectRatio(name.unpack()));
        this.#actions.add_action(aspectRatioAction);
        this.insert_action_group('crop', this.#actions);
    }

    #addAction(name, activate) {
        const action = new Gio.SimpleAction({name});
        action.connect('activate', activate);
        this.#actions.add_action(action);
    }

    #createTransformButtons() {
        const grid = new Gtk.Grid({rowSpacing: 6, columnSpacing: 6, columnHomogeneous: true});
        const buttons = [
            {action: 'flip-horizontally', iconName: 'view-mirror-symbolic', label: _('Flip H'), tooltip: _('Flip Horizontally')},
            {action: 'flip-vertically', iconName: 'view-mirror-vertical-symbolic', label: _('Flip V'), tooltip: _('Flip Vertically')},
            {action: 'rotate-left', iconName: 'object-rotate-left-symbolic', label: _('Left'), tooltip: _('Rotate Left')},
            {action: 'rotate-right', iconName: 'object-rotate-right-symbolic', label: _('Right'), tooltip: _('Rotate Right')},
        ];
        buttons.forEach((button, index) => {
            grid.attach(createTransformButton(button), index % 2, Math.floor(index / 2), 1, 1);
        });
        return grid;
    }

    #createAspectRatioControls() {
        const menu = new Gio.Menu();
        for (const aspectRatio of aspectRatios) {
            const item = Gio.MenuItem.new(aspectRatio.title, null);
            item.set_action_and_target_value('crop.aspect-ratio', new GLib.Variant('s', aspectRatio.name));
            menu.append_item(item);
        }
        this.#orientationButton = new Gtk.Button({iconName: 'landscape-symbolic', actionName: 'crop.toggle-orientation'});
        this.#aspectRatioButton = new Gtk.MenuButton({
            menuModel: menu,
            alwaysShowArrow: true,
            hexpand: true,
            tooltipText: _('Aspect Ratio'),
        });
        const controls = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, cssClasses: ['linked']});
        controls.append(this.#orientationButton);
        controls.append(this.#aspectRatioButton);
        return controls;
    }

    #showGeometry() {
        const geometry = this.#imageGeometry;
        this.#actions.lookup_action('aspect-ratio').set_state(new GLib.Variant('s', geometry.aspectRatioName));
        const aspectRatio = aspectRatios.find(candidate => candidate.name === geometry.aspectRatioName);
        this.#aspectRatioButton.label = aspectRatio.title;
        this.#actions.lookup_action('toggle-orientation').enabled = geometry.canChangeOrientation;
        this.#orientationButton.tooltipText = geometry.isPortrait ? _('Switch to Landscape') : _('Switch to Portrait');
        this.#orientationButton.iconName = geometry.isPortrait ? 'portrait-symbolic' : 'landscape-symbolic';
    }
});

function createTransformButton({action, iconName, label, tooltip}) {
    return new Gtk.Button({
        actionName: `crop.${action}`,
        child: new Adw.ButtonContent({iconName, label, halign: Gtk.Align.START}),
        tooltipText: tooltip,
        cssClasses: ['flat'],
    });
}
