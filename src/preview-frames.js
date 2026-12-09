import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/**
 * A private temporary directory where the engine writes preview frames, and
 * the conversion of those frames into textures.
 *
 * Each frame gets a new file, so the engine never overwrites pixels that are
 * still being read. A frame file is deleted as soon as it becomes a texture:
 * the texture keeps the memory mapping alive on its own. Inside Flatpak the
 * directory lives in memory, so frames never touch the disk.
 */
export class PreviewFrames {
    #directoryPath;
    #nextFrameNumber = 1;

    constructor() {
        this.#directoryPath = GLib.Dir.make_tmp('jare-previews-XXXXXX');
    }

    /**
     * Picks a file name for the engine to write the next frame to.
     *
     * @returns {string} an absolute path to a file that does not exist yet
     */
    nextFramePath() {
        const framePath = GLib.build_filenamev([this.#directoryPath, `frame-${this.#nextFrameNumber}.rgba`]);
        this.#nextFrameNumber++;
        return framePath;
    }

    /**
     * Turns a frame the engine has written into a texture, then deletes the file.
     *
     * @param {string} framePath - the path given to the engine
     * @param {object} frame - the engine's `preview_rendered` result
     * @param {number} frame.width_pixels - the frame width
     * @param {number} frame.height_pixels - the frame height
     * @param {number} frame.stride_bytes - the distance between the starts of two rows
     * @returns {Gdk.Texture} the frame, as 8-bit RGBA with straight alpha
     */
    takeTexture(framePath, frame) {
        const pixels = GLib.MappedFile.new(framePath, false).get_bytes();
        GLib.unlink(framePath);
        return Gdk.MemoryTexture.new(
            frame.width_pixels,
            frame.height_pixels,
            Gdk.MemoryFormat.R8G8B8A8,
            pixels,
            frame.stride_bytes);
    }

    /**
     * Deletes the directory and any frame left in it. Call once, when quitting.
     */
    remove() {
        const directory = Gio.File.new_for_path(this.#directoryPath);
        const leftoverFrames = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (const frameInformation of leftoverFrames) {
            directory.get_child(frameInformation.get_name()).delete(null);
        }
        directory.delete(null);
    }
}
