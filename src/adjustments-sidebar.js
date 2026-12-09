import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {adjustmentCategories} from './adjustment-categories.js';

const panelWidthLogicalPixels = 220;
const categoryListWidthLogicalPixels = 200;
const noCategory = '';

/**
 * The right-hand side of the editor: one button per adjustment category and,
 * to their left, the panel of the selected category, which slides in when a
 * category is picked and slides away when it is picked again.
 *
 * The selection is the stateful action `adjustments.show`, whose state is the
 * name of the open category, or an empty string when none is.
 */
export const AdjustmentsSidebar = GObject.registerClass({
    GTypeName: 'JareAdjustmentsSidebar',
}, class AdjustmentsSidebar extends Gtk.Box {
    #panels = new Gtk.Stack({transitionType: Gtk.StackTransitionType.CROSSFADE, widthRequest: panelWidthLogicalPixels});
    #panelRevealer = new Gtk.Revealer({transitionType: Gtk.RevealerTransitionType.SLIDE_LEFT});
    #showAction;

    constructor(properties = {}) {
        super({orientation: Gtk.Orientation.HORIZONTAL, ...properties});
        this.#panelRevealer.child = this.#panelsWithSeparator();
        this.append(this.#panelRevealer);
        this.append(this.#createCategoryList());
        this.#addShowAction();
    }

    /** @returns {string} the name of the open category, or an empty string */
    get openCategory() {
        return this.#showAction.state.unpack();
    }

    /**
     * Opens the panel of a category, or closes the panel.
     *
     * @param {string} categoryName - a name from `adjustmentCategories`, or an empty string to close
     */
    openCategoryPanel(categoryName) {
        this.#showAction.change_state(new GLib.Variant('s', categoryName));
    }

    #panelsWithSeparator() {
        for (const category of adjustmentCategories) {
            this.#panels.add_named(this.#createPanel(category), category.name);
        }
        const box = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL});
        box.append(this.#panels);
        box.append(new Gtk.Separator({orientation: Gtk.Orientation.VERTICAL}));
        return box;
    }

    #createPanel(category) {
        return new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            accessibleRole: Gtk.AccessibleRole.GROUP,
            name: `${category.name}-panel`,
        });
    }

    #createCategoryList() {
        const categoryList = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            widthRequest: categoryListWidthLogicalPixels,
            marginTop: 8,
            marginBottom: 8,
            marginStart: 8,
            marginEnd: 8,
            cssClasses: ['category-list'],
        });
        for (const category of adjustmentCategories) {
            categoryList.append(this.#createCategoryButton(category));
        }
        return categoryList;
    }

    #createCategoryButton(category) {
        return new Gtk.ToggleButton({
            actionName: 'adjustments.show',
            actionTarget: new GLib.Variant('s', category.name),
            child: new Adw.ButtonContent({
                iconName: category.iconName,
                label: category.title,
                halign: Gtk.Align.START,
            }),
            cssClasses: ['flat'],
        });
    }

    #addShowAction() {
        this.#showAction = new Gio.SimpleAction({
            name: 'show',
            parameterType: new GLib.VariantType('s'),
            state: new GLib.Variant('s', noCategory),
        });
        this.#showAction.connect('activate', (_action, categoryName) => this.#toggleCategory(categoryName.unpack()));
        this.#showAction.connect('change-state', (action, state) => {
            action.set_state(state);
            this.#showPanel(state.unpack());
        });
        const actionGroup = new Gio.SimpleActionGroup();
        actionGroup.add_action(this.#showAction);
        this.insert_action_group('adjustments', actionGroup);
    }

    #toggleCategory(categoryName) {
        this.openCategoryPanel(this.openCategory === categoryName ? noCategory : categoryName);
    }

    #showPanel(categoryName) {
        this.#panelRevealer.revealChild = categoryName !== noCategory;
        if (categoryName !== noCategory) {
            this.#panels.visibleChildName = categoryName;
        }
    }
});
