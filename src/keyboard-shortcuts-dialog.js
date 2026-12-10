import Adw from 'gi://Adw';

import {shortcutSections} from './configurable-shortcuts.js';

/**
 * The Keyboard Shortcuts dialog of the main menu, showing the shortcuts in
 * use, changed ones included. Disabled shortcuts are left out.
 *
 * @param {import('./shortcut-settings.js').ShortcutSettings} shortcutSettings - the shortcuts in use
 * @returns {Adw.ShortcutsDialog} the dialog, ready to present
 */
export function createKeyboardShortcutsDialog(shortcutSettings) {
    const dialog = new Adw.ShortcutsDialog();
    for (const section of shortcutSections) {
        const dialogSection = new Adw.ShortcutsSection({title: section.title});
        for (const shortcut of section.shortcuts) {
            const accelerators = shortcutSettings.acceleratorsFor(shortcut.actionName);
            if (accelerators.length > 0) {
                dialogSection.add(new Adw.ShortcutsItem({title: shortcut.title, accelerator: accelerators.join(' ')}));
            }
        }
        dialog.add(dialogSection);
    }
    return dialog;
}
