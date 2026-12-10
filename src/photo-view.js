import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';

import {arrowDirection} from './arrow-keys.js';
import {Viewport} from './viewport.js';

const detailDelayMilliseconds = 120;
const pixelInspectionZoomFactor = 2;
const scrollZoomMultiplierPerStep = 1.1;
const wheelPanLogicalPixelsPerStep = 60;
const seamAvoidanceDevicePixels = 0.013;
// The graphics card shrinks a texture with a rough filter that turns fine
// patterns, such as fabric or distant windows, into moiré; past this much
// shrinking, the shown part is rendered again at the size it is shown.
const roughShrinkFraction = 0.95;

/**
 * Shows the photo being edited, and lets the user zoom and pan to check details.
 *
 * The whole-image preview is always drawn, scaled to the current zoom, so the
 * view reacts at once. Shortly after the view settles on a zoom where that
 * preview is too coarse, or shrunk enough to shimmer, the visible region is
 * rendered again at the size it is shown and drawn on top. From 200% up,
 * pixels are drawn as sharp squares.
 *
 * Gestures: Ctrl + scroll or pinch to zoom, scroll or drag to pan, double-click
 * to switch between fitting the image and 100%. From the keyboard, Tab to the
 * view and pan a zoomed image with the arrow keys.
 *
 * Signals:
 * - `view-changed`: the image moved or was resized on screen; see `imageRectangle`.
 */
export const PhotoView = GObject.registerClass({
    GTypeName: 'JarePhotoView',
    Signals: {'view-changed': {}},
    Properties: {
        'zoom-factor': GObject.ParamSpec.double(
            'zoom-factor', null, 'Device pixels per image pixel',
            GObject.ParamFlags.READABLE, 0, Number.MAX_VALUE, 1),
        'is-fitting': GObject.ParamSpec.boolean(
            'is-fitting', null, 'Whether the whole image is fitted to the view',
            GObject.ParamFlags.READABLE, true),
    },
}, class PhotoView extends Gtk.Widget {
    #editingSession;
    #viewport = new Viewport();
    #preview = null;
    #detail = null;
    #detailSourceId = 0;
    #isRenderingDetail = false;
    #wantsAnotherDetail = false;
    #pointer = null;

    /**
     * @param {object} properties - the widget's GObject properties, plus:
     * @param {import('./editing-session.js').EditingSession} properties.editingSession - the
     *   session whose image is shown
     */
    constructor({editingSession, ...properties}) {
        super({
            hexpand: true,
            vexpand: true,
            overflow: Gtk.Overflow.HIDDEN,
            focusable: true,
            focusOnClick: false,
            accessibleRole: Gtk.AccessibleRole.IMG,
            cssClasses: ['photo-view'],
            ...properties,
        });
        this.update_property([Gtk.AccessibleProperty.LABEL, Gtk.AccessibleProperty.DESCRIPTION],
            [_('Photo'), _('When zoomed in, arrow keys move around the photo.')]);
        this.#editingSession = editingSession;
        this.#editingSession.connect('image-opened', () => {
            this.#preview = null;
        });
        this.#editingSession.connect('image-size-changed', (_session, widthPixels, heightPixels) =>
            this.#changeView(() => this.#viewport.setImageSize(widthPixels, heightPixels)));
        this.#editingSession.connect('preview-changed', (_session, preview) => this.#showPreview(preview));
        this.#addGestures();
    }

    /** @returns {number} device pixels per image pixel */
    get zoomFactor() {
        return this.#viewport.zoomFactor;
    }

    /** @returns {boolean} whether the whole image is fitted to the view */
    get isFitting() {
        return this.#viewport.isFitting;
    }

    /**
     * @returns {{left: number, top: number, width: number, height: number}|null} where the
     *   whole image is drawn, in logical pixels of this view, or null before there is one
     */
    get imageRectangle() {
        return this.#viewport.hasContent ? this.#viewport.imageRectangle() : null;
    }

    /** Zooms in one step, around the center of the view. */
    zoomIn() {
        this.#changeView(() => this.#viewport.zoomIn());
    }

    /** Zooms out one step, around the center of the view. */
    zoomOut() {
        this.#changeView(() => this.#viewport.zoomOut());
    }

    /** Fits the whole image to the view. */
    zoomToFit() {
        this.#changeView(() => this.#viewport.fit());
    }

    /** Shows every image pixel as one screen pixel, around the center of the view. */
    zoomToOriginalSize() {
        this.#changeView(() => this.#viewport.zoomTo(1));
    }

    /**
     * Switches between fitting the image and showing it at 100%.
     *
     * @param {{left: number, top: number}} [anchor] - the view point to zoom around
     */
    toggleZoom(anchor) {
        this.#changeView(() => {
            if (this.#viewport.isFitting) {
                this.#viewport.zoomTo(1, anchor);
            } else {
                this.#viewport.fit();
            }
        });
    }

    vfunc_size_allocate(width, height, baseline) {
        super.vfunc_size_allocate(width, height, baseline);
        this.#changeView(() => this.#viewport.setViewSize(width, height, this.get_scale_factor()));
    }

    vfunc_snapshot(snapshot) {
        if (this.#preview === null || !this.#viewport.hasContent) {
            return;
        }
        this.#drawTexture(snapshot, this.#preview, this.#viewport.imageRectangle());
        if (this.#detail !== null) {
            this.#drawTexture(snapshot, this.#detail.texture, this.#viewport.regionRectangle(this.#detail.region));
        }
    }

    vfunc_unroot() {
        this.#cancelScheduledDetail();
        super.vfunc_unroot();
    }

    #showPreview(preview) {
        this.#preview = preview;
        this.#detail = null;
        this.#scheduleDetail();
        this.queue_draw();
    }

    #changeView(change) {
        change();
        this.notify('zoom-factor');
        this.notify('is-fitting');
        this.#updateCursor();
        this.#scheduleDetail();
        this.queue_draw();
        this.emit('view-changed');
    }

    #drawTexture(snapshot, texture, rectangle) {
        const left = this.#offGridPosition(rectangle.left);
        const top = this.#offGridPosition(rectangle.top);
        const bounds = new Graphene.Rect().init(left, top, rectangle.width, rectangle.height);
        snapshot.append_scaled_texture(texture, this.#scalingFilter(texture, rectangle), bounds);
    }

    #offGridPosition(logicalPixels) {
        // A texture is drawn as two triangles. When screen pixels sample exactly on
        // the border between two image pixels, the triangles can round differently
        // and a diagonal seam appears. Starting just past a device pixel boundary
        // keeps every sample clear of those borders.
        const scaleFactor = this.get_scale_factor();
        return (Math.round(logicalPixels * scaleFactor) + seamAvoidanceDevicePixels) / scaleFactor;
    }

    #scalingFilter(texture, rectangle) {
        if (this.#viewport.zoomFactor >= pixelInspectionZoomFactor) {
            return Gsk.ScalingFilter.NEAREST;
        }
        const isScaledDown = rectangle.width * this.get_scale_factor() < texture.get_width();
        return isScaledDown ? Gsk.ScalingFilter.TRILINEAR : Gsk.ScalingFilter.LINEAR;
    }

    #needsDetail() {
        if (this.#preview === null) {
            return false;
        }
        const shownWidthDevicePixels = this.#viewport.imageRectangle().width * this.get_scale_factor();
        const textureWidthPixels = this.#preview.get_width();
        const isEnlarged = shownWidthDevicePixels > textureWidthPixels;
        const isShrunk = shownWidthDevicePixels < textureWidthPixels * roughShrinkFraction;
        return isEnlarged || isShrunk;
    }

    #scheduleDetail() {
        this.#cancelScheduledDetail();
        if (!this.#needsDetail()) {
            this.#detail = null;
            return;
        }
        this.#detailSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, detailDelayMilliseconds, () => {
            this.#detailSourceId = 0;
            this.#renderDetail();
            return GLib.SOURCE_REMOVE;
        });
    }

    #cancelScheduledDetail() {
        if (this.#detailSourceId === 0) {
            return;
        }
        GLib.source_remove(this.#detailSourceId);
        this.#detailSourceId = 0;
    }

    async #renderDetail() {
        if (this.#isRenderingDetail) {
            this.#wantsAnotherDetail = true;
            return;
        }
        this.#isRenderingDetail = true;
        try {
            await this.#fetchDetail();
        } catch (renderError) {
            logError(renderError, 'Could not render the zoomed-in region');
        }
        this.#isRenderingDetail = false;
        if (this.#wantsAnotherDetail) {
            this.#wantsAnotherDetail = false;
            this.#renderDetail();
        }
    }

    async #fetchDetail() {
        if (!this.#needsDetail()) {
            return;
        }
        const region = this.#viewport.visibleRegion();
        const texture = await this.#editingSession.renderRegion(region, this.#viewport.visibleRegionDevicePixels());
        if (texture !== null && this.#needsDetail()) {
            this.#detail = {texture, region};
            this.queue_draw();
        }
    }

    #updateCursor() {
        this.set_cursor_from_name(this.#viewport.isFitting ? null : 'grab');
    }

    #addGestures() {
        this.#trackPointer();
        this.#addScrolling();
        this.#addPinchZoom();
        this.#addDragging();
        this.#addDoubleClick();
        this.#addKeyboardPanning();
    }

    #addKeyboardPanning() {
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, keyValue) => {
            const direction = arrowDirection(keyValue);
            if (direction === null || this.#viewport.isFitting) {
                return Gdk.EVENT_PROPAGATE;
            }
            const stepLogicalPixels = wheelPanLogicalPixelsPerStep;
            this.#changeView(() => this.#viewport.panBy(-direction.horizontal * stepLogicalPixels, -direction.vertical * stepLogicalPixels));
            return Gdk.EVENT_STOP;
        });
        this.add_controller(keys);
    }

    #trackPointer() {
        const motion = new Gtk.EventControllerMotion();
        motion.connect('motion', (_controller, left, top) => {
            this.#pointer = {left, top};
        });
        motion.connect('leave', () => {
            this.#pointer = null;
        });
        this.add_controller(motion);
    }

    #addScrolling() {
        const scrolling = new Gtk.EventControllerScroll({flags: Gtk.EventControllerScrollFlags.BOTH_AXES});
        scrolling.connect('scroll', (controller, deltaX, deltaY) => {
            const isZooming = controller.get_current_event_state() & Gdk.ModifierType.CONTROL_MASK;
            if (isZooming) {
                this.#changeView(() => this.#viewport.zoomBy(scrollZoomMultiplierPerStep ** -deltaY, this.#pointer ?? undefined));
                return true;
            }
            const logicalPixelsPerStep = controller.get_unit() === Gdk.ScrollUnit.WHEEL ? wheelPanLogicalPixelsPerStep : 1;
            this.#changeView(() => this.#viewport.panBy(-deltaX * logicalPixelsPerStep, -deltaY * logicalPixelsPerStep));
            return true;
        });
        this.add_controller(scrolling);
    }

    #addPinchZoom() {
        const pinch = new Gtk.GestureZoom();
        let zoomFactorAtStart = 1;
        pinch.connect('begin', () => {
            zoomFactorAtStart = this.#viewport.zoomFactor;
        });
        pinch.connect('scale-changed', (gesture, scale) => {
            const [, left, top] = gesture.get_bounding_box_center();
            this.#changeView(() => this.#viewport.zoomTo(zoomFactorAtStart * scale, {left, top}));
        });
        this.add_controller(pinch);
    }

    #addDragging() {
        const dragging = new Gtk.GestureDrag();
        let previousOffset = {left: 0, top: 0};
        dragging.connect('drag-begin', () => {
            previousOffset = {left: 0, top: 0};
            this.#setDraggingCursor(true);
        });
        dragging.connect('drag-update', (_gesture, offsetLeft, offsetTop) => {
            this.#changeView(() => this.#viewport.panBy(offsetLeft - previousOffset.left, offsetTop - previousOffset.top));
            previousOffset = {left: offsetLeft, top: offsetTop};
            this.#setDraggingCursor(true);
        });
        dragging.connect('drag-end', () => this.#setDraggingCursor(false));
        this.add_controller(dragging);
    }

    #setDraggingCursor(isDragging) {
        if (this.#viewport.isFitting) {
            return;
        }
        this.set_cursor_from_name(isDragging ? 'grabbing' : 'grab');
    }

    #addDoubleClick() {
        const clicking = new Gtk.GestureClick();
        clicking.connect('pressed', (_gesture, pressCount, left, top) => {
            if (pressCount === 2) {
                this.toggleZoom({left, top});
            }
        });
        this.add_controller(clicking);
    }
});
