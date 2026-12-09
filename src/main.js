import 'gi://Gdk?version=4.0';
import 'gi://Gtk?version=4.0';
import 'gi://Adw?version=1';
import Gio from 'gi://Gio';

import {AdjustmentValues} from './adjustment-values.js';
import {Application} from './application.js';
import {engineExecutablePath} from './config.js';
import {EditingSession} from './editing-session.js';
import {Engine} from './engine.js';
import {ImageGeometry} from './image-geometry.js';
import {PreviewFrames} from './preview-frames.js';

/**
 * Starts JARE and blocks until the application quits.
 *
 * @param {string[]} commandLineArguments - the program name followed by its arguments
 * @returns {number} the process exit status
 */
export function main(commandLineArguments) {
    const engine = new Engine({commandLine: [engineExecutablePath]});
    const settings = new Gio.Settings({schemaId: pkg.name});
    const adjustmentValues = new AdjustmentValues();
    const imageGeometry = new ImageGeometry({adjustmentValues});
    const editingSession = new EditingSession({engine, previewFrames: new PreviewFrames(), adjustmentValues, imageGeometry});
    const application = new Application({engine, settings, editingSession, adjustmentValues, imageGeometry});
    return application.run(commandLineArguments);
}
