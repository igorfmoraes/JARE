import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {SidebarButtonContent} from './sidebar-button-content.js';

/** Presses longer than this are a hold, which shows the original only until release. */
const holdMicroseconds = 250 * 1000;
const actionName = 'win.show-original';

/**
 * Compares the photo with its original through the boolean action
 * `win.show-original`.
 *
 * A click switches between the edited photo and the original, and stays. A
 * press held longer shows the original only while held, for a quick look.
 */
export const ShowOriginalButton = GObject.registerClass({
    GTypeName: 'JareShowOriginalButton',
}, class ShowOriginalButton extends Gtk.ToggleButton {
    #wasShowingOriginal = false;
    #pressMicroseconds = 0;

    constructor() {
        super({
            actionName,
            child: new SidebarButtonContent({iconName: 'view-reveal-symbolic', label: _('Show Original')}),
            tooltipText: _('Show Original (\\)'),
            cssClasses: ['flat'],
        });
        this.update_property([Gtk.AccessibleProperty.LABEL, Gtk.AccessibleProperty.DESCRIPTION],
            [_('Show Original'), _('Click to switch between the original and the edits, or hold to look at the original.')]);
        this.#handlePressesItself();
    }

    /** @param {boolean} isCompact - true to show only the icon, as in a narrow window */
    set compact(isCompact) {
        this.child.compact = isCompact;
    }

    #handlePressesItself() {
        // The button's own click only switches on release, too late for a hold,
        // and after this gesture's release it would switch a second time. It is
        // turned off; Space and Enter do not go through it and still switch.
        this.#turnOffOwnClicks();
        const press = new Gtk.GestureClick({propagationPhase: Gtk.PropagationPhase.CAPTURE});
        press.connect('pressed', gesture => {
            gesture.set_state(Gtk.EventSequenceState.CLAIMED);
            this.#wasShowingOriginal = this.active;
            this.#pressMicroseconds = GLib.get_monotonic_time();
            this.#showOriginal(true);
        });
        press.connect('released', () => {
            const isHold = GLib.get_monotonic_time() - this.#pressMicroseconds >= holdMicroseconds;
            this.#showOriginal(isHold ? this.#wasShowingOriginal : !this.#wasShowingOriginal);
        });
        press.connect('cancel', () => this.#showOriginal(this.#wasShowingOriginal));
        this.add_controller(press);
    }

    #turnOffOwnClicks() {
        const controllers = this.observe_controllers();
        for (let index = 0; index < controllers.get_n_items(); index++) {
            const controller = controllers.get_item(index);
            if (controller instanceof Gtk.GestureClick) {
                controller.propagationPhase = Gtk.PropagationPhase.NONE;
            }
        }
    }

    #showOriginal(showsOriginal) {
        if (this.active !== showsOriginal) {
            this.activate_action(actionName, null);
        }
    }
});
