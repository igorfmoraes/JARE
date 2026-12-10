import 'gi://Gdk?version=4.0';
import 'gi://Gtk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import './untranslated.js';
import {isSameAccelerator, ShortcutSettings} from '../src/shortcut-settings.js';
import {ThumbnailCache} from '../src/thumbnail-cache.js';
import {assert, runTestsAndExit, test} from './harness.js';

const scratchDirectoryPath = GLib.Dir.make_tmp('jare-preferences-test-XXXXXX');
let nextScratchNumber = 1;

/** Stands in for Gio.Settings, holding only the `shortcuts` key. */
class FakeSettings {
    #value = new GLib.Variant('a{sas}', {});
    #handlers = new Map();
    #nextHandlerId = 1;

    get_value() {
        return this.#value;
    }

    set_value(_key, value) {
        this.#value = value;
        for (const handler of this.#handlers.values()) {
            handler();
        }
    }

    connect(_signal, handler) {
        this.#handlers.set(this.#nextHandlerId, handler);
        return this.#nextHandlerId++;
    }

    disconnect(handlerId) {
        this.#handlers.delete(handlerId);
    }
}

/** Stands in for Gtk.Application, remembering the shortcuts it was given. */
class FakeApplication {
    accelerators = new Map();

    set_accels_for_action(actionName, accelerators) {
        this.accelerators.set(actionName, accelerators);
    }
}

function photo(name) {
    return Gio.File.new_for_path(`/photos/${name}`);
}

function cacheWith(photos) {
    const cache = new ThumbnailCache({directoryPath: GLib.build_filenamev([scratchDirectoryPath, `${nextScratchNumber++}`])});
    for (const kept of photos) {
        GLib.file_set_contents(cache.pathToWrite(kept, 'fingerprint'), 'a thumbnail');
    }
    return cache;
}

test('the application gets the default shortcuts until one is changed', () => {
    const application = new FakeApplication();
    const shortcutSettings = new ShortcutSettings({settings: new FakeSettings()});
    shortcutSettings.follow(application);
    assert(application.accelerators.get('win.export').join() === '<Control>e', 'Export does not start with Ctrl+E');
    shortcutSettings.set('win.export', ['<Control><Shift>s']);
    assert(application.accelerators.get('win.export').join() === '<Control><Shift>s', 'the change was not applied');
    assert(shortcutSettings.isChanged('win.export') && !shortcutSettings.isChanged('win.open'), 'the wrong shortcut is marked changed');
    shortcutSettings.reset('win.export');
    assert(application.accelerators.get('win.export').join() === '<Control>e', 'the default did not come back');
    assert(!shortcutSettings.hasChanges, 'a reset shortcut still counts as changed');
});

test('taking a shortcut another action uses takes it away from there', () => {
    const shortcutSettings = new ShortcutSettings({settings: new FakeSettings()});
    assert(shortcutSettings.actionUsing('<Ctrl>O', 'win.export')?.actionName === 'win.open', 'Ctrl+O is not found on Open Images');
    shortcutSettings.assign('win.export', '<Control>o');
    assert(shortcutSettings.acceleratorsFor('win.export').join() === '<Control>o', 'Export did not get Ctrl+O');
    assert(shortcutSettings.acceleratorsFor('win.open').length === 0, 'Open Images kept Ctrl+O');
    shortcutSettings.assign('win.zoom-in', '<Control>KP_Add');
    assert(shortcutSettings.acceleratorsFor('win.zoom-in').join() === '<Control>KP_Add', 'Zoom In did not get only the new shortcut');
    assert(shortcutSettings.actionUsing('<Control>KP_Add', 'win.zoom-in') === null, 'the shortcut belongs to two actions');
});

test('suspended shortcuts are off until resumed, and reset all can be undone', () => {
    const application = new FakeApplication();
    const shortcutSettings = new ShortcutSettings({settings: new FakeSettings()});
    shortcutSettings.follow(application);
    shortcutSettings.suspend();
    assert([...application.accelerators.values()].every(accelerators => accelerators.length === 0), 'a shortcut stayed on');
    shortcutSettings.set('app.quit', []);
    shortcutSettings.resume();
    assert(application.accelerators.get('app.quit').length === 0 && application.accelerators.get('win.open').length === 1, 'resuming did not apply the shortcuts');
    const changes = shortcutSettings.changes;
    shortcutSettings.resetAll();
    assert(application.accelerators.get('app.quit').join() === '<Control>q', 'reset all did not bring back Quit');
    shortcutSettings.restoreChanges(changes);
    assert(application.accelerators.get('app.quit').length === 0, 'undoing the reset did not disable Quit again');
});

test('accelerators are compared by their keys, not their spelling', () => {
    assert(isSameAccelerator('<Ctrl>E', '<Control>e'), 'Ctrl+E is spelled two ways');
    assert(!isSameAccelerator('<Control>e', '<Control><Shift>e'), 'Shift was ignored');
});

test('watching shortcuts stops when asked', () => {
    const shortcutSettings = new ShortcutSettings({settings: new FakeSettings()});
    let changeCount = 0;
    const stopWatching = shortcutSettings.watch(() => changeCount++);
    shortcutSettings.set('win.export', []);
    stopWatching();
    shortcutSettings.reset('win.export');
    assert(changeCount === 1, `${changeCount} changes were seen`);
});

test('unused thumbnails are those of photos no longer in the library', () => {
    const cache = cacheWith([photo('kept.jpg'), photo('removed.jpg')]);
    const usage = cache.usage([photo('kept.jpg')]);
    assert(usage.totalBytes === 2 * 'a thumbnail'.length && usage.unusedBytes === 'a thumbnail'.length, `usage is ${JSON.stringify(usage)}`);
    cache.removeUnused([photo('kept.jpg')]);
    const after = cache.usage([photo('kept.jpg')]);
    assert(after.totalBytes === 'a thumbnail'.length && after.unusedBytes === 0, `after removing, usage is ${JSON.stringify(after)}`);
});

test('clearing removes every thumbnail, and an empty or missing cache takes no space', () => {
    const cache = cacheWith([photo('first.jpg'), photo('second.jpg')]);
    cache.clear();
    assert(cache.usage([]).totalBytes === 0, 'thumbnails were left');
    const missing = new ThumbnailCache({directoryPath: GLib.build_filenamev([scratchDirectoryPath, 'never-made'])});
    assert(missing.usage([]).totalBytes === 0, 'a missing cache takes space');
    missing.clear();
});

runTestsAndExit({afterAll: () => GLib.spawn_command_line_sync(`rm -rf ${GLib.shell_quote(scratchDirectoryPath)}`)});
