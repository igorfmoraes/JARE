import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import './untranslated.js';
import {AdjustmentValues} from '../src/adjustment-values.js';
import {EditAutosaver} from '../src/edit-autosaver.js';
import {EditStore} from '../src/edit-store.js';
import {ImageGeometry} from '../src/image-geometry.js';
import {isSupportedImage} from '../src/image-file-types.js';
import {exportFileName, exportFormats} from '../src/export-formats.js';
import {Library} from '../src/library.js';
import {describeEdits, engineEdits, parseSavedEdits} from '../src/saved-edits.js';
import {assert, runTestsAndExit, test} from './harness.js';

const scratchDirectoryPath = GLib.Dir.make_tmp('jare-library-test-XXXXXX');
let nextScratchNumber = 1;

function scratchPath(name) {
    return GLib.build_filenamev([scratchDirectoryPath, `${nextScratchNumber++}-${name}`]);
}

function photo(name) {
    return Gio.File.new_for_path(`/photos/${name}`);
}

function names(library) {
    return [...library.photos].map(libraryPhoto => libraryPhoto.file.get_basename()).join();
}

function editedPhoto() {
    const adjustmentValues = new AdjustmentValues();
    const imageGeometry = new ImageGeometry({adjustmentValues});
    imageGeometry.reset({widthPixels: 400, heightPixels: 200});
    adjustmentValues.set('exposure', 0.5);
    adjustmentValues.set('straighten', 2);
    imageGeometry.rotateClockwise();
    imageGeometry.setAspectRatio('1:1');
    return {adjustmentValues, imageGeometry};
}

function wait(milliseconds) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

function removeDirectory(path) {
    const directory = Gio.File.new_for_path(path);
    const children = directory.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
    for (const information of children) {
        const childPath = GLib.build_filenamev([path, information.get_name()]);
        if (information.get_file_type() === Gio.FileType.DIRECTORY) {
            removeDirectory(childPath);
        } else {
            GLib.unlink(childPath);
        }
    }
    directory.delete(null);
}

test('saved edits keep only changed adjustments, and come back the same', () => {
    const {adjustmentValues, imageGeometry} = editedPhoto();
    const saved = parseSavedEdits(JSON.stringify(describeEdits({adjustmentValues, imageGeometry})));
    const savedNames = Object.keys(saved.adjustments).sort().join();
    assert(savedNames === 'exposure,straighten' && saved.adjustments.exposure === 0.5, `saved ${JSON.stringify(saved.adjustments)}`);
    const restoredValues = new AdjustmentValues();
    const restoredGeometry = new ImageGeometry({adjustmentValues: restoredValues});
    restoredGeometry.reset({widthPixels: 400, heightPixels: 200});
    restoredValues.restore(saved.adjustments);
    restoredGeometry.restore(saved.geometry);
    const before = JSON.stringify(imageGeometry.toEngine({includeCrop: true}));
    const after = JSON.stringify(restoredGeometry.toEngine({includeCrop: true}));
    assert(after === before, `restored ${after}, saved ${before}`);
    assert(restoredGeometry.aspectRatioName === '1:1' && restoredValues.get('exposure') === 0.5, 'the crop shape or exposure was lost');
});

test('restoring adjustments puts the missing ones back to their default', () => {
    const adjustmentValues = new AdjustmentValues();
    adjustmentValues.set('contrast', 40);
    adjustmentValues.restore({exposure: 1, retired_slider: 3});
    assert(adjustmentValues.get('contrast') === 0 && adjustmentValues.get('exposure') === 1, 'the values were not replaced');
});

test('damaged saved edits are refused, and odd fields are dropped', () => {
    assert(parseSavedEdits('{not json') === null, 'broken JSON was accepted');
    assert(parseSavedEdits('{"format": 99}') === null, 'an unknown format was accepted');
    const saved = parseSavedEdits('{"format": 1, "adjustments": {"exposure": "lots", "contrast": 10}, "geometry": {"quarter_turns": 7, "crop": {"left": -1}}}');
    assert(JSON.stringify(saved.adjustments) === '{"contrast":10}', `kept ${JSON.stringify(saved.adjustments)}`);
    assert(saved.geometry.quarter_turns === 3 && saved.geometry.crop === null, `geometry ${JSON.stringify(saved.geometry)}`);
});

test('thumbnails are rendered with the straightening and the crop', () => {
    const {adjustmentValues, imageGeometry} = editedPhoto();
    const {geometry} = engineEdits(parseSavedEdits(JSON.stringify(describeEdits({adjustmentValues, imageGeometry}))));
    assert(geometry.straighten_degrees === 2 && geometry.quarter_turns === 1 && geometry.crop !== null, `got ${JSON.stringify(geometry)}`);
    assert(engineEdits(null).geometry.crop === null, 'a photo without edits is cropped');
});

test('the edit store gives back what it saved, and nothing for other photos', () => {
    const editStore = new EditStore({directoryPath: scratchPath('edits')});
    const edits = {format: 1, adjustments: {exposure: 1}, geometry: describeEdits(editedPhoto()).geometry};
    editStore.save(photo('a.jpg'), edits);
    assert(editStore.load(photo('a.jpg')).adjustments.exposure === 1, 'the edits were not read back');
    assert(editStore.load(photo('b.jpg')) === null, 'another photo has edits');
});

test('the library puts new and edited photos first, and remembers them', () => {
    const indexPath = scratchPath('library.json');
    const library = new Library({indexPath});
    library.add([photo('a.jpg'), photo('b.jpg')]);
    library.add([photo('c.jpg'), photo('a.jpg')]);
    assert(names(library) === 'c.jpg,a.jpg,b.jpg', `order ${names(library)}`);
    library.markEdited(photo('b.jpg'));
    assert(names(library) === 'b.jpg,c.jpg,a.jpg', `after editing ${names(library)}`);
    const reloaded = new Library({indexPath});
    reloaded.load();
    assert(names(reloaded) === 'b.jpg,c.jpg,a.jpg', `after reloading ${names(reloaded)}`);
});

test('a removed photo can be put back where it was', () => {
    const library = new Library({indexPath: scratchPath('library.json')});
    library.add([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    const removed = library.remove(photo('b.jpg'));
    assert(names(library) === 'a.jpg,c.jpg', `after removing ${names(library)}`);
    library.putBack(removed);
    assert(names(library) === 'a.jpg,b.jpg,c.jpg', `after putting back ${names(library)}`);
});

test('an unreadable library index starts an empty library', () => {
    const indexPath = scratchPath('library.json');
    GLib.file_set_contents(indexPath, 'garbage');
    const library = new Library({indexPath});
    library.load();
    assert(library.photos.get_n_items() === 0, 'photos came from nowhere');
});

test('the autosaver saves once changes pause, and only for the photo it follows', async () => {
    const adjustmentValues = new AdjustmentValues();
    const imageGeometry = new ImageGeometry({adjustmentValues});
    const editStore = new EditStore({directoryPath: scratchPath('edits')});
    const library = new Library({indexPath: scratchPath('library.json')});
    const autosaver = new EditAutosaver({adjustmentValues, imageGeometry, editStore, library, delayMilliseconds: 30});
    adjustmentValues.set('exposure', 1);
    await wait(60);
    assert(editStore.load(photo('a.jpg')) === null && library.photos.get_n_items() === 0, 'a change was saved before following');
    autosaver.follow(photo('a.jpg'));
    adjustmentValues.set('contrast', 10);
    adjustmentValues.set('contrast', 20);
    assert(editStore.load(photo('a.jpg')) === null, 'saved before the pause');
    await wait(60);
    assert(editStore.load(photo('a.jpg'))?.adjustments.contrast === 20, 'not saved after the pause');
    assert(library.find(photo('a.jpg'))?.photo.revision === 1, 'saved more than once, or the library was not told');
});

test('leaving a photo saves its waiting changes straight away', () => {
    const adjustmentValues = new AdjustmentValues();
    const imageGeometry = new ImageGeometry({adjustmentValues});
    const editStore = new EditStore({directoryPath: scratchPath('edits')});
    const library = new Library({indexPath: scratchPath('library.json')});
    const autosaver = new EditAutosaver({adjustmentValues, imageGeometry, editStore, library, delayMilliseconds: 10000});
    autosaver.follow(photo('a.jpg'));
    adjustmentValues.set('vibrance', 30);
    autosaver.stopFollowing();
    assert(editStore.load(photo('a.jpg'))?.adjustments.vibrance === 30, 'the waiting change was lost');
});

test('an export is offered a name of its own, never the original', () => {
    const [jpeg, png] = exportFormats;
    assert(exportFileName(photo('beach.JPG'), jpeg) === 'beach-edited.jpg', exportFileName(photo('beach.JPG'), jpeg));
    assert(exportFileName(photo('notes.v2.png'), png) === 'notes.v2-edited.png', exportFileName(photo('notes.v2.png'), png));
    assert(exportFileName(photo('.hidden'), png) === '.hidden-edited.png', exportFileName(photo('.hidden'), png));
});

test('camera RAW files are added to the library along with ordinary images', () => {
    const accepted = ['beach.jpg', 'shot.CR2', 'shot.NEF', 'shot.ARW', 'shot.RAF', 'shot.dng', 'scan.tif'];
    for (const name of accepted) {
        assert(isSupportedImage(photo(name)), `${name} was turned away`);
    }
    for (const name of ['notes.txt', 'clip.mp4']) {
        assert(!isSupportedImage(photo(name)), `${name} was taken for an image`);
    }
});

runTestsAndExit({afterAll: () => removeDirectory(scratchDirectoryPath)});
