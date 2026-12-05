/**
 * Return a stable numeric identifier for a Meta.Window or mock window object.
 *
 * @param {object | null | undefined} win Window instance.
 * @returns {number | null} Window ID or null.
 */
export function getWindowId(win) {
    if (!win)
        return null;

    if (typeof win.get_id === 'function')
        return win.get_id();

    if (typeof win.get_stable_sequence === 'function')
        return win.get_stable_sequence();

    return typeof win.id === 'number' ? win.id : null;
}

/**
 * Determine whether a window should be managed by the 2-window horizontal tiler.
 *
 * @param {object | null | undefined} win Meta.Window instance (or test mock).
 * @param {Set<number>} floatingIds Window IDs explicitly marked floating by the user.
 * @param {number} [normalWindowType] Expected Meta.WindowType.NORMAL enum value.
 * @returns {boolean} True when eligible for tiling.
 */
export function isWindowEligible(win, floatingIds, normalWindowType = 0) {
    if (!win)
        return false;

    const id = getWindowId(win);
    if (id === null || floatingIds?.has(id))
        return false;

    if (typeof win.is_override_redirect === 'function' && win.is_override_redirect())
        return false;

    if (typeof win.get_window_type === 'function' && win.get_window_type() !== normalWindowType)
        return false;

    if (typeof win.get_transient_for === 'function' && win.get_transient_for() !== null)
        return false;

    if (typeof win.is_skip_taskbar === 'function' && win.is_skip_taskbar())
        return false;

    if (typeof win.is_on_all_workspaces === 'function' && win.is_on_all_workspaces())
        return false;

    if (win.minimized || win.fullscreen)
        return false;

    const isMaximized = Boolean(
        win.maximized_horizontally ||
        win.maximized_vertically ||
        (typeof win.is_maximized === 'function' && win.is_maximized())
    );

    if (isMaximized) {
        if (win.resizeable === false)
            return false;
    } else {
        if (typeof win.allows_resize === 'function' && !win.allows_resize())
            return false;

        if (typeof win.allows_move === 'function' && !win.allows_move())
            return false;
    }

    return true;
}
