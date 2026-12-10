import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {programArgs} from 'system';

import './untranslated.js';
import {AdjustmentValues} from '../src/adjustment-values.js';
import {EditingSession} from '../src/editing-session.js';
import {Engine} from '../src/engine.js';
import {EngineError} from '../src/engine-errors.js';
import {ImageGeometry} from '../src/image-geometry.js';
import {PreviewFrames} from '../src/preview-frames.js';
import {OriginalFileError, PhotoExporter} from '../src/photo-exporter.js';
import {LibraryPhoto} from '../src/library.js';
import {parseSavedEdits} from '../src/saved-edits.js';
import {ThumbnailCache} from '../src/thumbnail-cache.js';
import {ThumbnailRenderer} from '../src/thumbnail-renderer.js';
import {assert, expectRejection, runTestsAndExit, test, waitForSignal} from './harness.js';

const [engineExecutablePath] = programArgs;
const imageDirectoryPath = GLib.Dir.make_tmp('jare-test-images-XXXXXX');
const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const grey = [100, 100, 100, 255];

function createImage(name, widthPixels, heightPixels, color) {
    const pixels = new Uint8Array(widthPixels * heightPixels * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) {
        pixels.set(color, offset);
    }
    const texture = Gdk.MemoryTexture.new(
        widthPixels, heightPixels, Gdk.MemoryFormat.R8G8B8A8, new GLib.Bytes(pixels), widthPixels * 4);
    const path = GLib.build_filenamev([imageDirectoryPath, name]);
    texture.save_to_png(path);
    return Gio.File.new_for_path(path);
}

function removeImageDirectory(directory = Gio.File.new_for_path(imageDirectoryPath)) {
    const children = directory.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
    for (const information of children) {
        const child = directory.get_child(information.get_name());
        if (information.get_file_type() === Gio.FileType.DIRECTORY) {
            removeImageDirectory(child);
        } else {
            child.delete(null);
        }
    }
    directory.delete(null);
}

function firstPixel(texture) {
    const downloader = Gdk.TextureDownloader.new(texture);
    downloader.set_format(Gdk.MemoryFormat.R8G8B8A8);
    const [pixels] = downloader.download_bytes();
    return [...pixels.toArray().slice(0, 4)];
}

function samePixel(actual, expected) {
    return actual.every((channel, index) => Math.abs(channel - expected[index]) <= 1);
}

function directoryIsEmpty(path) {
    const children = Gio.File.new_for_path(path).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    return children.next_file(null) === null;
}

function wait(milliseconds) {
    return new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

async function withSession(body) {
    const engine = new Engine({commandLine: [engineExecutablePath]});
    const previewFrames = new PreviewFrames();
    const adjustmentValues = new AdjustmentValues();
    const imageGeometry = new ImageGeometry({adjustmentValues});
    const session = new EditingSession({engine, previewFrames, adjustmentValues, imageGeometry});
    engine.start();
    try {
        await body({engine, previewFrames, session, adjustmentValues, imageGeometry});
    } finally {
        engine.stop();
        session.close();
    }
}

test('opening an image shows a preview scaled to fit the bounds', () => withSession(async ({session}) => {
    const image = createImage('red-8x6.png', 8, 6, red);
    const previewChanged = waitForSignal(session, 'preview-changed');
    const wasShown = await session.open(image, {widthPixels: 4, heightPixels: 4});
    const [preview] = await previewChanged;
    assert(wasShown, 'the preview was not shown');
    assert(preview.get_width() === 4 && preview.get_height() === 3,
        `the preview is ${preview.get_width()}×${preview.get_height()}`);
    assert(samePixel(firstPixel(preview), red), `the first pixel is ${firstPixel(preview)}`);
}));

test('opening an image announces its full size first', () => withSession(async ({session}) => {
    const imageOpened = waitForSignal(session, 'image-opened');
    await session.open(createImage('red-40x30.png', 40, 30, red), {widthPixels: 4, heightPixels: 4});
    const [widthPixels, heightPixels] = await imageOpened;
    assert(widthPixels === 40 && heightPixels === 30, `announced ${widthPixels}×${heightPixels}`);
}));

test('a region is rendered with the image\'s own pixels', () => withSession(async ({session}) => {
    await session.open(createImage('blue-40x30.png', 40, 30, blue), {widthPixels: 4, heightPixels: 4});
    const region = {leftPixels: 10, topPixels: 5, widthPixels: 8, heightPixels: 6};
    const detail = await session.renderRegion(region, {widthPixels: 100, heightPixels: 100});
    assert(detail.get_width() === 8 && detail.get_height() === 6, `the region is ${detail.get_width()}×${detail.get_height()}`);
    assert(samePixel(firstPixel(detail), blue), `the first pixel is ${firstPixel(detail)}`);
}));

test('frame files are deleted as soon as they are shown', () => withSession(async ({previewFrames, session}) => {
    const framesDirectoryPath = GLib.path_get_dirname(previewFrames.nextFramePath());
    await session.open(createImage('blue-2x2.png', 2, 2, blue), {widthPixels: 10, heightPixels: 10});
    assert(directoryIsEmpty(framesDirectoryPath), 'a frame file was left behind');
}));

test('opening a file that is not an image fails', () => withSession(async ({session}) => {
    const notAnImagePath = GLib.build_filenamev([imageDirectoryPath, 'not-an-image.png']);
    GLib.file_set_contents(notAnImagePath, 'just text');
    const notAnImage = Gio.File.new_for_path(notAnImagePath);
    await expectRejection(session.open(notAnImage, {widthPixels: 10, heightPixels: 10}), EngineError);
}));

test('a newer image abandons the one still loading', () => withSession(async ({session}) => {
    const shownSizes = [];
    session.connect('preview-changed', (_session, preview) => shownSizes.push(preview.get_width()));
    const older = session.open(createImage('red-6x6.png', 6, 6, red), {widthPixels: 10, heightPixels: 10});
    const newer = session.open(createImage('blue-3x3.png', 3, 3, blue), {widthPixels: 10, heightPixels: 10});
    const [olderWasShown, newerWasShown] = await Promise.all([older, newer]);
    assert(!olderWasShown && newerWasShown, `shown: older ${olderWasShown}, newer ${newerWasShown}`);
    assert(shownSizes.join() === '3', `previews shown: ${shownSizes}`);
}));

test('a ping is answered while a large image is still loading', () => withSession(async ({engine}) => {
    const largeImage = createImage('large.png', 6000, 4000, blue);
    const settledOrder = [];
    const opening = engine.request({command: 'open_image', path: largeImage.get_path()})
        .then(() => settledOrder.push('open_image'));
    const pinging = engine.ping().then(() => settledOrder.push('ping'));
    await Promise.all([opening, pinging]);
    assert(settledOrder.join() === 'ping,open_image', `settled in order ${settledOrder}`);
}));

test('the preview comes back after the engine restarts', () => withSession(async ({engine, session}) => {
    await session.open(createImage('red-5x5.png', 5, 5, red), {widthPixels: 10, heightPixels: 10});
    const previewChanged = waitForSignal(session, 'preview-changed');
    engine.stop();
    engine.start();
    engine.emit('restarted');
    const [preview] = await previewChanged;
    assert(preview.get_width() === 5, `the preview is ${preview.get_width()} wide`);
}));

test('changing an adjustment renders a new preview with it applied', () => withSession(async ({session, adjustmentValues}) => {
    await session.open(createImage('grey-4x4.png', 4, 4, grey), {widthPixels: 10, heightPixels: 10});
    const previewChanged = waitForSignal(session, 'preview-changed');
    adjustmentValues.set('exposure', 1);
    const [preview] = await previewChanged;
    const [redLevel] = firstPixel(preview);
    assert(redLevel > 130, `one stop brighter gave a level of ${redLevel}`);
}));

test('the Color sliders reach the engine', () => withSession(async ({session, adjustmentValues}) => {
    await session.open(createImage('red-4x4.png', 4, 4, red), {widthPixels: 10, heightPixels: 10});
    const previewChanged = waitForSignal(session, 'preview-changed');
    adjustmentValues.set('saturation', -100);
    const [preview] = await previewChanged;
    const [redLevel, greenLevel, blueLevel] = firstPixel(preview);
    assert(redLevel === greenLevel && greenLevel === blueLevel, `no saturation gave ${redLevel}, ${greenLevel}, ${blueLevel}`);
}));

test('quick changes are rendered once, with the latest values', () => withSession(async ({session, adjustmentValues}) => {
    await session.open(createImage('grey-6x6.png', 6, 6, grey), {widthPixels: 10, heightPixels: 10});
    const levels = [];
    session.connect('preview-changed', (_session, preview) => levels.push(firstPixel(preview)[0]));
    for (let exposure = 0.1; exposure <= 2; exposure += 0.1) {
        adjustmentValues.set('exposure', exposure);
    }
    adjustmentValues.set('exposure', -2);
    while (levels.length < 2) {
        await waitForSignal(session, 'preview-changed');
    }
    assert(levels.length === 2, `rendered ${levels.length} previews for 21 changes`);
    assert(levels[1] < grey[0], `the last preview has a level of ${levels[1]}, not darker than ${grey[0]}`);
}));

test('opening an image resets the adjustments', () => withSession(async ({session, adjustmentValues}) => {
    await session.open(createImage('grey-3x3.png', 3, 3, grey), {widthPixels: 10, heightPixels: 10});
    adjustmentValues.set('contrast', 40);
    const previewChanged = waitForSignal(session, 'preview-changed');
    await session.open(createImage('grey-2x2.png', 2, 2, grey), {widthPixels: 10, heightPixels: 10});
    const [preview] = await previewChanged;
    assert(adjustmentValues.get('contrast') === 0, `contrast is ${adjustmentValues.get('contrast')}`);
    assert(samePixel(firstPixel(preview), grey), `the new image shows ${firstPixel(preview)}`);
}));

test('turning the image announces its new size before the turned preview', () => withSession(async ({session, imageGeometry}) => {
    await session.open(createImage('red-8x4.png', 8, 4, red), {widthPixels: 100, heightPixels: 100});
    const events = [];
    session.connect('image-size-changed', (_session, widthPixels, heightPixels) => events.push(`size ${widthPixels}×${heightPixels}`));
    const previewChanged = waitForSignal(session, 'preview-changed');
    imageGeometry.rotateClockwise();
    const [preview] = await previewChanged;
    events.push(`preview ${preview.get_width()}×${preview.get_height()}`);
    assert(events.join(', ') === 'size 4×8, preview 4×8', `got ${events.join(', ')}`);
}));

test('the crop is applied, except while it is being edited', () => withSession(async ({session, imageGeometry}) => {
    await session.open(createImage('blue-10x10.png', 10, 10, blue), {widthPixels: 100, heightPixels: 100});
    session.setCropEditing(true);
    const cropEdited = [];
    session.connect('preview-changed', () => cropEdited.push('preview'));
    imageGeometry.cropPixels = {left: 2, top: 2, width: 6, height: 4};
    await wait(300);
    assert(cropEdited.length === 0, 'the preview was rendered again while the crop was edited');
    const resized = waitForSignal(session, 'image-size-changed');
    session.setCropEditing(false);
    const [widthPixels, heightPixels] = await resized;
    assert(widthPixels === 6 && heightPixels === 4, `the cropped image is ${widthPixels}×${heightPixels}`);
}));

test('opening an image forgets the previous geometry', () => withSession(async ({session, imageGeometry}) => {
    await session.open(createImage('red-6x3.png', 6, 3, red), {widthPixels: 100, heightPixels: 100});
    imageGeometry.rotateClockwise();
    const resized = waitForSignal(session, 'image-size-changed');
    await session.open(createImage('blue-6x2.png', 6, 2, blue), {widthPixels: 100, heightPixels: 100});
    const [widthPixels, heightPixels] = await resized;
    assert(widthPixels === 6 && heightPixels === 2, `the new image is shown ${widthPixels}×${heightPixels}`);
}));

test('saved edits are shown from the first preview on', () => withSession(async ({session, imageGeometry}) => {
    const savedEdits = parseSavedEdits(JSON.stringify({
        format: 1,
        adjustments: {exposure: 2},
        geometry: {quarter_turns: 1, aspect_ratio: 'free'},
    }));
    const resized = waitForSignal(session, 'image-size-changed');
    const previewChanged = waitForSignal(session, 'preview-changed');
    await session.open(createImage('grey-6x2.png', 6, 2, grey), {widthPixels: 100, heightPixels: 100}, savedEdits);
    const [widthPixels, heightPixels] = await resized;
    const [preview] = await previewChanged;
    assert(widthPixels === 2 && heightPixels === 6, `the first preview is ${widthPixels}×${heightPixels}, not turned`);
    assert(firstPixel(preview)[0] > grey[0] + 20, `the exposure was not applied: ${firstPixel(preview)}`);
    assert(imageGeometry.toSaved().quarter_turns === 1, 'the geometry was not restored');
}));

test('the original leaves out the adjustments until one is changed', () => withSession(async ({session, adjustmentValues}) => {
    await session.open(createImage('grey-4x4.png', 4, 4, grey), {widthPixels: 4, heightPixels: 4});
    let edited = waitForSignal(session, 'preview-changed');
    adjustmentValues.set('exposure', 2);
    const [brightened] = await edited;
    const original = waitForSignal(session, 'preview-changed');
    session.showsOriginal = true;
    const [unadjusted] = await original;
    assert(samePixel(firstPixel(unadjusted), grey), `the original is ${firstPixel(unadjusted)}`);
    assert(firstPixel(brightened)[0] > grey[0] + 20, `the edit was not shown: ${firstPixel(brightened)}`);
    edited = waitForSignal(session, 'preview-changed');
    adjustmentValues.set('exposure', 1);
    const [adjustedAgain] = await edited;
    assert(!session.showsOriginal && firstPixel(adjustedAgain)[0] > grey[0] + 10, 'changing a slider kept the original');
}));

test('an export writes the photo with its saved edits, turned and scaled', () => withSession(async ({engine}) => {
    const file = createImage('grey-40x20.png', 40, 20, grey);
    const editStore = {load: () => parseSavedEdits('{"format": 1, "adjustments": {"exposure": 2}, "geometry": {"quarter_turns": 1}}')};
    const exporter = new PhotoExporter({engine, editStore});
    const outputFile = Gio.File.new_for_path(GLib.build_filenamev([imageDirectoryPath, 'exported.png']));
    const written = await exporter.export(file, outputFile, {formatName: 'png', qualityPercent: 90, longSidePixels: 10});
    const exported = Gdk.Texture.new_from_file(outputFile);
    assert(written.width_pixels === 5 && written.height_pixels === 10, `reported ${written.width_pixels}×${written.height_pixels}`);
    assert(exported.get_width() === 5 && exported.get_height() === 10, `wrote ${exported.get_width()}×${exported.get_height()}`);
    assert(firstPixel(exported)[0] > grey[0] + 20, `the edits were not applied: ${firstPixel(exported)}`);
}));

test('an export never writes over the original', () => withSession(async ({engine}) => {
    const file = createImage('original.png', 4, 4, grey);
    const exporter = new PhotoExporter({engine, editStore: {load: () => null}});
    const options = {formatName: 'jpeg', qualityPercent: 90, longSidePixels: 0};
    await expectRejection(exporter.export(file, Gio.File.new_for_path(file.get_path()), options), OriginalFileError);
    const original = Gdk.Texture.new_from_file(file);
    assert(samePixel(firstPixel(original), grey), 'the original changed');
}));

test('thumbnails show saved edits and are kept until the photo is edited again', () => withSession(async ({engine, previewFrames}) => {
    const file = createImage('grey-8x4.png', 8, 4, grey);
    const editStore = {load: () => parseSavedEdits('{"format": 1, "adjustments": {"exposure": 2}}')};
    const thumbnailCache = new ThumbnailCache({directoryPath: GLib.build_filenamev([imageDirectoryPath, 'thumbnails-1'])});
    const renderer = new ThumbnailRenderer({engine, editStore, previewFrames, thumbnailCache});
    const libraryPhoto = new LibraryPhoto({file, editedMilliseconds: 0});
    const thumbnail = await renderer.render(libraryPhoto, 4);
    assert(thumbnail.get_width() === 4 && thumbnail.get_height() === 2, `the thumbnail is ${thumbnail.get_width()}×${thumbnail.get_height()}`);
    assert(firstPixel(thumbnail)[0] > grey[0] + 20, `the edits were not applied: ${firstPixel(thumbnail)}`);
    assert(await renderer.render(libraryPhoto, 4) === thumbnail, 'an unchanged photo was rendered again');
    libraryPhoto.markEdited();
    assert(await renderer.render(libraryPhoto, 4) !== thumbnail, 'an edited photo kept its old thumbnail');
}));

function countingEngine(engine) {
    const counted = {renderCount: 0};
    counted.request = message => {
        counted.renderCount++;
        return engine.request(message);
    };
    return counted;
}

test('thumbnails kept on disk are shown by later launches until the edits change', () => withSession(async ({engine, previewFrames}) => {
    const file = createImage('grey-6x6.png', 6, 6, grey);
    let savedEdits = '{"format": 1, "adjustments": {"exposure": 2}}';
    const editStore = {load: () => parseSavedEdits(savedEdits)};
    const cacheDirectoryPath = GLib.build_filenamev([imageDirectoryPath, 'thumbnails-2']);
    const launch = () => {
        const counted = countingEngine(engine);
        const thumbnailCache = new ThumbnailCache({directoryPath: cacheDirectoryPath});
        return {counted, renderer: new ThumbnailRenderer({engine: counted, editStore, previewFrames, thumbnailCache})};
    };
    const first = launch();
    await first.renderer.render(new LibraryPhoto({file, editedMilliseconds: 0}), 3);
    const second = launch();
    const kept = await second.renderer.render(new LibraryPhoto({file, editedMilliseconds: 0}), 3);
    assert(first.counted.renderCount === 1 && second.counted.renderCount === 0, `rendered ${second.counted.renderCount} times on the second launch`);
    assert(kept.get_width() === 3 && firstPixel(kept)[0] > grey[0] + 20, `the kept picture is ${kept.get_width()} wide, ${firstPixel(kept)}`);
    savedEdits = '{"format": 1, "adjustments": {"exposure": -2}}';
    const third = launch();
    const darker = await third.renderer.render(new LibraryPhoto({file, editedMilliseconds: 0}), 3);
    assert(third.counted.renderCount === 1 && firstPixel(darker)[0] < grey[0], `new edits gave ${firstPixel(darker)}`);
    const photoDirectory = Gio.File.new_for_path(cacheDirectoryPath).enumerate_children('standard::name', 0, null).next_file(null);
    const keptFiles = [...Gio.File.new_for_path(cacheDirectoryPath).get_child(photoDirectory.get_name())
        .enumerate_children('standard::name', 0, null)];
    assert(keptFiles.length === 1, `${keptFiles.length} thumbnails are kept for one photo`);
}));

test('closing removes the preview directory', () => {
    const previewFrames = new PreviewFrames();
    const framesDirectoryPath = GLib.path_get_dirname(previewFrames.nextFramePath());
    GLib.file_set_contents(previewFrames.nextFramePath(), 'leftover');
    previewFrames.remove();
    assert(!GLib.file_test(framesDirectoryPath, GLib.FileTest.EXISTS), 'the directory is still there');
});

runTestsAndExit({afterAll: removeImageDirectory});
