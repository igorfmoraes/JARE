/**
 * The keyboard shortcuts people can change in Preferences, grouped as the
 * Preferences and Keyboard Shortcuts dialogs show them. Each action may have
 * several default shortcuts, such as the keypad's plus beside the main one.
 *
 * @type {ReadonlyArray<{title: string, shortcuts: ReadonlyArray<{actionName: string, title: string, defaultAccelerators: string[]}>}>}
 */
export const shortcutSections = Object.freeze([
    {
        title: _('General'),
        shortcuts: [
            {actionName: 'win.open', title: _('Open Images'), defaultAccelerators: ['<Control>o']},
            {actionName: 'app.preferences', title: _('Preferences'), defaultAccelerators: ['<Control>comma']},
            {actionName: 'app.shortcuts', title: _('Keyboard Shortcuts'), defaultAccelerators: ['<Control>question']},
            {actionName: 'window.close', title: _('Close Window'), defaultAccelerators: ['<Control>w']},
            {actionName: 'app.quit', title: _('Quit'), defaultAccelerators: ['<Control>q']},
        ],
    },
    {
        title: _('Editing'),
        shortcuts: [
            {actionName: 'win.show-library', title: _('Back to Library'), defaultAccelerators: ['<Alt>Left']},
            {actionName: 'win.show-original', title: _('Show Original'), defaultAccelerators: ['backslash']},
            {actionName: 'win.export', title: _('Export'), defaultAccelerators: ['<Control>e']},
        ],
    },
    {
        title: _('Zoom'),
        shortcuts: [
            {actionName: 'win.zoom-in', title: _('Zoom In'), defaultAccelerators: ['<Control>plus', '<Control>equal', '<Control>KP_Add']},
            {actionName: 'win.zoom-out', title: _('Zoom Out'), defaultAccelerators: ['<Control>minus', '<Control>KP_Subtract']},
            {actionName: 'win.zoom-to-fit', title: _('Best Fit'), defaultAccelerators: ['<Control>0', '<Control>KP_0']},
            {actionName: 'win.zoom-to-original-size', title: _('Original Size'), defaultAccelerators: ['<Control>1', '<Control>KP_1']},
        ],
    },
].map(section => Object.freeze({...section, shortcuts: Object.freeze(section.shortcuts.map(Object.freeze))})));
