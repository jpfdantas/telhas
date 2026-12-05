import Gio from 'gi://Gio';

export const CONFLICTING_SHORTCUTS = [
    {
        schema: 'org.gnome.mutter.keybindings',
        key: 'toggle-tiled-left',
        remove: ['<Super>Left'],
    },
    {
        schema: 'org.gnome.mutter.keybindings',
        key: 'toggle-tiled-right',
        remove: ['<Super>Right'],
    },
    {
        schema: 'org.gnome.desktop.wm.keybindings',
        key: 'minimize',
        remove: ['<Super>h'],
    },
    {
        schema: 'org.gnome.desktop.wm.keybindings',
        key: 'move-to-monitor-left',
        remove: ['<Super><Shift>Left'],
    },
    {
        schema: 'org.gnome.desktop.wm.keybindings',
        key: 'move-to-monitor-right',
        remove: ['<Super><Shift>Right'],
    },
    {
        schema: 'org.gnome.settings-daemon.plugins.media-keys',
        key: 'screensaver',
        remove: ['<Super>l'],
    },
    {
        schema: 'org.gnome.shell.keybindings',
        key: 'toggle-message-tray',
        remove: ['<Super>m'],
    },
];

function normalizeAccel(accel) {
    return String(accel)
        .trim()
        .toLowerCase()
        .replace(/<ctrl>/g, '<control>')
        .replace(/<primary>/g, '<control>');
}

function parseBackup(raw) {
    if (!raw)
        return {};

    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function defaultLookup(schemaId, schemaSource) {
    if (!schemaSource?.lookup(schemaId, true))
        return null;

    return new Gio.Settings({schema_id: schemaId});
}

/**
 * Backup conflicting GNOME shortcuts per-key and remove colliding accelerators.
 *
 * @param {Gio.Settings} settings Extension GSettings instance storing the backup key.
 * @param {object} [options] Optional test injection hooks.
 * @param {Gio.SettingsSchemaSource} [options.schemaSource] Schema source for lookups.
 * @param {(schemaId: string) => Gio.Settings | null} [options.lookupSettings] Custom settings resolver.
 * @param {Array<{schema: string, key: string, remove: string[]}>} [options.conflicts] Conflict entries.
 */
export function applyConflictOverrides(settings, options = {}) {
    const schemaSource = options.schemaSource ?? Gio.SettingsSchemaSource.get_default();
    const lookupSettings = options.lookupSettings ?? (id => defaultLookup(id, schemaSource));
    const conflicts = options.conflicts ?? CONFLICTING_SHORTCUTS;

    const backup = parseBackup(settings.get_string('backed-up-keybindings'));
    let backupDirty = false;

    for (const entry of conflicts) {
        const targetSettings = lookupSettings(entry.schema);
        if (!targetSettings)
            continue;

        const current = targetSettings.get_strv(entry.key);
        const storageKey = `${entry.schema}::${entry.key}`;
        if (!(storageKey in backup)) {
            backup[storageKey] = [...current];
            backupDirty = true;
        }

        const removeSet = new Set(entry.remove.map(normalizeAccel));
        const filtered = current.filter(accel => !removeSet.has(normalizeAccel(accel)));
        if (filtered.length !== current.length)
            targetSettings.set_strv(entry.key, filtered);
    }

    if (backupDirty)
        settings.set_string('backed-up-keybindings', JSON.stringify(backup));

    Gio.Settings.sync();
}

/**
 * Restore all backed-up GNOME shortcuts and clear the backup state.
 *
 * @param {Gio.Settings} settings Extension GSettings instance storing the backup key.
 * @param {object} [options] Optional test injection hooks.
 * @param {Gio.SettingsSchemaSource} [options.schemaSource] Schema source for lookups.
 * @param {(schemaId: string) => Gio.Settings | null} [options.lookupSettings] Custom settings resolver.
 * @param {Array<{schema: string, key: string, remove: string[]}>} [options.conflicts] Conflict entries.
 * @returns {boolean} True when a backup existed and was restored.
 */
export function restoreConflictOverrides(settings, options = {}) {
    const raw = settings.get_string('backed-up-keybindings');
    if (!raw)
        return false;

    const schemaSource = options.schemaSource ?? Gio.SettingsSchemaSource.get_default();
    const lookupSettings = options.lookupSettings ?? (id => defaultLookup(id, schemaSource));
    const conflicts = options.conflicts ?? CONFLICTING_SHORTCUTS;
    const backup = parseBackup(raw);

    for (const entry of conflicts) {
        const storageKey = `${entry.schema}::${entry.key}`;
        if (!Array.isArray(backup[storageKey]))
            continue;

        const targetSettings = lookupSettings(entry.schema);
        targetSettings?.set_strv(entry.key, backup[storageKey]);
    }

    settings.set_string('backed-up-keybindings', '');
    Gio.Settings.sync();
    return true;
}
