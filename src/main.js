import 'gi://Gdk?version=4.0';
import 'gi://Gtk?version=4.0';
import 'gi://Adw?version=1';
import Gio from 'gi://Gio';

import {Application} from './application.js';
import {engineExecutablePath} from './config.js';
import {Engine} from './engine.js';

/**
 * Starts JARE and blocks until the application quits.
 *
 * @param {string[]} commandLineArguments - the program name followed by its arguments
 * @returns {number} the process exit status
 */
export function main(commandLineArguments) {
    const engine = new Engine({commandLine: [engineExecutablePath]});
    const settings = new Gio.Settings({schemaId: pkg.name});
    const application = new Application({engine, settings});
    return application.run(commandLineArguments);
}
