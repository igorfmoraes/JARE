import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {adjustmentCategories} from './adjustment-categories.js';
import {adjustmentPanels} from './adjustment-definitions.js';
import {AdjustmentRow} from './adjustment-row.js';
import {CropRotatePanel} from './crop-rotate-panel.js';
import {ShowOriginalButton} from './show-original-button.js';
import {SidebarButtonContent} from './sidebar-button-content.js';

const panelWidthLogicalPixels = 240;
const categoryListWidthLogicalPixels = 200;
const noCategory = '';

/**
 * The right-hand side of the editor: one button per adjustment category and,
 * to their left, the panel of the selected category, which slides in when a
 * category is picked and slides away when it is picked again.
 *
 * The selection is the stateful action `adjustments.show`, whose state is the
 * name of the open category, or an empty string when none is.
 *
 * Panels are built from `adjustmentPanels`: one slider per adjustment, in
 * sections separated by lines. Crop & Rotate has its own controls instead.
 *
 * Below the categories, a button compares the photo with its original.
 */
export const AdjustmentsSidebar = GObject.registerClass({
    GTypeName: 'JareAdjustmentsSidebar',
    Properties: {
        'open-category': GObject.ParamSpec.string(
            'open-category', null, 'The name of the open category, or an empty string',
            GObject.ParamFlags.READABLE, ''),
        'compact': GObject.ParamSpec.boolean(
            'compact', null, 'Whether the categories show only their icons, for narrow windows',
            GObject.ParamFlags.READWRITE, false),
    },
}, class AdjustmentsSidebar extends Gtk.Box {
    #panels = new Gtk.Stack({transitionType: Gtk.StackTransitionType.CROSSFADE, widthRequest: panelWidthLogicalPixels});
    #panelRevealer = new Gtk.Revealer({transitionType: Gtk.RevealerTransitionType.SLIDE_LEFT});
    #adjustmentValues;
    #imageGeometry;
    #showAction;
    #categoryList;
    #categoryButtons = [];
    #showOriginalButton = new ShowOriginalButton();
    #isCompact = false;

    /**
     * @param {object} properties - the box's GObject properties, plus:
     * @param {import('./adjustment-values.js').AdjustmentValues} properties.adjustmentValues - the
     *   values the sliders show and change
     * @param {import('./image-geometry.js').ImageGeometry} properties.imageGeometry - the flips,
     *   turns and crop the Crop & Rotate panel shows and changes
     */
    constructor({adjustmentValues, imageGeometry, ...properties}) {
        super({orientation: Gtk.Orientation.HORIZONTAL, hexpand: false, ...properties});
        this.#adjustmentValues = adjustmentValues;
        this.#imageGeometry = imageGeometry;
        this.#panelRevealer.child = this.#panelsWithSeparator();
        this.append(this.#panelRevealer);
        this.append(this.#createCategoryList());
        this.#addShowAction();
    }

    /** @returns {boolean} whether the categories show only their icons */
    get compact() {
        return this.#isCompact;
    }

    /** @param {boolean} isCompact - true to show only icons, with the names in tooltips */
    set compact(isCompact) {
        if (isCompact === this.#isCompact) {
            return;
        }
        this.#isCompact = isCompact;
        this.#categoryList.widthRequest = isCompact ? -1 : categoryListWidthLogicalPixels;
        for (const {button, title} of this.#categoryButtons) {
            button.child.compact = isCompact;
            button.tooltipText = isCompact ? title : null;
        }
        this.#showOriginalButton.compact = isCompact;
        this.notify('compact');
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
        const panel = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            marginTop: 12,
            marginBottom: 12,
            marginStart: 12,
            marginEnd: 12,
            accessibleRole: Gtk.AccessibleRole.GROUP,
        });
        panel.update_property([Gtk.AccessibleProperty.LABEL], [category.title]);
        if (category.name === 'crop-and-rotate') {
            panel.append(new CropRotatePanel({imageGeometry: this.#imageGeometry, adjustmentValues: this.#adjustmentValues}));
            return new Gtk.ScrolledWindow({hscrollbarPolicy: Gtk.PolicyType.NEVER, child: panel});
        }
        const sections = adjustmentPanels[category.name] ?? [];
        sections.forEach((section, index) => {
            if (index > 0) {
                panel.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
            }
            panel.append(this.#createSection(section));
        });
        return new Gtk.ScrolledWindow({hscrollbarPolicy: Gtk.PolicyType.NEVER, child: panel});
    }

    #createSection(section) {
        const sectionBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            accessibleRole: section.title === null ? Gtk.AccessibleRole.GENERIC : Gtk.AccessibleRole.GROUP,
        });
        if (section.title !== null) {
            sectionBox.update_property([Gtk.AccessibleProperty.LABEL], [section.title]);
            sectionBox.append(new Gtk.Label({label: section.title, xalign: 0, cssClasses: ['heading']}));
        }
        for (const definition of section.adjustments) {
            sectionBox.append(new AdjustmentRow({definition, adjustmentValues: this.#adjustmentValues}));
        }
        return sectionBox;
    }

    #createCategoryList() {
        const categoryList = this.#categoryList = new Gtk.Box({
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
        categoryList.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL, valign: Gtk.Align.END, vexpand: true}));
        categoryList.append(this.#showOriginalButton);
        return categoryList;
    }

    #createCategoryButton(category) {
        const button = new Gtk.ToggleButton({
            actionName: 'adjustments.show',
            actionTarget: new GLib.Variant('s', category.name),
            child: new SidebarButtonContent({iconName: category.iconName, label: category.title}),
            cssClasses: ['flat'],
        });
        button.update_property([Gtk.AccessibleProperty.LABEL], [category.title]);
        this.#categoryButtons.push({button, title: category.title});
        return button;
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
        this.notify('open-category');
    }
});
