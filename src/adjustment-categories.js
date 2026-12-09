/**
 * The groups of adjustments, in the order they appear in the sidebar.
 *
 * @type {ReadonlyArray<{name: string, title: string, iconName: string}>}
 */
export const adjustmentCategories = Object.freeze([
    {name: 'crop-and-rotate', title: _('Crop & Rotate'), iconName: 'crop-rotate-symbolic'},
    {name: 'light', title: _('Light'), iconName: 'sun-symbolic'},
    {name: 'color', title: _('Color'), iconName: 'color-symbolic'},
    {name: 'effects', title: _('Effects'), iconName: 'funnel-symbolic'},
    {name: 'detail', title: _('Detail'), iconName: 'sharpness-symbolic'},
]);
