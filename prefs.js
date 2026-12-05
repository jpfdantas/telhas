import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {MAX_WINDOW_GAP, MIN_WINDOW_GAP} from './lib/tiler.js';

const SHORTCUT_SUMMARY = [
    ['Super + Left / H · Right / L', 'Focus left or right window'],
    ['Super + Shift + Left / H · Right / L', 'Swap left and right windows'],
    ['Super + Ctrl + Left / H · Right / L', 'Switch horizontal workspace'],
    ['Super + Ctrl + Shift + Left / H · Right / L', 'Move window to adjacent workspace'],
    ['Super + M', 'Toggle fullscreen monocle (100% ↔ 50/50)'],
    ['Super + Q', 'Close focused window'],
    ['Super + Y', 'Pause or resume auto-tiling'],
    ['Super + G', 'Toggle floating mode for focused window'],
];

class TelhasPreferencesPage extends Adw.PreferencesPage {
    static {
        GObject.registerClass(this);
    }

    /**
     * @param {Gio.Settings} settings Extension GSettings instance.
     */
    constructor(settings) {
        super({
            title: _('General'),
            icon_name: 'focus-windows-symbolic',
        });

        this._settings = settings;

        const behaviorGroup = new Adw.PreferencesGroup({
            title: _('Tiling Behavior'),
            description: _('Minimal 2-window horizontal layout per workspace.'),
        });
        this.add(behaviorGroup);

        const tilingRow = new Adw.SwitchRow({
            title: _('Enable Auto-Tiling'),
            subtitle: _('Automatically tile 1 window full-area or 2 windows side-by-side.'),
        });
        behaviorGroup.add(tilingRow);
        this._settings.bind(
            'tiling-enabled',
            tilingRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const overflowRow = new Adw.SwitchRow({
            title: _('Overflow 3rd Window to Next Workspace'),
            subtitle: _('Keeps at most two tiled windows per workspace using horizontal workspaces.'),
        });
        behaviorGroup.add(overflowRow);
        this._settings.bind(
            'overflow-to-next-workspace',
            overflowRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const indicatorRow = new Adw.SwitchRow({
            title: _('Show Panel Indicator'),
            subtitle: _('Display the Telhas status icon in the top panel.'),
        });
        behaviorGroup.add(indicatorRow);
        this._settings.bind(
            'show-panel-indicator',
            indicatorRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const appearanceGroup = new Adw.PreferencesGroup({
            title: _('Appearance'),
        });
        this.add(appearanceGroup);

        const focusBorderRow = new Adw.SwitchRow({
            title: _('Highlight Focused Window'),
            subtitle: _('Draw a border around the focused window using the system accent color.'),
        });
        appearanceGroup.add(focusBorderRow);
        this._settings.bind(
            'show-focus-border',
            focusBorderRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );

        const gapAdjustment = new Gtk.Adjustment({
            lower: MIN_WINDOW_GAP,
            upper: MAX_WINDOW_GAP,
            step_increment: 2,
            page_increment: 4,
            value: this._settings.get_int('window-gap'),
        });

        const gapRow = new Adw.SpinRow({
            title: _('Window Gap (px)'),
            subtitle: _('Spacing around tiled windows (0 to 32 px).'),
            adjustment: gapAdjustment,
        });
        appearanceGroup.add(gapRow);
        this._settings.bind(
            'window-gap',
            gapRow,
            'value',
            Gio.SettingsBindFlags.DEFAULT
        );

        const shortcutsGroup = new Adw.PreferencesGroup({
            title: _('Keyboard Shortcuts (COSMIC)'),
            description: _('Active automatically while tiling is enabled.'),
        });
        this.add(shortcutsGroup);

        for (const [accel, label] of SHORTCUT_SUMMARY) {
            const row = new Adw.ActionRow({
                title: _(label),
            });
            const badge = new Gtk.Label({
                label: accel,
                valign: Gtk.Align.CENTER,
                css_classes: ['dim-label', 'monospace'],
            });
            row.add_suffix(badge);
            shortcutsGroup.add(row);
        }
    }
}

export default class TelhasPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.add(new TelhasPreferencesPage(settings));
    }
}
