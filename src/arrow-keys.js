import Gdk from 'gi://Gdk';

/**
 * @param {number} keyValue - a key, from `Gdk.KEY_*`
 * @returns {{horizontal: number, vertical: number}|null} the way an arrow key
 *   points, or null for any other key
 */
export function arrowDirection(keyValue) {
    switch (keyValue) {
    case Gdk.KEY_Left: case Gdk.KEY_KP_Left: return {horizontal: -1, vertical: 0};
    case Gdk.KEY_Right: case Gdk.KEY_KP_Right: return {horizontal: 1, vertical: 0};
    case Gdk.KEY_Up: case Gdk.KEY_KP_Up: return {horizontal: 0, vertical: -1};
    case Gdk.KEY_Down: case Gdk.KEY_KP_Down: return {horizontal: 0, vertical: 1};
    default: return null;
    }
}
