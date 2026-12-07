import 'gi://Gdk?version=4.0';
import 'gi://Gtk?version=4.0';
import 'gi://Adw?version=1';

import {Application} from './application.js';

/**
 * Starts JARE and blocks until the application quits.
 *
 * @param {string[]} commandLineArguments - the program name followed by its arguments
 * @returns {number} the process exit status
 */
export function main(commandLineArguments) {
    const application = new Application();
    return application.run(commandLineArguments);
}
