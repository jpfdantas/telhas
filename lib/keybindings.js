import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {applyConflictOverrides, restoreConflictOverrides} from './keybindingConflicts.js';

const TILING_ACTION_KEYS = [
    'focus-left',
    'focus-right',
    'swap-left',
    'swap-right',
    'switch-workspace-left',
    'switch-workspace-right',
    'move-window-workspace-left',
    'move-window-workspace-right',
    'toggle-monocle',
    'close-window',
    'toggle-floating',
];

const ALWAYS_ON_ACTION_KEYS = [
    'toggle-tiling',
];

const EXTERNAL_UNGRAB_DELAY_MS = 120;

/**
 * Manage Telhas keybindings and reversible overrides of conflicting GNOME shortcuts.
 */
export class KeybindingManager {
    /**
     * @param {import('gi://Gio').default.Settings} settings Telhas GSettings instance.
     * @param {Record<string, Function>} handlers Map from schema key name to action handler.
     */
    constructor(settings, handlers) {
        this._settings = settings;
        this._handlers = handlers;
        this._registeredKeys = new Set();
        this._registerTimerId = null;
    }

    /**
     * Register the global toggle-tiling shortcut and, if active, all tiling shortcuts.
     *
     * @param {boolean} tilingEnabled Whether tiling actions should be bound now.
     */
    enable(tilingEnabled) {
        this._registerKeys(ALWAYS_ON_ACTION_KEYS);
        this.syncTilingState(tilingEnabled);
    }

    /**
     * Bind or unbind tiling shortcuts and apply/restore GNOME overrides accordingly.
     *
     * @param {boolean} tilingEnabled Whether tiling is active.
     */
    syncTilingState(tilingEnabled) {
        this._cancelPendingRegistration();

        if (tilingEnabled) {
            applyConflictOverrides(this._settings);
            // Allow external daemons (e.g., gsd-media-keys for Super+L) to ungrab before binding.
            this._registerTimerId = GLib.timeout_add_once(
                GLib.PRIORITY_DEFAULT,
                EXTERNAL_UNGRAB_DELAY_MS,
                () => {
                    this._registerTimerId = null;
                    this._registerKeys(TILING_ACTION_KEYS);
                }
            );
        } else {
            this._unregisterKeys(TILING_ACTION_KEYS);
            restoreConflictOverrides(this._settings);
        }
    }

    /**
     * Unregister all shortcuts and restore any backed-up GNOME keybindings synchronously.
     */
    disable() {
        this._cancelPendingRegistration();
        this._unregisterKeys([...ALWAYS_ON_ACTION_KEYS, ...TILING_ACTION_KEYS]);
        restoreConflictOverrides(this._settings);
    }

    _cancelPendingRegistration() {
        if (this._registerTimerId !== null) {
            GLib.source_remove(this._registerTimerId);
            this._registerTimerId = null;
        }
    }

    _registerKeys(keys) {
        for (const key of keys) {
            if (this._registeredKeys.has(key))
                continue;

            const handler = this._handlers[key];
            if (typeof handler !== 'function')
                continue;

            Main.wm.addKeybinding(
                key,
                this._settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL,
                handler
            );
            this._registeredKeys.add(key);
        }
    }

    _unregisterKeys(keys) {
        for (const key of keys) {
            if (!this._registeredKeys.has(key))
                continue;

            Main.wm.removeKeybinding(key);
            this._registeredKeys.delete(key);
        }
    }
}
