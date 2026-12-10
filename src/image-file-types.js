import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

/**
 * The image formats JARE opens. Camera RAW formats all descend from
 * `image/x-dcraw`, which stands for every one of them. Keep in step with
 * `MimeType` in the desktop file, which names the RAW formats one by one.
 */
export const supportedImageMimeTypes = Object.freeze([
    'image/jpeg',
    'image/png',
    'image/tiff',
    'image/webp',
    'image/x-dcraw',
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
    return supportedImageMimeTypes.some(mimeType => Gio.content_type_is_mime_type(contentType, mimeType));
}
