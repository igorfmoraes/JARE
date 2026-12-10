import './untranslated.js';

import {AdjustmentValues} from '../src/adjustment-values.js';
import {fitShape, moveCrop, resizeCrop} from '../src/crop-rectangle.js';
import {ImageGeometry} from '../src/image-geometry.js';
import {assert, runTestsAndExit, test} from './harness.js';

const imageSize = {widthPixels: 400, heightPixels: 200};
const middleCrop = {left: 100, top: 50, width: 200, height: 100};

function rounded(crop) {
    return Object.values(crop).map(value => Math.round(value * 1000) / 1000).join();
}

function landscapeGeometry(adjustmentValues = new AdjustmentValues()) {
    const geometry = new ImageGeometry({adjustmentValues});
    geometry.reset(imageSize);
    return geometry;
}

test('a corner drag keeps the opposite corner in place', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'top-left', pointer: {left: 50, top: 20}, widthToHeight: null, imageSize});
    assert(rounded(crop) === '50,20,250,130', `got ${rounded(crop)}`);
});

test('a side drag only moves that side', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'right', pointer: {left: 350, top: 0}, widthToHeight: null, imageSize});
    assert(rounded(crop) === '100,50,250,100', `got ${rounded(crop)}`);
});

test('a drag past the edge of the image stops at the edge', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'bottom-right', pointer: {left: 900, top: 900}, widthToHeight: null, imageSize});
    assert(rounded(crop) === '100,50,300,150', `got ${rounded(crop)}`);
});

test('a drag through the opposite side stops at the smallest crop', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'left', pointer: {left: 390, top: 0}, widthToHeight: null, imageSize});
    assert(crop.width === 4 && crop.left + crop.width === 300, `got ${rounded(crop)}`);
});

test('a corner drag keeps the shape, following the side that grew most', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'bottom-right', pointer: {left: 340, top: 160}, widthToHeight: 2, imageSize});
    assert(rounded(crop) === '100,50,240,120', `got ${rounded(crop)}`);
});

test('a side drag with a shape grows the other way around the center', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'right', pointer: {left: 340, top: 0}, widthToHeight: 2, imageSize});
    assert(rounded(crop) === '100,40,240,120', `got ${rounded(crop)}`);
});

test('a shaped crop shrinks rather than leaving the image', () => {
    const crop = resizeCrop({crop: middleCrop, handle: 'bottom-right', pointer: {left: 400, top: 200}, widthToHeight: 1, imageSize});
    assert(rounded(crop) === '100,50,150,150', `got ${rounded(crop)}`);
});

test('moving stops at the edges', () => {
    const crop = moveCrop(middleCrop, {left: -500, top: 30}, imageSize);
    assert(rounded(crop) === '0,80,200,100', `got ${rounded(crop)}`);
});

test('a new shape takes the largest crop that fits, centered where it can be', () => {
    const square = fitShape({left: 300, top: 50, width: 100, height: 100}, 1, imageSize);
    assert(rounded(square) === '200,0,200,200', `got ${rounded(square)}`);
});

test('turning swaps the sides of the image and turns the crop with it', () => {
    const geometry = landscapeGeometry();
    geometry.cropPixels = {left: 0, top: 0, width: 100, height: 50};
    geometry.rotateClockwise();
    const {widthPixels, heightPixels} = geometry.turnedSize;
    assert(widthPixels === 200 && heightPixels === 400, `turned size ${widthPixels}×${heightPixels}`);
    assert(rounded(geometry.cropPixels) === '150,0,50,100', `crop ${rounded(geometry.cropPixels)}`);
});

test('turning back and forth changes nothing', () => {
    const geometry = landscapeGeometry();
    geometry.cropPixels = {left: 10, top: 20, width: 100, height: 50};
    geometry.rotateClockwise();
    geometry.rotateCounterclockwise();
    assert(rounded(geometry.cropPixels) === '10,20,100,50', `crop ${rounded(geometry.cropPixels)}`);
    assert(geometry.toEngine({includeCrop: false}).quarter_turns === 0, 'still turned');
});

test('flipping a picture on its side flips the original the other way', () => {
    const geometry = landscapeGeometry();
    geometry.rotateClockwise();
    geometry.flipHorizontally();
    const engineGeometry = geometry.toEngine({includeCrop: true});
    assert(engineGeometry.flip_vertical && !engineGeometry.flip_horizontal, JSON.stringify(engineGeometry));
});

test('flipping mirrors the crop', () => {
    const geometry = landscapeGeometry();
    geometry.cropPixels = {left: 0, top: 0, width: 100, height: 50};
    geometry.flipHorizontally();
    assert(rounded(geometry.cropPixels) === '300,0,100,50', `crop ${rounded(geometry.cropPixels)}`);
});

test('the crop is left out while it is being edited, and when it is the whole image', () => {
    const geometry = landscapeGeometry();
    assert(geometry.toEngine({includeCrop: true}).crop === null, 'an uncropped image sent a crop');
    geometry.cropPixels = {left: 0, top: 0, width: 100, height: 50};
    assert(geometry.toEngine({includeCrop: false}).crop === null, 'the crop was sent while editing');
    assert(geometry.toEngine({includeCrop: true}).crop.width === 0.25, 'the crop was not sent');
});

test('choosing a shape reshapes the crop, and orientation turns it', () => {
    const geometry = landscapeGeometry();
    geometry.setAspectRatio('1:1');
    assert(rounded(geometry.cropPixels) === '100,0,200,200', `square ${rounded(geometry.cropPixels)}`);
    assert(!geometry.canChangeOrientation, 'a square can change orientation');
    geometry.setAspectRatio('3:2');
    geometry.toggleOrientation();
    const crop = geometry.cropPixels;
    assert(Math.abs(crop.width / crop.height - 2 / 3) < 1e-9 && Math.abs(crop.height - 200) < 1e-9, `portrait ${rounded(crop)}`);
});

test('the original shape follows the image', () => {
    const geometry = landscapeGeometry();
    geometry.setAspectRatio('original');
    assert(geometry.widthToHeight === 2, `ratio ${geometry.widthToHeight}`);
    geometry.rotateClockwise();
    assert(geometry.widthToHeight === 0.5, `ratio after turning ${geometry.widthToHeight}`);
});

test('the original shape ignores the orientation picked for another shape', () => {
    const geometry = landscapeGeometry();
    geometry.setAspectRatio('3:2');
    geometry.toggleOrientation();
    geometry.setAspectRatio('original');
    const crop = geometry.cropPixels;
    assert(geometry.widthToHeight === 2 && crop.width / crop.height === 2, `ratio ${geometry.widthToHeight}, crop ${rounded(crop)}`);
    assert(!geometry.canChangeOrientation, 'the original shape can be turned');
    const restored = landscapeGeometry();
    restored.restore({...geometry.toSaved(), is_portrait: true});
    assert(restored.widthToHeight === 2, `restored ratio ${restored.widthToHeight}`);
});

test('flipping negates the straightening, and reset forgets it', () => {
    const adjustmentValues = new AdjustmentValues();
    const geometry = landscapeGeometry(adjustmentValues);
    let changes = 0;
    geometry.connect('changed', () => changes++);
    adjustmentValues.set('straighten', 3.5);
    assert(changes === 1 && geometry.toEngine({includeCrop: true}).straighten_degrees === 3.5, 'the angle did not reach the geometry');
    geometry.flipVertically();
    assert(adjustmentValues.get('straighten') === -3.5, `after flipping: ${adjustmentValues.get('straighten')}`);
    geometry.resetChanges();
    assert(adjustmentValues.get('straighten') === 0, `after resetting: ${adjustmentValues.get('straighten')}`);
});

runTestsAndExit();
