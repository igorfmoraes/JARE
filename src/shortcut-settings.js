import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {shortcutSections} from './configurable-shortcuts.js';

const settingsKey = 'shortcuts';
const shortcuts = shortcutSections.flatMap(section => section.shortcuts);

/**
 * The keyboard shortcuts in use: the defaults, except where the user changed
 * them in Preferences. Only the changes are saved, so a later version can
 * change a default the user never touched.
 */
export class ShortcutSettings {
    #settings;
    #application = null;
    #isSuspended = false;

    /**
     * @param {object} dependencies - where the changes are kept
     * @param {Gio.Settings} dependencies.settings - the user's preferences, with a
     *   `shortcuts` key holding the changed shortcuts of each action
     */
    constructor({settings}) {
        this.#settings = settings;
    }

    /**
     * Gives `application` the shortcuts in use, now and whenever they change.
     *
     * @param {Gtk.Application} application - the application to set the shortcuts of
     */
    follow(application) {
        this.#application = application;
        this.#settings.connect(`changed::${settingsKey}`, () => this.#apply());
        this.#apply();
    }

    /**
     * Calls `onChange` whenever any shortcut changes.
     *
     * @param {Function} onChange - called with no arguments
     * @returns {Function} stops calling it
     */
    watch(onChange) {
        const handlerId = this.#settings.connect(`changed::${settingsKey}`, () => onChange());
        return () => this.#settings.disconnect(handlerId);
    }

    /**
     * Turns every shortcut off until {@link ShortcutSettings#resume}, so keys
     * pressed to choose a new shortcut do not also trigger the old one.
     */
    suspend() {
        this.#isSuspended = true;
        this.#apply();
    }

    /** Turns the shortcuts back on after {@link ShortcutSettings#suspend}. */
    resume() {
        this.#isSuspended = false;
        this.#apply();
    }

    /**
     * @param {string} actionName - a configurable action, such as `win.export`
     * @returns {string[]} its shortcuts, in GTK accelerator syntax; none when disabled
     */
    acceleratorsFor(actionName) {
        return this.#changes()[actionName] ?? defaultsOf(actionName);
    }

    /**
     * @param {string} actionName - a configurable action
     * @returns {boolean} whether the user changed its shortcuts
     */
    isChanged(actionName) {
        return actionName in this.#changes();
    }

    /** @returns {boolean} whether the user changed any shortcut */
    get hasChanges() {
        return Object.keys(this.#changes()).length > 0;
    }

    /**
     * Gives an action new shortcuts, or none to disable it.
     *
     * @param {string} actionName - a configurable action
     * @param {string[]} accelerators - its new shortcuts, in GTK accelerator syntax
     */
    set(actionName, accelerators) {
        this.#saveChanges({...this.#changes(), [actionName]: accelerators});
    }

    /**
     * Gives `accelerator` to `actionName`, taking it away from any other action.
     *
     * @param {string} actionName - a configurable action
     * @param {string} accelerator - its new shortcut
     */
    assign(actionName, accelerator) {
        const changes = {...this.#changes(), [actionName]: [accelerator]};
        const other = this.actionUsing(accelerator, actionName);
        if (other !== null) {
            changes[other.actionName] = this.acceleratorsFor(other.actionName)
                .filter(otherAccelerator => !isSameAccelerator(otherAccelerator, accelerator));
        }
        this.#saveChanges(changes);
    }

    /**
     * Brings back an action's default shortcuts.
     *
     * @param {string} actionName - a configurable action
     */
    reset(actionName) {
        const {[actionName]: _forgotten, ...changes} = this.#changes();
        this.#saveChanges(changes);
    }

    /** Brings back every default shortcut. */
    resetAll() {
        this.#saveChanges({});
    }

    /** @returns {object} every change, to give to {@link ShortcutSettings#restoreChanges} to undo a reset */
    get changes() {
        return this.#changes();
    }

    /**
     * Makes `changes` the changed shortcuts again, undoing a reset.
     *
     * @param {object} changes - what {@link ShortcutSettings#changes} returned
     */
    restoreChanges(changes) {
        this.#saveChanges(changes);
    }

    /**
     * @param {string} accelerator - a shortcut, in GTK accelerator syntax
     * @param {string} exceptActionName - an action to leave out, usually the one being changed
     * @returns {{actionName: string, title: string}|null} the other action the shortcut
     *   already belongs to, or null when it is free
     */
    actionUsing(accelerator, exceptActionName) {
        return shortcuts.find(shortcut => shortcut.actionName !== exceptActionName &&
            this.acceleratorsFor(shortcut.actionName).some(used => isSameAccelerator(used, accelerator))) ?? null;
    }

    #apply() {
        for (const {actionName} of shortcuts) {
            const accelerators = this.#isSuspended ? [] : this.acceleratorsFor(actionName);
            this.#application?.set_accels_for_action(actionName, accelerators);
        }
    }

    #changes() {
        return this.#settings.get_value(settingsKey).deepUnpack();
    }

    #saveChanges(changes) {
        this.#settings.set_value(settingsKey, new GLib.Variant('a{sas}', changes));
    }
}

function defaultsOf(actionName) {
    return shortcuts.find(shortcut => shortcut.actionName === actionName)?.defaultAccelerators ?? [];
}

/**
 * Whether two accelerators are the same keys, however they are spelled:
 * `<Ctrl>E` and `<Control>e` are.
 *
 * @param {string} first - an accelerator
 * @param {string} second - another accelerator
 * @returns {boolean} whether they mean the same keys
 */
export function isSameAccelerator(first, second) {
    const [, firstKey, firstModifiers] = Gtk.accelerator_parse(first);
    const [, secondKey, secondModifiers] = Gtk.accelerator_parse(second);
    return Gdk.keyval_to_lower(firstKey) === Gdk.keyval_to_lower(secondKey) && firstModifiers === secondModifiers;
}
