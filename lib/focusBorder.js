import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {computeFocusBorderRect} from './tiler.js';

const FOCUS_BORDER_OUTSET_PX = 3;

/**
 * Renders a non-reactive accent-colored border around the currently focused window.
 */
export class FocusBorderOverlay {
    /**
     * @param {import('gi://Gio').default.Settings} settings Telhas GSettings instance.
     */
    constructor(settings) {
        this._settings = settings;
        this._focusedWindow = null;
        this._destroyed = false;
        this._border = new St.Widget({
            style_class: 'telhas-focus-border',
            reactive: false,
            can_focus: false,
            visible: false,
        });
        global.window_group.add_child(this._border);
    }

    /**
     * Start tracking focus, overview, workspace, and setting changes.
     */
    enable() {
        global.display.connectObject(
            'notify::focus-window', () => this.sync(),
            'workareas-changed', () => this.sync(),
            this
        );

        global.workspace_manager.connectObject(
            'active-workspace-changed', () => this.sync(),
            this
        );

        Main.overview.connectObject(
            'showing', () => this._hide(),
            'hiding', () => this.sync(),
            this
        );

        this._settings.connectObject(
            'changed::show-focus-border', () => this.sync(),
            'changed::tiling-enabled', () => this.sync(),
            'changed::window-gap', () => this.sync(),
            this
        );

        this.sync();
    }

    /**
     * Update focus border visibility, geometry, and Z-order around the active window.
     */
    sync() {
        if (this._destroyed || !this._border)
            return;

        if (Main.overview.visible ||
            !this._settings.get_boolean('show-focus-border') ||
            !this._settings.get_boolean('tiling-enabled')) {
            this._setFocusedWindow(null);
            this._hide();
            return;
        }

        const win = global.display.get_focus_window();
        if (!this._isHighlightable(win)) {
            this._setFocusedWindow(null);
            this._hide();
            return;
        }

        this._setFocusedWindow(win);

        const ws = win.get_workspace() ?? global.workspace_manager.get_active_workspace();
        const monIdx = win.get_monitor();
        const workArea = ws && monIdx >= 0 ? ws.get_work_area_for_monitor(monIdx) : null;
        const rect = computeFocusBorderRect({
            frameRect: win.get_frame_rect(),
            workArea,
            outset: FOCUS_BORDER_OUTSET_PX,
        });

        if (!rect) {
            this._hide();
            return;
        }

        this._border.set_position(rect.x, rect.y);
        this._border.set_size(rect.width, rect.height);

        const actor = win.get_compositor_private?.();
        if (actor && actor.get_parent() === global.window_group)
            global.window_group.set_child_above_sibling(this._border, actor);

        this._border.visible = true;
    }

    /**
     * Synchronously disconnect signals and destroy the overlay actor.
     */
    destroy() {
        this._destroyed = true;
        this._setFocusedWindow(null);

        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        Main.overview.disconnectObject(this);
        this._settings.disconnectObject(this);

        this._border?.destroy();
        this._border = null;
    }

    _isHighlightable(win) {
        if (!win)
            return false;

        if (win.is_override_redirect() ||
            win.get_window_type() !== Meta.WindowType.NORMAL ||
            win.get_transient_for() !== null ||
            win.minimized ||
            win.fullscreen)
            return false;

        const activeWs = global.workspace_manager.get_active_workspace();
        if (activeWs && !win.located_on_workspace(activeWs))
            return false;

        return true;
    }

    _setFocusedWindow(win) {
        if (this._focusedWindow === win)
            return;

        this._focusedWindow?.disconnectObject(this);
        this._focusedWindow = win;

        if (!win)
            return;

        win.connectObject(
            'position-changed', () => this.sync(),
            'size-changed', () => this.sync(),
            'notify::minimized', () => this.sync(),
            'notify::fullscreen', () => this.sync(),
            'workspace-changed', () => this.sync(),
            'unmanaged', () => {
                this._setFocusedWindow(null);
                this._hide();
            },
            this
        );
    }

    _hide() {
        if (this._border)
            this._border.visible = false;
    }
}
