import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {Window} from './window.js';

const developerName = 'igorfmoraes';
const websiteUrl = 'https://github.com/igorfmoraes/JARE';

export const Application = GObject.registerClass(
class Application extends Adw.Application {
    #engine;

    /**
     * @param {object} dependencies - the services the application runs on
     * @param {import('./engine.js').Engine} dependencies.engine - the image processing
     *   engine, started with the application and stopped when it quits
     */
    constructor({engine}) {
        super({
            applicationId: pkg.name,
            flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
            resourceBasePath: '/io/github/igorfmoraes/JARE',
        });
        this.#engine = engine;
    }

    vfunc_startup() {
        super.vfunc_startup();
        this.#addAction('quit', () => this.quit(), ['<Control>q']);
        this.#addAction('about', () => this.#presentAboutDialog());
        this.set_accels_for_action('window.close', ['<Control>w']);
        this.#startEngine();
    }

    vfunc_shutdown() {
        this.#engine.stop();
        super.vfunc_shutdown();
    }

    vfunc_activate() {
        const window = this.activeWindow ?? new Window({application: this});
        window.present();
    }

    async #startEngine() {
        this.#engine.start();
        try {
            const engineVersion = await this.#engine.ping();
            console.debug(`Engine ${engineVersion} is running`);
        } catch (pingError) {
            logError(pingError, 'The engine did not answer');
        }
    }

    /**
     * Registers an application-wide action, reachable as `app.<name>`.
     *
     * @param {string} name - the action name, without the `app.` prefix
     * @param {Function} onActivate - called every time the action is triggered
     * @param {string[]} [accelerators] - keyboard shortcuts in GTK accelerator syntax
     */
    #addAction(name, onActivate, accelerators = []) {
        const action = new Gio.SimpleAction({name});
        action.connect('activate', onActivate);
        this.add_action(action);
        this.set_accels_for_action(`app.${name}`, accelerators);
    }

    #presentAboutDialog() {
        const aboutDialog = new Adw.AboutDialog({
            applicationName: 'JARE',
            applicationIcon: pkg.name,
            developerName,
            developers: [developerName],
            version: pkg.version,
            website: websiteUrl,
            issueUrl: `${websiteUrl}/issues`,
            licenseType: Gtk.License.AGPL_3_0,
        });
        aboutDialog.present(this.activeWindow);
    }
});
