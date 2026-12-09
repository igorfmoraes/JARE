import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

/**
 * The image formats JARE opens. Keep in step with `MimeType` in the desktop file.
 */
export const supportedImageMimeTypes = Object.freeze([
    'image/jpeg',
    'image/png',
    'image/tiff',
    'image/webp',
]);

/**
 * Builds a file chooser filter that shows only supported images.
 *
 * @returns {Gtk.FileFilter} a filter named "Images"
 */
export function createImageFileFilter() {
    return new Gtk.FileFilter({
        name: _('Images'),
        mimeTypes: [...supportedImageMimeTypes],
    });
}

/**
 * Tells from its name whether a file is an image JARE can open, without reading it.
 *
 * @param {Gio.File} file - the file to check
 * @returns {boolean} whether the file looks like a supported image
 */
export function isSupportedImage(file) {
    const [contentType] = Gio.content_type_guess(file.get_basename(), null);
    const mimeType = Gio.content_type_get_mime_type(contentType);
    return supportedImageMimeTypes.includes(mimeType);
}
