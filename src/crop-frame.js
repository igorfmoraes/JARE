import Gdk from 'gi://Gdk';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk';

import {arrowDirection} from './arrow-keys.js';
import {cropHandles, moveCrop, resizeCrop} from './crop-rectangle.js';

const handleReachLogicalPixels = 12;
/** How far one arrow key press moves or resizes the crop, as a fraction of the image's longer side. */
const keyboardStepFraction = 0.01;
const cornerLengthLogicalPixels = 18;
const cornerThicknessLogicalPixels = 3;
const lineThicknessLogicalPixels = 1;
const shadeColor = new Gdk.RGBA({red: 0, green: 0, blue: 0, alpha: 0.55});
const borderColor = new Gdk.RGBA({red: 1, green: 1, blue: 1, alpha: 0.9});
const thirdsColor = new Gdk.RGBA({red: 1, green: 1, blue: 1, alpha: 0.35});
const handleCursorNames = Object.freeze({
    'top-left': 'nw-resize',
    'top': 'n-resize',
    'top-right': 'ne-resize',
    'right': 'e-resize',
    'bottom-right': 'se-resize',
    'bottom': 's-resize',
    'bottom-left': 'sw-resize',
    'left': 'w-resize',
    'move': 'move',
});

/**
 * The crop, drawn over the photo while it is edited: the part cut away is
 * shaded, the part kept is framed and divided in thirds.
 *
 * Drag a corner or a side to resize the crop, or inside it to move it. When a
 * crop shape is chosen, resizing keeps it. The frame sits on top of a
 * `PhotoView` of the same size and follows where it draws the image.
 *
 * From the keyboard, Tab to the frame: the arrow keys move the crop, and with
 * Shift they resize it from its bottom-right corner.
 */
export const CropFrame = GObject.registerClass({
    GTypeName: 'JareCropFrame',
}, class CropFrame extends Gtk.Widget {
    #photoView;
    #imageGeometry;
    #drag = null;

    /**
     * @param {object} properties - the widget's GObject properties, plus:
     * @param {import('./photo-view.js').PhotoView} properties.photoView - the view the frame lies on
     * @param {import('./image-geometry.js').ImageGeometry} properties.imageGeometry - the crop to show and change
     */
    constructor({photoView, imageGeometry, ...properties}) {
        super({
            hexpand: true,
            vexpand: true,
            focusable: true,
            focusOnClick: false,
            accessibleRole: Gtk.AccessibleRole.GROUP,
            cssClasses: ['crop-frame'],
            ...properties,
        });
        this.update_property([Gtk.AccessibleProperty.LABEL, Gtk.AccessibleProperty.DESCRIPTION],
            [_('Crop'), _('Arrow keys move the crop. Shift and arrow keys resize it.')]);
        this.#photoView = photoView;
        this.#imageGeometry = imageGeometry;
        this.#photoView.connect('view-changed', () => this.queue_draw());
        this.#imageGeometry.connect('changed', () => this.queue_draw());
        this.#addDragging();
        this.#addCursorTracking();
        this.#addKeyboardEditing();
    }

    vfunc_snapshot(snapshot) {
        const image = this.#photoView.imageRectangle;
        if (image === null) {
            return;
        }
        const frame = this.#frameRectangle(image);
        this.#drawShade(snapshot, this.#snapped(image, {outward: true}), frame);
        this.#drawThirds(snapshot, frame);
        this.#drawBorder(snapshot, frame);
        this.#drawCorners(snapshot, frame);
    }

    #frameRectangle(image) {
        const crop = this.#imageGeometry.crop;
        return this.#snapped({
            left: image.left + crop.left * image.width,
            top: image.top + crop.top * image.height,
            width: crop.width * image.width,
            height: crop.height * image.height,
        });
    }

    /**
     * Moves every edge to a device pixel boundary: the nearest one, or the one
     * outside so every pixel the image touches is covered. Shaded areas that
     * meet on a fraction of a pixel would each half-cover it, leaving a faint seam.
     */
    #snapped({left, top, width, height}, {outward = false} = {}) {
        const scaleFactor = this.get_scale_factor();
        const snapStart = logicalPixels => (outward ? Math.floor : Math.round)(logicalPixels * scaleFactor) / scaleFactor;
        const snapEnd = logicalPixels => (outward ? Math.ceil : Math.round)(logicalPixels * scaleFactor) / scaleFactor;
        const snappedLeft = snapStart(left);
        const snappedTop = snapStart(top);
        return {
            left: snappedLeft,
            top: snappedTop,
            width: snapEnd(left + width) - snappedLeft,
            height: snapEnd(top + height) - snappedTop,
        };
    }

    #drawShade(snapshot, image, frame) {
        const frameRight = frame.left + frame.width;
        const frameBottom = frame.top + frame.height;
        const imageRight = image.left + image.width;
        const imageBottom = image.top + image.height;
        fill(snapshot, shadeColor, rectangle(image.left, image.top, image.width, frame.top - image.top));
        fill(snapshot, shadeColor, rectangle(image.left, frameBottom, image.width, imageBottom - frameBottom));
        fill(snapshot, shadeColor, rectangle(image.left, frame.top, frame.left - image.left, frame.height));
        fill(snapshot, shadeColor, rectangle(frameRight, frame.top, imageRight - frameRight, frame.height));
    }

    #drawThirds(snapshot, frame) {
        for (const third of [1 / 3, 2 / 3]) {
            fill(snapshot, thirdsColor, rectangle(frame.left + frame.width * third, frame.top, lineThicknessLogicalPixels, frame.height));
            fill(snapshot, thirdsColor, rectangle(frame.left, frame.top + frame.height * third, frame.width, lineThicknessLogicalPixels));
        }
    }

    #drawBorder(snapshot, frame) {
        const thickness = lineThicknessLogicalPixels;
        fill(snapshot, borderColor, rectangle(frame.left, frame.top, frame.width, thickness));
        fill(snapshot, borderColor, rectangle(frame.left, frame.top + frame.height - thickness, frame.width, thickness));
        fill(snapshot, borderColor, rectangle(frame.left, frame.top, thickness, frame.height));
        fill(snapshot, borderColor, rectangle(frame.left + frame.width - thickness, frame.top, thickness, frame.height));
    }

    /** Thick marks just outside each corner, so the handles are easy to find. */
    #drawCorners(snapshot, frame) {
        const length = cornerLengthLogicalPixels;
        const thickness = cornerThicknessLogicalPixels;
        const corners = Object.values(cropHandles).filter(({horizontal, vertical}) => horizontal !== 0 && vertical !== 0);
        for (const {horizontal, vertical} of corners) {
            const outerLeft = horizontal < 0 ? frame.left - thickness : frame.left + frame.width + thickness - length;
            const outerTop = vertical < 0 ? frame.top - thickness : frame.top + frame.height + thickness - length;
            const barTop = vertical < 0 ? frame.top - thickness : frame.top + frame.height;
            const barLeft = horizontal < 0 ? frame.left - thickness : frame.left + frame.width;
            fill(snapshot, borderColor, rectangle(outerLeft, barTop, length, thickness));
            fill(snapshot, borderColor, rectangle(barLeft, outerTop, thickness, length));
        }
    }

    /**
     * @returns {string|null} the handle under the point: a key of `cropHandles`,
     *   'move' inside the frame, or null away from it
     */
    #handleAt(left, top) {
        const image = this.#photoView.imageRectangle;
        if (image === null) {
            return null;
        }
        const frame = this.#frameRectangle(image);
        const horizontal = nearestSide(left, frame.left, frame.left + frame.width);
        const vertical = nearestSide(top, frame.top, frame.top + frame.height);
        if (horizontal === null || vertical === null) {
            return null;
        }
        const handle = Object.entries(cropHandles)
            .find(([, directions]) => directions.horizontal === horizontal && directions.vertical === vertical);
        return handle?.[0] ?? 'move';
    }

    #addDragging() {
        const dragging = new Gtk.GestureDrag();
        dragging.connect('drag-begin', (gesture, left, top) => this.#beginDrag(gesture, left, top));
        dragging.connect('drag-update', (_gesture, offsetLeft, offsetTop) => this.#continueDrag(offsetLeft, offsetTop));
        dragging.connect('drag-end', () => {
            this.#drag = null;
        });
        this.add_controller(dragging);
    }

    #beginDrag(gesture, left, top) {
        const handle = this.#handleAt(left, top);
        if (handle === null) {
            gesture.set_state(Gtk.EventSequenceState.DENIED);
            return;
        }
        gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        const image = this.#photoView.imageRectangle;
        this.#drag = {
            handle,
            image,
            start: {left, top},
            crop: this.#imageGeometry.cropPixels,
            imagePixelsPerLogicalPixel: this.#imageGeometry.turnedSize.widthPixels / image.width,
        };
    }

    #continueDrag(offsetLeft, offsetTop) {
        if (this.#drag === null) {
            return;
        }
        const {handle, image, start, crop, imagePixelsPerLogicalPixel: scale} = this.#drag;
        const imageSize = this.#imageGeometry.turnedSize;
        if (handle === 'move') {
            this.#imageGeometry.cropPixels = moveCrop(crop, {left: offsetLeft * scale, top: offsetTop * scale}, imageSize);
            return;
        }
        const pointer = {
            left: (start.left + offsetLeft - image.left) * scale,
            top: (start.top + offsetTop - image.top) * scale,
        };
        const widthToHeight = this.#imageGeometry.widthToHeight;
        this.#imageGeometry.cropPixels = resizeCrop({crop, handle, pointer, widthToHeight, imageSize});
    }

    #addKeyboardEditing() {
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, keyValue, _keyCode, modifiers) => {
            const direction = arrowDirection(keyValue);
            if (direction === null || this.#photoView.imageRectangle === null) {
                return Gdk.EVENT_PROPAGATE;
            }
            this.#nudgeCrop(direction, {isResizing: (modifiers & Gdk.ModifierType.SHIFT_MASK) !== 0});
            return Gdk.EVENT_STOP;
        });
        this.add_controller(keys);
    }

    #nudgeCrop({horizontal, vertical}, {isResizing}) {
        const imageSize = this.#imageGeometry.turnedSize;
        const stepPixels = Math.max(imageSize.widthPixels, imageSize.heightPixels) * keyboardStepFraction;
        const crop = this.#imageGeometry.cropPixels;
        if (!isResizing) {
            this.#imageGeometry.cropPixels = moveCrop(crop, {left: horizontal * stepPixels, top: vertical * stepPixels}, imageSize);
            return;
        }
        const widthToHeight = this.#imageGeometry.widthToHeight;
        const growth = keyboardGrowth({horizontal, vertical}, stepPixels, widthToHeight);
        const pointer = {left: crop.left + crop.width + growth.width, top: crop.top + crop.height + growth.height};
        this.#imageGeometry.cropPixels = resizeCrop({crop, handle: 'bottom-right', pointer, widthToHeight, imageSize});
    }

    #addCursorTracking() {
        const motion = new Gtk.EventControllerMotion();
        motion.connect('motion', (_controller, left, top) => {
            if (this.#drag === null) {
                this.set_cursor_from_name(handleCursorNames[this.#handleAt(left, top)] ?? null);
            }
        });
        this.add_controller(motion);
    }
});

/**
 * How far one arrow key with Shift moves the crop's bottom-right corner. With
 * a crop shape, the corner moves along the shape's diagonal: moving it along
 * one side only would leave the other side to decide the size, undoing the key.
 *
 * @returns {{width: number, height: number}} the change, in image pixels
 */
function keyboardGrowth({horizontal, vertical}, stepPixels, widthToHeight) {
    if (widthToHeight === null) {
        return {width: horizontal * stepPixels, height: vertical * stepPixels};
    }
    const direction = horizontal + vertical;
    const width = horizontal === 0 ? direction * stepPixels * widthToHeight : direction * stepPixels;
    return {width, height: width / widthToHeight};
}

/**
 * @returns {number|null} −1 near the start side, +1 near the end side, 0 in
 *   between, or null outside the span and its handles
 */
function nearestSide(position, start, end) {
    if (position < start - handleReachLogicalPixels || position > end + handleReachLogicalPixels) {
        return null;
    }
    const distanceToStart = Math.abs(position - start);
    const distanceToEnd = Math.abs(position - end);
    if (Math.min(distanceToStart, distanceToEnd) > handleReachLogicalPixels) {
        return 0;
    }
    return distanceToStart <= distanceToEnd ? -1 : 1;
}

/**
 * @returns {Graphene.Rect|null} the area, or null when it is empty. Graphene
 *   would turn a negative size into a positive one, so empty areas never reach it.
 */
function rectangle(left, top, width, height) {
    if (width <= 0 || height <= 0) {
        return null;
    }
    return new Graphene.Rect().init(left, top, width, height);
}

function fill(snapshot, color, area) {
    if (area !== null) {
        snapshot.append_color(color, area);
    }
}
