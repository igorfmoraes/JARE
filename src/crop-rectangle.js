/**
 * Moving and resizing a crop rectangle by its handles.
 *
 * Everything here is measured in pixels of the turned, uncropped image. A crop
 * is `{left, top, width, height}`; an image size is `{widthPixels, heightPixels}`.
 * Results always lie inside the image, and keep the requested shape when one
 * is given as a width-to-height ratio.
 */

const minimumSideShare = 0.02;

/**
 * Which way each handle pulls: −1 moves the left or top side, +1 the right or
 * bottom side, 0 leaves that direction to follow the shape.
 */
export const cropHandles = Object.freeze({
    'top-left': {horizontal: -1, vertical: -1},
    'top': {horizontal: 0, vertical: -1},
    'top-right': {horizontal: 1, vertical: -1},
    'right': {horizontal: 1, vertical: 0},
    'bottom-right': {horizontal: 1, vertical: 1},
    'bottom': {horizontal: 0, vertical: 1},
    'bottom-left': {horizontal: -1, vertical: 1},
    'left': {horizontal: -1, vertical: 0},
});

/**
 * Drags one handle of the crop to the pointer. The opposite side stays put; a
 * side handle keeps the crop centered the other way.
 *
 * @param {object} drag - the drag
 * @param {{left: number, top: number, width: number, height: number}} drag.crop - the crop when the drag began
 * @param {string} drag.handle - a key of `cropHandles`
 * @param {{left: number, top: number}} drag.pointer - where the pointer is now
 * @param {number|null} drag.widthToHeight - the shape to keep, or null for any shape
 * @param {{widthPixels: number, heightPixels: number}} drag.imageSize - the image the crop lies in
 * @returns {{left: number, top: number, width: number, height: number}} the resized crop
 */
export function resizeCrop({crop, handle, pointer, widthToHeight, imageSize}) {
    const directions = cropHandles[handle];
    const across = sideSpan({start: crop.left, length: crop.width}, directions.horizontal, pointer.left, imageSize.widthPixels);
    const down = sideSpan({start: crop.top, length: crop.height}, directions.vertical, pointer.top, imageSize.heightPixels);
    const minimumPixels = Math.max(1, Math.min(imageSize.widthPixels, imageSize.heightPixels) * minimumSideShare);
    const requestedWidth = Math.max(across.length, minimumPixels);
    const requestedHeight = Math.max(down.length, minimumPixels);
    const [width, height] = widthToHeight === null
        ? [Math.min(requestedWidth, across.available), Math.min(requestedHeight, down.available)]
        : shrinkToFit(keepShape(requestedWidth, requestedHeight, widthToHeight, directions), across, down);
    return {
        left: placeSide(across, directions.horizontal, width),
        top: placeSide(down, directions.vertical, height),
        width,
        height,
    };
}

/**
 * Slides the crop without resizing it, stopping at the edges of the image.
 *
 * @param {{left: number, top: number, width: number, height: number}} crop - the crop when the drag began
 * @param {{left: number, top: number}} offset - how far the pointer has moved
 * @param {{widthPixels: number, heightPixels: number}} imageSize - the image the crop lies in
 * @returns {{left: number, top: number, width: number, height: number}} the moved crop
 */
export function moveCrop(crop, offset, imageSize) {
    return {
        ...crop,
        left: clamp(crop.left + offset.left, 0, imageSize.widthPixels - crop.width),
        top: clamp(crop.top + offset.top, 0, imageSize.heightPixels - crop.height),
    };
}

/**
 * The largest crop of the given shape that fits the image, as close to centered
 * on the current crop as the edges allow.
 *
 * @param {{left: number, top: number, width: number, height: number}} crop - the current crop
 * @param {number} widthToHeight - the shape wanted
 * @param {{widthPixels: number, heightPixels: number}} imageSize - the image the crop lies in
 * @returns {{left: number, top: number, width: number, height: number}} the new crop
 */
export function fitShape(crop, widthToHeight, imageSize) {
    const width = Math.min(imageSize.widthPixels, imageSize.heightPixels * widthToHeight);
    const height = width / widthToHeight;
    const centerLeft = crop.left + crop.width / 2;
    const centerTop = crop.top + crop.height / 2;
    return {
        left: clamp(centerLeft - width / 2, 0, imageSize.widthPixels - width),
        top: clamp(centerTop - height / 2, 0, imageSize.heightPixels - height),
        width,
        height,
    };
}

/**
 * One direction of a resize: the fixed point, the length the pointer asks for,
 * and the most room there is.
 */
function sideSpan({start, length}, direction, pointerPosition, imageLength) {
    if (direction < 0) {
        const anchor = start + length;
        return {anchor, length: anchor - pointerPosition, available: anchor};
    }
    if (direction > 0) {
        return {anchor: start, length: pointerPosition - start, available: imageLength - start};
    }
    const center = start + length / 2;
    return {anchor: center, length, available: 2 * Math.min(center, imageLength - center)};
}

function placeSide(span, direction, length) {
    if (direction < 0) {
        return span.anchor - length;
    }
    if (direction > 0) {
        return span.anchor;
    }
    return span.anchor - length / 2;
}

/**
 * Corrects one side so the crop has the wanted shape: the side the handle does
 * not pull follows the other, and a corner follows whichever side grew most.
 */
function keepShape(width, height, widthToHeight, {horizontal, vertical}) {
    if (vertical === 0) {
        return [width, width / widthToHeight];
    }
    if (horizontal === 0) {
        return [height * widthToHeight, height];
    }
    return width / height > widthToHeight ? [width, width / widthToHeight] : [height * widthToHeight, height];
}

/** Scales both sides down together, so the shape survives, until the crop fits. */
function shrinkToFit([width, height], across, down) {
    const shrink = Math.min(1, across.available / width, down.available / height);
    return [width * shrink, height * shrink];
}

function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), maximum);
}
