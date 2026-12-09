const fitMarginLogicalPixels = 24;
const maximumZoomFactor = 16;
const zoomSteps = Object.freeze([0.1, 0.125, 0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4, 6, 8, 12, 16]);
const stepTolerance = 1.01;

/**
 * Which part of an image is visible in a view, and how large it is drawn.
 *
 * Positions inside the view are in logical pixels, the unit GTK lays widgets
 * out in. Positions inside the image are in image pixels of the full-size,
 * upright image. The zoom factor counts device pixels per image pixel, so a
 * zoom factor of 1 shows every image pixel as exactly one screen pixel.
 *
 * The view starts fitting the whole image, and goes back to fitting whenever
 * it is zoomed out that far. The image is always kept on screen: an image
 * narrower than the view is centered, a wider one cannot be panned past its edges.
 */
export class Viewport {
    #imageWidthPixels = 0;
    #imageHeightPixels = 0;
    #viewWidthLogicalPixels = 0;
    #viewHeightLogicalPixels = 0;
    #scaleFactor = 1;
    #isFitting = true;
    #logicalPixelsPerImagePixel = 1;
    #centerXPixels = 0;
    #centerYPixels = 0;

    /**
     * Shows a new image, fitted to the view.
     *
     * @param {number} widthPixels - the full-size image width
     * @param {number} heightPixels - the full-size image height
     */
    setImageSize(widthPixels, heightPixels) {
        this.#imageWidthPixels = widthPixels;
        this.#imageHeightPixels = heightPixels;
        this.fit();
    }

    /**
     * Follows a change in the size of the view. A fitted image stays fitted;
     * a zoomed one keeps its zoom factor and center.
     *
     * @param {number} widthLogicalPixels - the view width
     * @param {number} heightLogicalPixels - the view height
     * @param {number} scaleFactor - device pixels per logical pixel
     */
    setViewSize(widthLogicalPixels, heightLogicalPixels, scaleFactor) {
        this.#viewWidthLogicalPixels = widthLogicalPixels;
        this.#viewHeightLogicalPixels = heightLogicalPixels;
        this.#scaleFactor = scaleFactor;
        this.#update();
    }

    /** @returns {boolean} whether there is an image and a view to show it in */
    get hasContent() {
        return this.#imageWidthPixels > 0 && this.#viewWidthLogicalPixels > 0;
    }

    /** @returns {boolean} whether the whole image is fitted to the view */
    get isFitting() {
        return this.#isFitting;
    }

    /** @returns {number} device pixels per image pixel */
    get zoomFactor() {
        return this.#logicalPixelsPerImagePixel * this.#scaleFactor;
    }

    /** Fits the whole image to the view. */
    fit() {
        this.#isFitting = true;
        this.#update();
    }

    /**
     * Zooms to the given factor, keeping the image point under `anchor` in place.
     * Zooming out as far as the fitted size, or further, fits the image.
     *
     * @param {number} zoomFactor - device pixels per image pixel
     * @param {{left: number, top: number}} [anchor] - a point in the view; its center by default
     */
    zoomTo(zoomFactor, anchor = this.#viewCenter()) {
        if (!this.hasContent) {
            return;
        }
        const anchorInImage = this.#toImagePoint(anchor);
        const newZoomFactor = Math.min(zoomFactor, maximumZoomFactor);
        if (newZoomFactor <= this.#fitScale() * this.#scaleFactor) {
            this.fit();
            return;
        }
        this.#isFitting = false;
        this.#logicalPixelsPerImagePixel = newZoomFactor / this.#scaleFactor;
        this.#centerXPixels = anchorInImage.left - (anchor.left - this.#viewWidthLogicalPixels / 2) / this.#logicalPixelsPerImagePixel;
        this.#centerYPixels = anchorInImage.top - (anchor.top - this.#viewHeightLogicalPixels / 2) / this.#logicalPixelsPerImagePixel;
        this.#update();
    }

    /**
     * Multiplies the zoom factor, for pinch gestures and scrolling.
     *
     * @param {number} multiplier - more than 1 zooms in, less than 1 zooms out
     * @param {{left: number, top: number}} [anchor] - the view point that stays in place
     */
    zoomBy(multiplier, anchor) {
        this.zoomTo(this.zoomFactor * multiplier, anchor);
    }

    /** Zooms in to the next step: 100%, 150%, 200%, 300%… */
    zoomIn() {
        const nextStep = zoomSteps.find(step => step > this.zoomFactor * stepTolerance);
        this.zoomTo(nextStep ?? maximumZoomFactor);
    }

    /** Zooms out to the previous step, or to the fitted size. */
    zoomOut() {
        const previousStep = zoomSteps.findLast(step => step * stepTolerance < this.zoomFactor);
        this.zoomTo(previousStep ?? 0);
    }

    /**
     * Moves the visible part of the image, as when dragging it.
     *
     * @param {number} deltaXLogicalPixels - how far the image moves right
     * @param {number} deltaYLogicalPixels - how far the image moves down
     */
    panBy(deltaXLogicalPixels, deltaYLogicalPixels) {
        if (this.#isFitting) {
            return;
        }
        this.#centerXPixels -= deltaXLogicalPixels / this.#logicalPixelsPerImagePixel;
        this.#centerYPixels -= deltaYLogicalPixels / this.#logicalPixelsPerImagePixel;
        this.#update();
    }

    /**
     * Where the whole image is drawn, possibly reaching past the view's edges.
     *
     * @returns {{left: number, top: number, width: number, height: number}} in logical pixels
     */
    imageRectangle() {
        return this.regionRectangle({
            leftPixels: 0, topPixels: 0, widthPixels: this.#imageWidthPixels, heightPixels: this.#imageHeightPixels,
        });
    }

    /**
     * Where a region of the image is drawn in the view.
     *
     * @param {{leftPixels: number, topPixels: number, widthPixels: number, heightPixels: number}} region - in image pixels
     * @returns {{left: number, top: number, width: number, height: number}} in logical pixels
     */
    regionRectangle(region) {
        const scale = this.#logicalPixelsPerImagePixel;
        return {
            left: this.#viewWidthLogicalPixels / 2 + (region.leftPixels - this.#centerXPixels) * scale,
            top: this.#viewHeightLogicalPixels / 2 + (region.topPixels - this.#centerYPixels) * scale,
            width: region.widthPixels * scale,
            height: region.heightPixels * scale,
        };
    }

    /**
     * The part of the image that is on screen, rounded out to whole pixels.
     *
     * @returns {{leftPixels: number, topPixels: number, widthPixels: number, heightPixels: number}} in image pixels
     */
    visibleRegion() {
        const topLeft = this.#toImagePoint({left: 0, top: 0});
        const bottomRight = this.#toImagePoint({left: this.#viewWidthLogicalPixels, top: this.#viewHeightLogicalPixels});
        const left = clamp(Math.floor(topLeft.left), 0, this.#imageWidthPixels);
        const top = clamp(Math.floor(topLeft.top), 0, this.#imageHeightPixels);
        const right = clamp(Math.ceil(bottomRight.left), 0, this.#imageWidthPixels);
        const bottom = clamp(Math.ceil(bottomRight.top), 0, this.#imageHeightPixels);
        return {leftPixels: left, topPixels: top, widthPixels: right - left, heightPixels: bottom - top};
    }

    /**
     * How many device pixels the visible region covers: the most detail worth rendering.
     *
     * @returns {{widthPixels: number, heightPixels: number}} in device pixels
     */
    visibleRegionDevicePixels() {
        const region = this.visibleRegion();
        return {
            widthPixels: Math.max(1, Math.ceil(region.widthPixels * this.zoomFactor)),
            heightPixels: Math.max(1, Math.ceil(region.heightPixels * this.zoomFactor)),
        };
    }

    #fitScale() {
        const availableWidth = Math.max(1, this.#viewWidthLogicalPixels - 2 * fitMarginLogicalPixels);
        const availableHeight = Math.max(1, this.#viewHeightLogicalPixels - 2 * fitMarginLogicalPixels);
        return Math.min(availableWidth / this.#imageWidthPixels, availableHeight / this.#imageHeightPixels);
    }

    #update() {
        if (!this.hasContent) {
            return;
        }
        if (this.#isFitting) {
            this.#logicalPixelsPerImagePixel = this.#fitScale();
        }
        this.#centerXPixels = this.#clampedCenter(this.#centerXPixels, this.#imageWidthPixels, this.#viewWidthLogicalPixels);
        this.#centerYPixels = this.#clampedCenter(this.#centerYPixels, this.#imageHeightPixels, this.#viewHeightLogicalPixels);
    }

    #clampedCenter(centerPixels, imageLengthPixels, viewLengthLogicalPixels) {
        const halfViewPixels = viewLengthLogicalPixels / 2 / this.#logicalPixelsPerImagePixel;
        if (this.#isFitting || imageLengthPixels <= 2 * halfViewPixels) {
            return imageLengthPixels / 2;
        }
        return clamp(centerPixels, halfViewPixels, imageLengthPixels - halfViewPixels);
    }

    #viewCenter() {
        return {left: this.#viewWidthLogicalPixels / 2, top: this.#viewHeightLogicalPixels / 2};
    }

    #toImagePoint(viewPoint) {
        return {
            left: this.#centerXPixels + (viewPoint.left - this.#viewWidthLogicalPixels / 2) / this.#logicalPixelsPerImagePixel,
            top: this.#centerYPixels + (viewPoint.top - this.#viewHeightLogicalPixels / 2) / this.#logicalPixelsPerImagePixel,
        };
    }
}

function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), maximum);
}
