import Adw from 'gi://Adw';
import GObject from 'gi://GObject';

export const Window = GObject.registerClass({
    GTypeName: 'JareWindow',
    Template: 'resource:///io/github/igorfmoraes/JARE/window.ui',
}, class Window extends Adw.ApplicationWindow {});
