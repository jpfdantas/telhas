import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {TilingCoordinator} from './lib/coordinator.js';
import {FocusBorderOverlay} from './lib/focusBorder.js';
import {KeybindingManager} from './lib/keybindings.js';

class TelhasQuickToggle extends QuickSettings.QuickToggle {
    static {
        GObject.registerClass(this);
    }

    /**
     * @param {Gio.Settings} settings Extension GSettings instance.
     * @param {Gio.Icon} gicon Symbolic icon for Telhas.
     */
    constructor(settings, gicon) {
        super({
            title: _('Telhas'),
            gicon,
            toggleMode: true,
        });

        this._settings = settings;

        this._settings.bind(
            'tiling-enabled',
            this,
            'checked',
            Gio.SettingsBindFlags.DEFAULT
        );

        this._settings.connectObject(
            'changed::tiling-enabled', () => this._syncSubtitle(),
            this
        );

        this._syncSubtitle();
    }

    _syncSubtitle() {
        const enabled = this._settings.get_boolean('tiling-enabled');
        this.subtitle = enabled
            ? _('2-Window Tiling · Active')
            : _('Paused');
    }
}

class TelhasIndicator extends QuickSettings.SystemIndicator {
    static {
        GObject.registerClass(this);
    }

    /**
     * @param {Gio.Settings} settings Extension GSettings instance.
     * @param {string} extensionPath Root directory path of the extension.
     */
    constructor(settings, extensionPath) {
        super();

        const gicon = Gio.icon_new_for_string(`${extensionPath}/icons/telhas-symbolic.svg`);

        this._indicator = this._addIndicator();
        this._indicator.gicon = gicon;

        settings.bind(
            'show-panel-indicator',
            this._indicator,
            'visible',
            Gio.SettingsBindFlags.DEFAULT
        );

        this.quickSettingsItems.push(new TelhasQuickToggle(settings, gicon));
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
}

export default class TelhasExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._focusBorder = new FocusBorderOverlay(this._settings);
        this._coordinator = new TilingCoordinator(
            this._settings,
            () => this._focusBorder?.sync()
        );
        this._keybindings = new KeybindingManager(this._settings, {
            'focus-left': () => this._coordinator?.focusDirection('left'),
            'focus-right': () => this._coordinator?.focusDirection('right'),
            'swap-left': () => this._coordinator?.swapDirection('left'),
            'swap-right': () => this._coordinator?.swapDirection('right'),
            'switch-workspace-left': () => this._coordinator?.switchWorkspace('left'),
            'switch-workspace-right': () => this._coordinator?.switchWorkspace('right'),
            'move-window-workspace-left': () => this._coordinator?.moveFocusedWindowToWorkspace('left'),
            'move-window-workspace-right': () => this._coordinator?.moveFocusedWindowToWorkspace('right'),
            'toggle-monocle': () => this._coordinator?.toggleMonocle(),
            'close-window': () => this._coordinator?.closeFocusedWindow(),
            'toggle-floating': () => this._coordinator?.toggleFloatingFocused(),
            'toggle-tiling': () => {
                const current = this._settings.get_boolean('tiling-enabled');
                this._settings.set_boolean('tiling-enabled', !current);
            },
        });

        this._focusBorder.enable();
        this._coordinator.enable();
        this._keybindings.enable(this._settings.get_boolean('tiling-enabled'));

        this._settings.connectObject(
            'changed::tiling-enabled', () => {
                this._keybindings?.syncTilingState(
                    this._settings.get_boolean('tiling-enabled')
                );
            },
            this
        );

        this._indicator = new TelhasIndicator(this._settings, this.path);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    // GNOME Shell 51 enforces a strictly synchronous disable() method.
    disable() {
        this._settings?.disconnectObject(this);
        this._keybindings?.disable();
        this._keybindings = null;

        this._coordinator?.destroy();
        this._coordinator = null;

        this._focusBorder?.destroy();
        this._focusBorder = null;

        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }
}
