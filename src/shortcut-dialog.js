import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

// Keys used for typing and moving around: without Ctrl, Alt or Super, taking
// them for a shortcut would stop them working everywhere else.
const navigationKeys = new Set([
    Gdk.KEY_space, Gdk.KEY_Return, Gdk.KEY_KP_Enter, Gdk.KEY_Tab, Gdk.KEY_ISO_Left_Tab, Gdk.KEY_Delete,
    Gdk.KEY_Left, Gdk.KEY_Right, Gdk.KEY_Up, Gdk.KEY_Down, Gdk.KEY_Home, Gdk.KEY_End, Gdk.KEY_Page_Up, Gdk.KEY_Page_Down,
]);
const commandModifiers = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK | Gdk.ModifierType.SUPER_MASK;

/**
 * Asks for a new shortcut for one action, the way GNOME Settings does: the
 * next keys pressed become the shortcut. Esc cancels and Backspace disables
 * it. Keys another action already uses are only taken after asking.
 */
export const ShortcutDialog = GObject.registerClass({
    GTypeName: 'JareShortcutDialog',
}, class ShortcutDialog extends Adw.Dialog {
    #shortcutSettings;
    #shortcut;
    #shortcutLabel;
    #problemLabel;
    #conflictButtons;
    #pendingAccelerator = null;

    /**
     * @param {object} dependencies - what the dialog changes
     * @param {import('./shortcut-settings.js').ShortcutSettings} dependencies.shortcutSettings - the
     *   shortcuts in use, where the new one is saved
     * @param {{actionName: string, title: string}} dependencies.shortcut - the action to change
     */
    constructor({shortcutSettings, shortcut}) {
        super({title: _('Set Shortcut'), contentWidth: 420});
        this.#shortcutSettings = shortcutSettings;
        this.#shortcut = shortcut;
        this.child = this.#createContent();
        this.#listenForKeys();
        shortcutSettings.suspend();
        this.connect('closed', () => shortcutSettings.resume());
    }

    #createContent() {
        const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18, marginTop: 12, marginBottom: 24, marginStart: 24, marginEnd: 24});
        content.append(new Gtk.Label({label: _('Press the new shortcut for “%s”.').format(this.#shortcut.title), wrap: true, justify: Gtk.Justification.CENTER}));
        this.#shortcutLabel = new Adw.ShortcutLabel({
            accelerator: this.#shortcutSettings.acceleratorsFor(this.#shortcut.actionName).join(' '),
            disabledText: _('Disabled'),
            halign: Gtk.Align.CENTER,
        });
        content.append(this.#shortcutLabel);
        this.#problemLabel = new Gtk.Label({wrap: true, justify: Gtk.Justification.CENTER, visible: false});
        content.append(this.#problemLabel);
        content.append(new Gtk.Label({
            label: _('Press Esc to cancel or Backspace to disable the shortcut.'),
            wrap: true, justify: Gtk.Justification.CENTER, cssClasses: ['dimmed', 'caption'],
        }));
        this.#conflictButtons = this.#createConflictButtons();
        content.append(this.#conflictButtons);
        const toolbarView = new Adw.ToolbarView({content});
        toolbarView.add_top_bar(new Adw.HeaderBar());
        return toolbarView;
    }

    #createConflictButtons() {
        const buttons = new Gtk.Box({spacing: 12, halign: Gtk.Align.CENTER, homogeneous: true, visible: false});
        const cancelButton = new Gtk.Button({label: _('_Cancel'), useUnderline: true, cssClasses: ['pill']});
        cancelButton.connect('clicked', () => this.close());
        const replaceButton = new Gtk.Button({label: _('_Replace'), useUnderline: true, cssClasses: ['pill', 'suggested-action']});
        replaceButton.connect('clicked', () => this.#save(this.#pendingAccelerator));
        buttons.append(cancelButton);
        buttons.append(replaceButton);
        return buttons;
    }

    #listenForKeys() {
        const keys = new Gtk.EventControllerKey({propagationPhase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (controller, keyValue, _keyCode, state) => {
            const isAskingToReplace = this.#conflictButtons.visible;
            if (isAskingToReplace && (keyValue === Gdk.KEY_Return || keyValue === Gdk.KEY_space || keyValue === Gdk.KEY_Tab)) {
                return Gdk.EVENT_PROPAGATE;
            }
            this.#handleKey(keyValue, this.#modifiersOf(controller, keyValue, state));
            return Gdk.EVENT_STOP;
        });
        this.add_controller(keys);
    }

    // Shift is part of a symbol like "?", which already says it; it is only
    // kept for keys whose own name does not, such as letters.
    #modifiersOf(controller, keyValue, state) {
        const modifiers = state & Gtk.accelerator_get_default_mod_mask();
        const isShiftNamed = Gdk.keyval_to_lower(keyValue) !== keyValue;
        const consumed = controller.get_current_event()?.get_consumed_modifiers() ?? 0;
        return isShiftNamed ? modifiers : modifiers & ~consumed;
    }

    #handleKey(keyValue, modifiers) {
        if (isModifierKey(keyValue)) {
            return;
        }
        if (modifiers === 0 && keyValue === Gdk.KEY_Escape) {
            this.close();
        } else if (modifiers === 0 && keyValue === Gdk.KEY_BackSpace) {
            this.#shortcutSettings.set(this.#shortcut.actionName, []);
            this.close();
        } else if ((modifiers & commandModifiers) === 0 && isForTypingOrMoving(keyValue)) {
            this.#showProblem(_('Add Ctrl, Alt or Super to this key: on its own, it is needed for typing and moving around.'));
        } else {
            this.#choose(Gtk.accelerator_name(Gdk.keyval_to_lower(keyValue), modifiers));
        }
    }

    #choose(accelerator) {
        const other = this.#shortcutSettings.actionUsing(accelerator, this.#shortcut.actionName);
        if (other === null) {
            this.#save(accelerator);
            return;
        }
        this.#pendingAccelerator = accelerator;
        this.#shortcutLabel.accelerator = accelerator;
        this.#showProblem(_('This shortcut is already used for “%s”. Replacing it takes it away from there.').format(other.title));
        this.#conflictButtons.visible = true;
    }

    #save(accelerator) {
        this.#shortcutSettings.assign(this.#shortcut.actionName, accelerator);
        this.close();
    }

    #showProblem(message) {
        this.#problemLabel.label = message;
        this.#problemLabel.visible = true;
        this.#conflictButtons.visible = false;
    }
});

function isModifierKey(keyValue) {
    return [
        Gdk.KEY_Shift_L, Gdk.KEY_Shift_R, Gdk.KEY_Control_L, Gdk.KEY_Control_R, Gdk.KEY_Alt_L, Gdk.KEY_Alt_R,
        Gdk.KEY_Super_L, Gdk.KEY_Super_R, Gdk.KEY_Meta_L, Gdk.KEY_Meta_R, Gdk.KEY_ISO_Level3_Shift, Gdk.KEY_Caps_Lock,
    ].includes(keyValue);
}

function isForTypingOrMoving(keyValue) {
    const character = String.fromCodePoint(Gdk.keyval_to_unicode(keyValue));
    return navigationKeys.has(keyValue) || /[\p{L}\p{N}]/u.test(character);
}
