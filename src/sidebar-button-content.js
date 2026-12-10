import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

/**
 * The icon and label inside a sidebar button. When `compact`, as in a narrow
 * window, only the icon shows, centered.
 *
 * Give the button itself an accessible label: a hidden label names nothing.
 */
export const SidebarButtonContent = GObject.registerClass({
    GTypeName: 'JareSidebarButtonContent',
    Properties: {
        compact: GObject.ParamSpec.boolean('compact', null, 'Whether only the icon shows', GObject.ParamFlags.READWRITE, false),
    },
}, class SidebarButtonContent extends Gtk.Box {
    #icon;
    #label;

    /**
     * @param {object} content - what the button shows
     * @param {string} content.iconName - the icon
     * @param {string} content.label - the text beside it
     */
    constructor({iconName, label}) {
        super({orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, halign: Gtk.Align.START});
        this.#icon = new Gtk.Image({iconName});
        this.#label = new Gtk.Label({label, xalign: 0});
        this.append(this.#icon);
        this.append(this.#label);
    }

    /** @returns {boolean} whether only the icon shows */
    get compact() {
        return !this.#label.visible;
    }

    /** @param {boolean} isCompact - true to show only the icon */
    set compact(isCompact) {
        if (isCompact === this.compact) {
            return;
        }
        this.#label.visible = !isCompact;
        this.halign = isCompact ? Gtk.Align.CENTER : Gtk.Align.START;
        this.notify('compact');
    }

    /** @param {string} iconName - the icon to show instead */
    set iconName(iconName) {
        this.#icon.iconName = iconName;
    }

    /** @param {string} label - the text to show instead */
    set label(label) {
        this.#label.label = label;
    }
});
