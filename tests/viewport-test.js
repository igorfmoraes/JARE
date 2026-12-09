import {Viewport} from '../src/viewport.js';
import {assert, runTestsAndExit, test} from './harness.js';

function viewportOfSixByFourThousand({scaleFactor = 1} = {}) {
    const viewport = new Viewport();
    viewport.setViewSize(1048, 748, scaleFactor);
    viewport.setImageSize(6000, 4000);
    return viewport;
}

function assertClose(actual, expected, what) {
    assert(Math.abs(actual - expected) < 0.001, `${what} is ${actual}, expected ${expected}`);
}

test('a new image is fitted inside the margins and centered', () => {
    const viewport = viewportOfSixByFourThousand();
    const rectangle = viewport.imageRectangle();
    assert(viewport.isFitting, 'the image is not fitted');
    assertClose(rectangle.width, 1000, 'the width');
    assertClose(rectangle.left, 24, 'the left edge');
    assertClose(rectangle.top, (748 - rectangle.height) / 2, 'the top edge');
});

test('at 100% the visible region is the view size around the center', () => {
    const viewport = viewportOfSixByFourThousand();
    viewport.zoomTo(1);
    const region = viewport.visibleRegion();
    assert(region.widthPixels === 1048 && region.heightPixels === 748, `region is ${region.widthPixels}×${region.heightPixels}`);
    assert(region.leftPixels === 3000 - 524 && region.topPixels === 2000 - 374, `region starts at ${region.leftPixels},${region.topPixels}`);
});

test('zooming keeps the image point under the anchor in place', () => {
    const viewport = viewportOfSixByFourThousand();
    viewport.zoomTo(1);
    const anchor = {left: 700, top: 200};
    const before = viewport.visibleRegion();
    viewport.zoomTo(2, anchor);
    const after = viewport.visibleRegion();
    const imagePointBefore = before.leftPixels + anchor.left;
    const imagePointAfter = after.leftPixels + anchor.left / 2;
    assert(Math.abs(imagePointBefore - imagePointAfter) <= 1, `moved from ${imagePointBefore} to ${imagePointAfter}`);
});

test('panning stops at the edges of the image', () => {
    const viewport = viewportOfSixByFourThousand();
    viewport.zoomTo(1);
    viewport.panBy(1_000_000, 1_000_000);
    const region = viewport.visibleRegion();
    assert(region.leftPixels === 0 && region.topPixels === 0, `region starts at ${region.leftPixels},${region.topPixels}`);
    viewport.panBy(-1_000_000, 0);
    assert(viewport.visibleRegion().leftPixels === 6000 - 1048, 'the right edge was passed');
});

test('a fitted image cannot be panned', () => {
    const viewport = viewportOfSixByFourThousand();
    const before = viewport.imageRectangle();
    viewport.panBy(300, 300);
    assertClose(viewport.imageRectangle().left, before.left, 'the left edge');
});

test('zooming in goes to the next step and zooming out returns to fit', () => {
    const viewport = viewportOfSixByFourThousand();
    viewport.zoomIn();
    assertClose(viewport.zoomFactor, 0.25, 'the zoom factor');
    viewport.zoomIn();
    assertClose(viewport.zoomFactor, 1 / 3, 'the zoom factor');
    viewport.zoomOut();
    viewport.zoomOut();
    assert(viewport.isFitting, 'the image is not fitted again');
});

test('zoom stops at 1600%', () => {
    const viewport = viewportOfSixByFourThousand();
    viewport.zoomTo(100);
    assertClose(viewport.zoomFactor, 16, 'the zoom factor');
    viewport.zoomIn();
    assertClose(viewport.zoomFactor, 16, 'the zoom factor');
});

test('on a high-density screen 100% maps one image pixel to one device pixel', () => {
    const viewport = viewportOfSixByFourThousand({scaleFactor: 2});
    viewport.zoomTo(1);
    const region = viewport.visibleRegion();
    const devicePixels = viewport.visibleRegionDevicePixels();
    assert(region.widthPixels === 2096, `region is ${region.widthPixels} wide`);
    assert(devicePixels.widthPixels === 2096, `rendering ${devicePixels.widthPixels} device pixels wide`);
});

test('resizing the view keeps a fitted image fitted', () => {
    const viewport = viewportOfSixByFourThousand();
    viewport.setViewSize(648, 448, 1);
    assert(viewport.isFitting, 'the image is not fitted');
    assertClose(viewport.imageRectangle().width, 600, 'the width');
});

runTestsAndExit();
