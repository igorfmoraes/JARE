/**
 * The crop shapes offered in the Crop & Rotate panel, in menu order.
 *
 * `widthToHeight` is given in landscape form; the panel's orientation button
 * turns it to portrait. "Free" has no shape, and "Original" takes the image's own.
 *
 * @type {ReadonlyArray<{name: string, title: string, widthToHeight: number|null}>}
 */
export const aspectRatios = Object.freeze([
    {name: 'free', title: _('Free'), widthToHeight: null},
    {name: 'original', title: _('Original'), widthToHeight: null},
    {name: '1:1', title: _('Square'), widthToHeight: 1},
    {name: '5:4', title: '5:4', widthToHeight: 5 / 4},
    {name: '4:3', title: '4:3', widthToHeight: 4 / 3},
    {name: '3:2', title: '3:2', widthToHeight: 3 / 2},
    {name: '16:9', title: '16:9', widthToHeight: 16 / 9},
]);
