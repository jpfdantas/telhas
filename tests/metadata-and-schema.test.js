import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

/**
 * Validate metadata.json, compiled GSettings schema and GTK4/Adw availability.
 *
 * @param {{assert: Function, assertEqual: Function}} assertions Assertion helpers.
 * @returns {number} Number of test cases executed.
 */
export function runMetadataAndSchemaTests({assert, assertEqual}) {
    let cases = 0;

    const cwd = GLib.get_current_dir();
    const metadataFile = Gio.File.new_for_path(GLib.build_filenamev([cwd, 'metadata.json']));
    const [ok, bytes] = metadataFile.load_contents(null);
    assert(ok, 'metadata.json must be readable');

    const metadata = JSON.parse(new TextDecoder().decode(bytes));
    assertEqual(metadata.uuid, 'telhas@jpfdantas.dev.br', 'metadata.uuid matches Telhas');
    assertEqual(metadata.name, 'Telhas', 'metadata.name matches Telhas');
    assertEqual(metadata['version-name'], '51.0.0', 'metadata.version-name matches 51.0.0');
    assert(Array.isArray(metadata['shell-version']) && metadata['shell-version'].includes('51'), 'metadata.shell-version must include 51');
    assertEqual(metadata['settings-schema'], 'org.gnome.shell.extensions.telhas', 'metadata.settings-schema matches schema id');
    assertEqual(metadata['gettext-domain'], metadata.uuid, 'metadata.gettext-domain matches uuid');

    const iconFile = Gio.File.new_for_path(GLib.build_filenamev([cwd, 'icons', 'telhas-symbolic.svg']));
    assert(iconFile.query_exists(null), 'icons/telhas-symbolic.svg must exist');
    const licenseFile = Gio.File.new_for_path(GLib.build_filenamev([cwd, 'LICENSE']));
    assert(licenseFile.query_exists(null), 'LICENSE must exist');
    cases += 1;

    const schemaDir = GLib.getenv('GSETTINGS_SCHEMA_DIR') || GLib.build_filenamev([cwd, 'schemas']);
    const schemaSource = Gio.SettingsSchemaSource.new_from_directory(schemaDir, null, false);
    const schema = schemaSource.lookup(metadata['settings-schema'], true);
    assert(schema !== null, `Compiled GSettings schema not found in ${schemaDir}`);

    const settings = new Gio.Settings({settings_schema: schema});
    assertEqual(settings.get_boolean('tiling-enabled'), true, 'tiling-enabled default is true');
    assertEqual(settings.get_boolean('show-panel-indicator'), true, 'show-panel-indicator default is true');
    assertEqual(settings.get_boolean('show-focus-border'), true, 'show-focus-border default is true');
    assertEqual(settings.get_boolean('overflow-to-next-workspace'), true, 'overflow-to-next-workspace default is true');
    assertEqual(settings.get_int('window-gap'), 6, 'window-gap default is 6');
    assertEqual(JSON.stringify(settings.get_strv('focus-left')), '["<Super>Left","<Super>h"]', 'focus-left COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('focus-right')), '["<Super>Right","<Super>l"]', 'focus-right COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('swap-left')), '["<Super><Shift>Left","<Super><Shift>h"]', 'swap-left COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('swap-right')), '["<Super><Shift>Right","<Super><Shift>l"]', 'swap-right COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('switch-workspace-left')), '["<Super><Control>Left","<Super><Control>h"]', 'switch-workspace-left COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('switch-workspace-right')), '["<Super><Control>Right","<Super><Control>l"]', 'switch-workspace-right COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('move-window-workspace-left')), '["<Super><Control><Shift>Left","<Super><Control><Shift>h"]', 'move-window-workspace-left COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('move-window-workspace-right')), '["<Super><Control><Shift>Right","<Super><Control><Shift>l"]', 'move-window-workspace-right COSMIC shortcut');
    assertEqual(JSON.stringify(settings.get_strv('toggle-monocle')), '["<Super>m"]', 'toggle-monocle default shortcut');
    assertEqual(JSON.stringify(settings.get_strv('close-window')), '["<Super>q"]', 'close-window default shortcut');
    cases += 1;

    assert(Gtk.get_major_version() >= 4, 'GTK 4 must be available');
    assert(Adw.get_major_version() >= 1, 'Libadwaita 1.x must be available');
    cases += 1;

    return cases;
}
