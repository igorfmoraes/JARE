import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {describeLongSide, exportFileName, exportFormats, exportLongSidesPixels} from './export-formats.js';
import {OriginalFileError} from './photo-exporter.js';

Gio._promisify(Gtk.FileDialog.prototype, 'save', 'save_finish');

const dialogWidthPixels = 420;

/**
 * Asks how to export a photo, then where, and exports it. The choices are
 * remembered for next time.
 *
 * The dialog stays open, its button busy, while the engine writes the file,
 * and closes once it is written. Problems are shown inside it.
 *
 * Signals:
 * - `exported` (file): the photo was written to this file.
 */
export const ExportDialog = GObject.registerClass({
    GTypeName: 'JareExportDialog',
    Signals: {exported: {param_types: [Gio.File.$gtype]}},
}, class ExportDialog extends Adw.Dialog {
    #settings;
    #photoExporter;
    #photoFile;
    #toastOverlay = new Adw.ToastOverlay();
    #formatRow;
    #qualityRow;
    #sizeRow;
    #exportButton;

    /**
     * @param {object} dependencies - what the dialog works with
     * @param {Gio.Settings} dependencies.settings - where the choices are remembered
     * @param {import('./photo-exporter.js').PhotoExporter} dependencies.photoExporter - writes the file
     * @param {Gio.File} dependencies.photoFile - the photo to export
     */
    constructor({settings, photoExporter, photoFile}) {
        super({title: _('Export'), contentWidth: dialogWidthPixels});
        this.#settings = settings;
        this.#photoExporter = photoExporter;
        this.#photoFile = photoFile;
        const page = new Adw.PreferencesPage();
        page.add(this.#createOptions());
        this.#toastOverlay.child = page;
        const view = new Adw.ToolbarView({content: this.#toastOverlay});
        view.add_top_bar(new Adw.HeaderBar({titleWidget: new Adw.WindowTitle({title: _('Export'), subtitle: photoFile.get_basename()})}));
        view.add_bottom_bar(this.#createExportButton());
        this.child = view;
        this.defaultWidget = this.#exportButton;
    }

    #createOptions() {
        const group = new Adw.PreferencesGroup();
        this.#formatRow = new Adw.ComboRow({
            title: _('Format'),
            model: Gtk.StringList.new(exportFormats.map(format => format.title)),
            selected: Math.max(0, exportFormats.findIndex(format => format.name === this.#settings.get_string('export-format'))),
        });
        this.#formatRow.connect('notify::selected', () => this.#followFormat());
        this.#qualityRow = Adw.SpinRow.new_with_range(1, 100, 1);
        this.#qualityRow.title = _('Quality');
        this.#settings.bind('export-quality', this.#qualityRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        this.#sizeRow = new Adw.ComboRow({
            title: _('Longest Side'),
            model: Gtk.StringList.new(exportLongSidesPixels.map(describeLongSide)),
            selected: Math.max(0, exportLongSidesPixels.indexOf(this.#settings.get_int('export-long-side-pixels'))),
        });
        this.#sizeRow.connect('notify::selected', () => {
            this.#settings.set_int('export-long-side-pixels', exportLongSidesPixels[this.#sizeRow.selected]);
        });
        group.add(this.#formatRow);
        group.add(this.#qualityRow);
        group.add(this.#sizeRow);
        this.#followFormat();
        return group;
    }

    #createExportButton() {
        this.#exportButton = new Gtk.Button({
            label: _('_Export…'),
            useUnderline: true,
            halign: Gtk.Align.CENTER,
            marginTop: 12,
            marginBottom: 24,
            cssClasses: ['pill', 'suggested-action'],
        });
        this.#exportButton.connect('clicked', () => this.#chooseFileAndExport().catch(logError));
        return this.#exportButton;
    }

    get #format() {
        return exportFormats[this.#formatRow.selected];
    }

    #followFormat() {
        this.#settings.set_string('export-format', this.#format.name);
        this.#qualityRow.sensitive = this.#format.isLossy;
        this.#qualityRow.subtitle = this.#format.isLossy ? _('Higher quality makes larger files') : _('This format keeps every detail');
    }

    async #chooseFileAndExport() {
        const outputFile = await this.#chooseFile();
        if (outputFile === null) {
            return;
        }
        this.#showBusy(true);
        let isExported = false;
        try {
            await this.#photoExporter.export(this.#photoFile, outputFile, {
                formatName: this.#format.name,
                qualityPercent: Math.round(this.#qualityRow.value),
                longSidePixels: exportLongSidesPixels[this.#sizeRow.selected],
            });
            isExported = true;
        } catch (exportError) {
            this.#showExportError(exportError, outputFile);
        }
        this.#showBusy(false);
        if (isExported) {
            this.emit('exported', outputFile);
            this.close();
        }
    }

    async #chooseFile() {
        const fileDialog = new Gtk.FileDialog({
            title: _('Export Image'),
            initialName: exportFileName(this.#photoFile, this.#format),
            initialFolder: this.#photoFile.get_parent(),
            acceptLabel: _('_Export'),
        });
        try {
            return await fileDialog.save(this.get_root(), null);
        } catch (dialogError) {
            if (!dialogError.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED)) {
                logError(dialogError, 'Could not choose where to export');
            }
            return null;
        }
    }

    #showExportError(exportError, outputFile) {
        if (exportError instanceof OriginalFileError) {
            this.#toastOverlay.add_toast(new Adw.Toast({title: _('The original photo is never replaced. Choose another name.')}));
            return;
        }
        logError(exportError, `Could not export ${this.#photoFile.get_uri()}`);
        this.#toastOverlay.add_toast(new Adw.Toast({title: _('Could not save “%s”. Choose another folder and try again.').format(outputFile.get_basename())}));
    }

    #showBusy(isBusy) {
        this.#exportButton.sensitive = !isBusy;
        this.#exportButton.label = isBusy ? _('Exporting…') : _('_Export…');
        this.canClose = !isBusy;
    }
});
