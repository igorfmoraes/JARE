import Adw from 'gi://Adw';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {shortcutSections} from './configurable-shortcuts.js';
import {ShortcutDialog} from './shortcut-dialog.js';

/**
 * The Shortcuts page of Preferences: every configurable shortcut, which opens
 * the Set Shortcut dialog when activated, with a button to bring back its
 * default once changed.
 */
export const ShortcutsPreferencesPage = GObject.registerClass({
    GTypeName: 'JareShortcutsPreferencesPage',
}, class ShortcutsPreferencesPage extends Adw.PreferencesPage {
    #shortcutSettings;
    #refreshers = [];
    #resetAllRow;

    /**
     * @param {object} dependencies - what the page shows and changes
     * @param {import('./shortcut-settings.js').ShortcutSettings} dependencies.shortcutSettings - the shortcuts in use
     */
    constructor({shortcutSettings}) {
        super({title: _('Shortcuts'), iconName: 'input-keyboard-symbolic', name: 'shortcuts'});
        this.#shortcutSettings = shortcutSettings;
        for (const section of shortcutSections) {
            this.add(this.#createGroup(section));
        }
        this.add(this.#createResetAllGroup());
        this.#refresh();
        const stopWatching = shortcutSettings.watch(() => this.#refresh());
        this.connect('unrealize', stopWatching);
    }

    #createGroup(section) {
        const group = new Adw.PreferencesGroup({title: section.title});
        for (const shortcut of section.shortcuts) {
            group.add(this.#createRow(shortcut));
        }
        return group;
    }

    #createRow(shortcut) {
        const row = new Adw.ActionRow({title: shortcut.title, activatable: true});
        const label = new Adw.ShortcutLabel({disabledText: _('Disabled'), valign: Gtk.Align.CENTER});
        const resetButton = new Gtk.Button({
            iconName: 'edit-undo-symbolic',
            tooltipText: _('Use the Default Shortcut'),
            valign: Gtk.Align.CENTER,
            cssClasses: ['flat'],
        });
        resetButton.connect('clicked', () => this.#shortcutSettings.reset(shortcut.actionName));
        row.add_suffix(label);
        row.add_suffix(resetButton);
        row.connect('activated', () => new ShortcutDialog({shortcutSettings: this.#shortcutSettings, shortcut}).present(this));
        this.#refreshers.push(() => {
            const accelerators = this.#shortcutSettings.acceleratorsFor(shortcut.actionName);
            label.accelerator = accelerators.join(' ');
            resetButton.visible = this.#shortcutSettings.isChanged(shortcut.actionName);
        });
        return row;
    }

    #createResetAllGroup() {
        const group = new Adw.PreferencesGroup();
        this.#resetAllRow = new Adw.ButtonRow({title: _('_Reset All Shortcuts'), useUnderline: true});
        this.#resetAllRow.connect('activated', () => this.#resetAll());
        group.add(this.#resetAllRow);
        return group;
    }

    #resetAll() {
        const previous = this.#shortcutSettings.changes;
        this.#shortcutSettings.resetAll();
        const toast = new Adw.Toast({title: _('Every shortcut is back to its default'), buttonLabel: _('_Undo'), useMarkup: false});
        toast.connect('button-clicked', () => this.#shortcutSettings.restoreChanges(previous));
        this.get_ancestor(Adw.PreferencesDialog.$gtype)?.add_toast(toast);
    }

    #refresh() {
        for (const refresh of this.#refreshers) {
            refresh();
        }
        this.#resetAllRow.sensitive = this.#shortcutSettings.hasChanges;
    }
});
