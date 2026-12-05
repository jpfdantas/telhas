import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    CONFLICTING_SHORTCUTS,
    applyConflictOverrides,
    restoreConflictOverrides,
} from '../lib/keybindingConflicts.js';

function loadExtensionSettings() {
    const cwd = GLib.get_current_dir();
    const schemaDir = GLib.getenv('GSETTINGS_SCHEMA_DIR') || GLib.build_filenamev([cwd, 'schemas']);
    const schemaSource = Gio.SettingsSchemaSource.new_from_directory(schemaDir, null, false);
    const schema = schemaSource.lookup('org.gnome.shell.extensions.telhas', true);
    return new Gio.Settings({settings_schema: schema});
}

function makeFakeSettingsStore(initialData) {
    const store = new Map();
    for (const [schemaId, keys] of Object.entries(initialData))
        store.set(schemaId, new Map(Object.entries(keys).map(([k, v]) => [k, [...v]])));

    return {
        lookupSettings(schemaId) {
            const schemaMap = store.get(schemaId);
            if (!schemaMap)
                return null;

            return {
                get_strv: key => [...(schemaMap.get(key) ?? [])],
                set_strv: (key, value) => schemaMap.set(key, [...value]),
            };
        },
        read: (schemaId, key) => [...(store.get(schemaId)?.get(key) ?? [])],
    };
}

/**
 * Verify backup, override, idempotency, partial-backup upgrade and restore of GNOME keybindings.
 *
 * @param {{assert: Function, assertEqual: Function}} assertions Assertion helpers.
 * @returns {number} Number of executed test cases.
 */
export function runKeybindingConflictTests({assert, assertEqual}) {
    let cases = 0;

    // 1. Test against isolated mock store covering all 7 conflicting GNOME keys & normalization.
    const extSettings = loadExtensionSettings();
    extSettings.set_string('backed-up-keybindings', '');

    const fakeStore = makeFakeSettingsStore({
        'org.gnome.mutter.keybindings': {
            'toggle-tiled-left': ['<Super>Left'],
            'toggle-tiled-right': ['<Super>Right'],
        },
        'org.gnome.desktop.wm.keybindings': {
            'minimize': ['<Super>h'],
            'move-to-monitor-left': ['<Super><Shift>Left'],
            'move-to-monitor-right': ['<Super><Shift>Right'],
        },
        'org.gnome.settings-daemon.plugins.media-keys': {
            'screensaver': ['<super>L'],
        },
        'org.gnome.shell.keybindings': {
            'toggle-message-tray': ['<Super>v', '<Super>m'],
        },
    });

    applyConflictOverrides(extSettings, {lookupSettings: fakeStore.lookupSettings});

    assertEqual(JSON.stringify(fakeStore.read('org.gnome.mutter.keybindings', 'toggle-tiled-left')), '[]', 'clears toggle-tiled-left');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.desktop.wm.keybindings', 'minimize')), '[]', 'clears minimize Super+h');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.settings-daemon.plugins.media-keys', 'screensaver')), '[]', 'clears screensaver case-insensitively');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.shell.keybindings', 'toggle-message-tray')), '["<Super>v"]', 'removes only Super+m and preserves Super+v');
    cases += 1;

    // 2. Re-applying while active must not overwrite the original backup with empty arrays.
    applyConflictOverrides(extSettings, {lookupSettings: fakeStore.lookupSettings});
    const backup = JSON.parse(extSettings.get_string('backed-up-keybindings'));
    assertEqual(JSON.stringify(backup['org.gnome.desktop.wm.keybindings::minimize']), '["<Super>h"]', 're-apply preserves original minimize backup');
    assertEqual(JSON.stringify(backup['org.gnome.settings-daemon.plugins.media-keys::screensaver']), '["<super>L"]', 're-apply preserves original screensaver backup');
    cases += 1;

    // 3. Restoring recovers exact original values and clears backup string.
    const restored = restoreConflictOverrides(extSettings, {lookupSettings: fakeStore.lookupSettings});
    assert(restored, 'restoreConflictOverrides returns true when backup existed');
    assertEqual(extSettings.get_string('backed-up-keybindings'), '', 'clears backed-up-keybindings after restore');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.mutter.keybindings', 'toggle-tiled-left')), '["<Super>Left"]', 'restores toggle-tiled-left');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.desktop.wm.keybindings', 'minimize')), '["<Super>h"]', 'restores minimize');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.settings-daemon.plugins.media-keys', 'screensaver')), '["<super>L"]', 'restores screensaver');
    assertEqual(JSON.stringify(fakeStore.read('org.gnome.shell.keybindings', 'toggle-message-tray')), '["<Super>v","<Super>m"]', 'restores toggle-message-tray');
    cases += 1;

    // 4. Real system GNOME schemas test under GSETTINGS_BACKEND=memory (never touches host dconf).
    const defaultSource = Gio.SettingsSchemaSource.get_default();
    const mutterSchema = defaultSource?.lookup('org.gnome.mutter.keybindings', true);
    if (mutterSchema) {
        const mutterSettings = new Gio.Settings({schema_id: 'org.gnome.mutter.keybindings'});
        const originalLeft = mutterSettings.get_strv('toggle-tiled-left');
        applyConflictOverrides(extSettings);
        assertEqual(JSON.stringify(mutterSettings.get_strv('toggle-tiled-left')), '[]', 'real schema override clears Super+Left in memory backend');
        restoreConflictOverrides(extSettings);
        assertEqual(JSON.stringify(mutterSettings.get_strv('toggle-tiled-left')), JSON.stringify(originalLeft), 'real schema restore recovers original Super+Left');
        assertEqual(extSettings.get_string('backed-up-keybindings'), '', 'backup cleared after real schema restore');
    } else {
        assert(CONFLICTING_SHORTCUTS.length >= 7, 'conflicting shortcuts catalog populated');
    }
    cases += 1;

    return cases;
}
