/**
 * The file formats offered by the Export dialog, in menu order. `name` is the
 * engine's `format` and the value of the `export-format` setting.
 *
 * Only JPEG is lossy; the WebP encoder has no lossy mode, so WebP is offered as
 * lossless. TIFF keeps 16 bits per channel, the others 8, which the title says
 * because it makes TIFF files twice as large.
 *
 * @type {ReadonlyArray<{name: string, title: string, extension: string, isLossy: boolean}>}
 */
export const exportFormats = Object.freeze([
    {name: 'jpeg', title: 'JPEG', extension: 'jpg', isLossy: true},
    {name: 'png', title: 'PNG', extension: 'png', isLossy: false},
    {name: 'tiff', title: _('TIFF (16-bit)'), extension: 'tif', isLossy: false},
    {name: 'webp', title: _('WebP (Lossless)'), extension: 'webp', isLossy: false},
]);

/**
 * The sizes offered by the Export dialog, as the longest the longer side may
 * be; 0 is the full size. The value of the `export-long-side-pixels` setting.
 *
 * @type {ReadonlyArray<number>}
 */
export const exportLongSidesPixels = Object.freeze([0, 3840, 2048, 1080]);

/**
 * @param {number} longSidePixels - one of `exportLongSidesPixels`
 * @returns {string} how the size is offered in the dialog
 */
export function describeLongSide(longSidePixels) {
    return longSidePixels === 0 ? _('Full Size') : _('%d px').format(longSidePixels);
}

/**
 * The name offered for an exported photo: the photo's own name marked as
 * edited, so the export never suggests replacing the original.
 *
 * @param {Gio.File} photoFile - the photo being exported
 * @param {{extension: string}} format - one of `exportFormats`
 * @returns {string} a file name such as `beach-edited.jpg`
 */
export function exportFileName(photoFile, format) {
    const name = photoFile.get_basename();
    const extensionStart = name.lastIndexOf('.');
    const stem = extensionStart > 0 ? name.slice(0, extensionStart) : name;
    return `${stem}-edited.${format.extension}`;
}
