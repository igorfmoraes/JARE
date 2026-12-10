import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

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
            child: new Adw.ButtonContent({
                iconName: 'view-reveal-symbolic',
                label: _('Show Original'),
                halign: Gtk.Align.START,
            }),
            tooltipText: _('Click to switch, or hold to peek (\\)'),
            cssClasses: ['flat'],
        });
        this.#handlePressesItself();
    }

    #handlePressesItself() {
        // The button's own click handling would only switch on release, too
        // late for a hold, so this gesture claims presses before it sees them.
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

    #showOriginal(showsOriginal) {
        if (this.active !== showsOriginal) {
            this.activate_action(actionName, null);
        }
    }
});
