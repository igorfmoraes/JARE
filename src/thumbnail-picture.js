import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';

const cornerRadiusPixels = 6;
const outlineOpacity = 0.12;

/**
 * A picture of a photo, as large as fits its square, with rounded corners and
 * a faint outline, so light photos still stand apart from the background.
 *
 * Unlike `Gtk.Picture`, the corners round the photo itself rather than the
 * square around it, whatever the photo's shape.
 */
export const ThumbnailPicture = GObject.registerClass({
    GTypeName: 'JareThumbnailPicture',
    CssName: 'thumbnail-picture',
}, class ThumbnailPicture extends Gtk.Widget {
    #texture = null;

    /** @returns {Gdk.Texture|null} the picture shown, or null for none */
    get texture() {
        return this.#texture;
    }

    /** @param {Gdk.Texture|null} texture - the picture to show, or null for none */
    set texture(texture) {
        this.#texture = texture;
        this.queue_draw();
    }

    vfunc_snapshot(snapshot) {
        if (this.#texture === null) {
            return;
        }
        const outline = new Gsk.RoundedRect().init_from_rect(this.#fittedBounds(), cornerRadiusPixels);
        snapshot.push_rounded_clip(outline);
        snapshot.append_scaled_texture(this.#texture, Gsk.ScalingFilter.TRILINEAR, outline.bounds);
        snapshot.pop();
        const color = this.get_color();
        color.alpha = outlineOpacity;
        snapshot.append_border(outline, [1, 1, 1, 1], [color, color, color, color]);
    }

    #fittedBounds() {
        const [width, height] = [this.get_width(), this.get_height()];
        const [textureWidth, textureHeight] = [this.#texture.get_width(), this.#texture.get_height()];
        const scale = Math.min(width / textureWidth, height / textureHeight);
        const [fittedWidth, fittedHeight] = [Math.round(textureWidth * scale), Math.round(textureHeight * scale)];
        const [left, top] = [Math.round((width - fittedWidth) / 2), Math.round((height - fittedHeight) / 2)];
        return new Graphene.Rect().init(left, top, fittedWidth, fittedHeight);
    }
});
