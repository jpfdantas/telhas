import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import {
    MAX_WINDOWS_PER_WORKSPACE,
    cascadeWorkspaceOverflow,
    computeBookRects,
    reconcileWorkspaceSlots,
    resolveCrossWorkspaceFocusTarget,
    resolveDirectionalSwap,
    resolveInsertAnchor,
    shouldSwapOnDragEnd,
    swapSlots,
} from './tiler.js';
import {getWindowId, isWindowEligible} from './windowFilter.js';

const MOVE_GRAB_OPS = new Set([
    Meta.GrabOp.MOVING,
    Meta.GrabOp.MOVING_UNCONSTRAINED,
    Meta.GrabOp.KEYBOARD_MOVING,
]);

/**
 * Coordinates Mutter 51 window/workspace events and applies the 2-window book layout.
 */
export class TilingCoordinator {
    /**
     * @param {import('gi://Gio').default.Settings} settings Telhas GSettings instance.
     * @param {() => void} [onLayoutApplied] Optional hook called after layout updates.
     */
    constructor(settings, onLayoutApplied = null) {
        this._settings = settings;
        this._onLayoutApplied = onLayoutApplied;
        this._slots = new Map();
        this._monocle = new Map();
        this._floatingIds = new Set();
        this._lastFocusedByKey = new Map();
        this._pendingInsertAnchors = new Map();
        this._trackedWindows = new Map();
        this._trackedActors = new Map();
        this._trackedWorkspaces = new Set();
        this._laterId = null;
        this._isApplyingLayout = false;
        this._destroyed = false;
    }

    /**
     * Start tracking workspaces, windows, and layout signals.
     */
    enable() {
        global.display.connectObject(
            'window-created', (_display, win) => this._trackWindow(win, {isNew: true}),
            'notify::focus-window', () => this._onFocusWindowChanged(),
            'grab-op-end', (_display, win, op) => this._onGrabOpEnd(win, op),
            'workareas-changed', () => this.scheduleLayout(),
            this
        );

        global.workspace_manager.connectObject(
            'workspace-added', () => this._syncWorkspaceTracking(),
            'workspace-removed', () => {
                this._syncWorkspaceTracking();
                this.scheduleLayout();
            },
            'active-workspace-changed', () => this.scheduleLayout(),
            this
        );

        this._settings.connectObject(
            'changed::tiling-enabled', () => {
                if (this._settings.get_boolean('tiling-enabled'))
                    this.scheduleLayout();
                else
                    this._pendingInsertAnchors.clear();
            },
            'changed::window-gap', () => this.scheduleLayout(),
            'changed::overflow-to-next-workspace', () => this.scheduleLayout(),
            this
        );

        this._syncWorkspaceTracking();
        for (const win of global.display.list_all_windows())
            this._trackWindow(win, {isNew: false});

        if (this._settings.get_boolean('tiling-enabled'))
            this.scheduleLayout();
    }

    /**
     * Synchronously disconnect all Mutter signals and cancel pending layout callbacks.
     */
    destroy() {
        this._destroyed = true;

        if (this._laterId !== null) {
            global.compositor.get_laters().remove(this._laterId);
            this._laterId = null;
        }

        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        this._settings.disconnectObject(this);

        for (const ws of this._trackedWorkspaces)
            ws.disconnectObject(this);
        this._trackedWorkspaces.clear();

        for (const actor of this._trackedActors.values())
            actor.disconnectObject(this);
        this._trackedActors.clear();

        for (const win of this._trackedWindows.values())
            win.disconnectObject(this);
        this._trackedWindows.clear();

        this._slots.clear();
        this._monocle.clear();
        this._floatingIds.clear();
        this._lastFocusedByKey.clear();
        this._pendingInsertAnchors.clear();
    }

    /**
     * Schedule a coalesced layout pass before the next Mutter redraw.
     */
    scheduleLayout() {
        if (this._destroyed || this._isApplyingLayout || this._laterId !== null)
            return;

        if (!this._settings.get_boolean('tiling-enabled'))
            return;

        const laters = global.compositor.get_laters();
        this._laterId = laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterId = null;
            this._applyLayout();
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Move focus horizontally, crossing into adjacent workspaces at the left/right edges.
     *
     * @param {'left' | 'right'} direction Target horizontal direction.
     */
    focusDirection(direction) {
        const ctx = this._getActivePairContext();
        if (!ctx || ctx.monIdx < 0)
            return;

        const target = resolveCrossWorkspaceFocusTarget({
            workspaces: this._getMonitorWorkspaceSlots(ctx.monIdx),
            currentWsIndex: ctx.ws.index(),
            focusedId: ctx.focusedId,
            direction,
        });
        if (!target)
            return;

        const targetWin = this._trackedWindows.get(target.windowId);
        if (!targetWin)
            return;

        const targetKey = `${target.wsIndex}:${ctx.monIdx}`;
        const now = global.get_current_time();

        if (this._monocle.has(targetKey))
            this._monocle.set(targetKey, target.windowId);

        if (target.crossWorkspace) {
            const targetWs = global.workspace_manager.get_workspace_by_index(target.wsIndex);
            if (!targetWs)
                return;

            targetWs.activate_with_focus(targetWin, now);
        } else {
            targetWin.focus(now);
        }

        if (this._monocle.has(targetKey))
            this.scheduleLayout();
    }

    /**
     * Swap the focused window with its horizontal neighbor, crossing workspace boundaries when at an edge.
     *
     * @param {'left' | 'right'} direction Triggered swap direction.
     */
    swapDirection(direction) {
        const ctx = this._getActivePairContext();
        if (!ctx || ctx.monIdx < 0)
            return;

        const plan = resolveDirectionalSwap({
            workspaces: this._getMonitorWorkspaceSlots(ctx.monIdx),
            currentWsIndex: ctx.ws.index(),
            focusedId: ctx.focusedId,
            direction,
        });
        if (!plan)
            return;

        if (!plan.crossWorkspace) {
            this._slots.set(ctx.key, plan.sourceSlots);
            this.scheduleLayout();
            return;
        }

        const wm = global.workspace_manager;
        const sourceWs = wm.get_workspace_by_index(plan.sourceWsIndex);
        const now = global.get_current_time();
        const targetWs = plan.needsAppend && plan.targetWsIndex >= wm.get_n_workspaces()
            ? wm.append_new_workspace(false, now)
            : wm.get_workspace_by_index(plan.targetWsIndex);
        const movedWin = this._trackedWindows.get(plan.movedWindowId);
        const displacedWin = plan.displacedWindowId !== null
            ? this._trackedWindows.get(plan.displacedWindowId)
            : null;
        if (!sourceWs || !targetWs || !movedWin)
            return;
        if (plan.displacedWindowId !== null && !displacedWin)
            return;

        const sourceKey = `${plan.sourceWsIndex}:${ctx.monIdx}`;
        const targetKey = `${plan.targetWsIndex}:${ctx.monIdx}`;

        if (plan.sourceSlots.length > 0)
            this._slots.set(sourceKey, plan.sourceSlots);
        else
            this._slots.delete(sourceKey);

        this._slots.set(targetKey, plan.targetSlots);
        this._pendingInsertAnchors.delete(plan.movedWindowId);
        if (plan.displacedWindowId !== null)
            this._pendingInsertAnchors.delete(plan.displacedWindowId);

        if (this._lastFocusedByKey.get(sourceKey) === plan.movedWindowId)
            this._lastFocusedByKey.delete(sourceKey);
        if (plan.displacedWindowId !== null && this._lastFocusedByKey.get(targetKey) === plan.displacedWindowId)
            this._lastFocusedByKey.delete(targetKey);

        if (this._monocle.get(sourceKey) === plan.movedWindowId || plan.sourceSlots.length < 2)
            this._monocle.delete(sourceKey);
        if (this._monocle.has(targetKey))
            this._monocle.set(targetKey, plan.movedWindowId);

        movedWin.change_workspace(targetWs);
        displacedWin?.change_workspace(sourceWs);
        targetWs.activate_with_focus(movedWin, now);
        this.scheduleLayout();
    }

    /**
     * Switch to the adjacent horizontal workspace (left or right).
     *
     * @param {'left' | 'right'} direction Workspace direction.
     */
    switchWorkspace(direction) {
        const wm = global.workspace_manager;
        const currentIdx = wm.get_active_workspace_index();
        const targetIdx = direction === 'left' ? currentIdx - 1 : currentIdx + 1;
        if (targetIdx < 0 || targetIdx >= wm.get_n_workspaces())
            return;

        const targetWs = wm.get_workspace_by_index(targetIdx);
        targetWs?.activate(global.get_current_time());
    }

    /**
     * Move the focused window to the adjacent horizontal workspace and follow focus.
     *
     * @param {'left' | 'right'} direction Target workspace direction.
     */
    moveFocusedWindowToWorkspace(direction) {
        const win = global.display.get_focus_window();
        if (!win || win.is_on_all_workspaces())
            return;

        const wm = global.workspace_manager;
        const currentWs = win.get_workspace();
        const currentIdx = currentWs ? currentWs.index() : wm.get_active_workspace_index();
        const targetIdx = direction === 'left' ? currentIdx - 1 : currentIdx + 1;
        if (targetIdx < 0)
            return;

        const now = global.get_current_time();
        const targetWs = targetIdx < wm.get_n_workspaces()
            ? wm.get_workspace_by_index(targetIdx)
            : wm.append_new_workspace(false, now);

        if (!targetWs)
            return;

        const winId = getWindowId(win);
        const monIdx = win.get_monitor();
        if (winId !== null) {
            this._pendingInsertAnchors.delete(winId);
            if (monIdx >= 0) {
                const srcKey = `${currentIdx}:${monIdx}`;
                const srcSlots = this._slots.get(srcKey);
                if (srcSlots)
                    this._slots.set(srcKey, srcSlots.filter(id => id !== winId));
                if (this._monocle.get(srcKey) === winId)
                    this._monocle.delete(srcKey);
                if (this._lastFocusedByKey.get(srcKey) === winId)
                    this._lastFocusedByKey.delete(srcKey);
            }
        }

        win.change_workspace(targetWs);
        targetWs.activate_with_focus(win, now);
        this.scheduleLayout();
    }

    /**
     * Toggle 100% monocle mode vs 50/50 split for the focused window.
     */
    toggleMonocle() {
        const ctx = this._getActivePairContext();
        if (!ctx || ctx.focusedId === null)
            return;

        if (ctx.slots.length < 2) {
            this._monocle.delete(ctx.key);
            this.scheduleLayout();
            return;
        }

        if (this._monocle.get(ctx.key) === ctx.focusedId)
            this._monocle.delete(ctx.key);
        else
            this._monocle.set(ctx.key, ctx.focusedId);

        this.scheduleLayout();
    }

    /**
     * Close the currently focused window cleanly.
     */
    closeFocusedWindow() {
        const win = global.display.get_focus_window();
        if (win && win.can_close())
            win.delete(global.get_current_time());
    }

    /**
     * Toggle floating exception state for the currently focused window.
     */
    toggleFloatingFocused() {
        const win = global.display.get_focus_window();
        const id = getWindowId(win);
        if (id === null)
            return;

        if (this._floatingIds.has(id)) {
            this._floatingIds.delete(id);
            this._recordPendingInsertAnchor(win, id);
        } else {
            this._floatingIds.add(id);
            this._pendingInsertAnchors.delete(id);
        }

        this.scheduleLayout();
    }

    _syncWorkspaceTracking() {
        const wm = global.workspace_manager;
        const current = new Set();
        for (let i = 0; i < wm.get_n_workspaces(); i += 1) {
            const ws = wm.get_workspace_by_index(i);
            current.add(ws);
            if (!this._trackedWorkspaces.has(ws)) {
                ws.connectObject(
                    'window-added', (_ws, win) => {
                        this._trackWindow(win, {isNew: true, workspace: ws});
                        this.scheduleLayout();
                    },
                    'window-removed', () => this.scheduleLayout(),
                    this
                );
                this._trackedWorkspaces.add(ws);
            }
        }

        for (const ws of this._trackedWorkspaces) {
            if (!current.has(ws)) {
                ws.disconnectObject(this);
                this._trackedWorkspaces.delete(ws);
            }
        }
    }

    _trackWindow(win, {isNew = false, workspace = null} = {}) {
        const id = getWindowId(win);
        if (id === null || this._trackedWindows.has(id))
            return;

        if (isNew)
            this._recordPendingInsertAnchor(win, id, workspace);

        this._trackedWindows.set(id, win);
        win.connectObject(
            'shown', () => {
                this._trackWindowActor(id, win);
                this.scheduleLayout();
            },
            'notify::minimized', () => {
                if (!win.minimized)
                    this._recordPendingInsertAnchor(win, id);
                this.scheduleLayout();
            },
            'notify::fullscreen', () => this.scheduleLayout(),
            'notify::maximized-horizontally', () => this.scheduleLayout(),
            'notify::maximized-vertically', () => this.scheduleLayout(),
            'workspace-changed', () => this.scheduleLayout(),
            'unmanaged', () => this._untrackWindow(win),
            this
        );
        this._trackWindowActor(id, win);
        this.scheduleLayout();
    }

    _recordPendingInsertAnchor(win, id, workspace = null) {
        const ws = workspace ?? win.get_workspace() ?? global.workspace_manager.get_active_workspace();
        const monIdx = win.get_monitor() >= 0
            ? win.get_monitor()
            : global.display.get_current_monitor();
        if (!ws || monIdx < 0)
            return;

        const key = `${ws.index()}:${monIdx}`;
        const slots = this._slots.get(key) ?? [];
        const focusedWin = global.display.get_focus_window();
        const focusedId = getWindowId(focusedWin);
        const focusedWs = focusedWin?.get_workspace();
        const focusedMon = focusedWin?.get_monitor();
        const focusedInTarget = Boolean(
            focusedWin &&
            focusedWs?.index() === ws.index() &&
            focusedMon === monIdx
        );

        const anchorId = resolveInsertAnchor({
            newId: id,
            slots,
            focusedId,
            focusedInTarget,
            pendingIds: this._pendingInsertAnchors,
            lastFocusedId: this._lastFocusedByKey.get(key) ?? null,
        });

        if (anchorId !== null)
            this._pendingInsertAnchors.set(id, anchorId);
    }

    _onFocusWindowChanged() {
        this._syncLastFocused();
    }

    _syncLastFocused() {
        const win = global.display.get_focus_window();
        const id = getWindowId(win);
        if (id === null)
            return;

        const ws = win.get_workspace();
        const monIdx = win.get_monitor();
        if (!ws || monIdx < 0)
            return;

        const key = `${ws.index()}:${monIdx}`;
        const slots = this._slots.get(key);
        if (slots && slots.includes(id))
            this._lastFocusedByKey.set(key, id);
    }

    _trackWindowActor(id, win) {
        if (this._trackedActors.has(id))
            return;

        const actor = win.get_compositor_private?.();
        if (!actor)
            return;

        this._trackedActors.set(id, actor);
        actor.connectObject(
            'first-frame', () => this.scheduleLayout(),
            this
        );
    }

    _untrackWindow(win) {
        const id = getWindowId(win);
        if (id === null)
            return;

        const actor = this._trackedActors.get(id);
        actor?.disconnectObject(this);
        this._trackedActors.delete(id);

        win.disconnectObject(this);
        this._trackedWindows.delete(id);
        this._floatingIds.delete(id);
        this._pendingInsertAnchors.delete(id);

        for (const [pendingId, anchorId] of this._pendingInsertAnchors.entries()) {
            if (anchorId === id)
                this._pendingInsertAnchors.delete(pendingId);
        }

        for (const [key, lastFocusedId] of this._lastFocusedByKey.entries()) {
            if (lastFocusedId === id)
                this._lastFocusedByKey.delete(key);
        }

        for (const [key, slots] of this._slots.entries()) {
            const filtered = slots.filter(slotId => slotId !== id);
            if (filtered.length !== slots.length)
                this._slots.set(key, filtered);
        }
        for (const [key, monocleId] of this._monocle.entries()) {
            if (monocleId === id)
                this._monocle.delete(key);
        }

        this.scheduleLayout();
    }

    _onGrabOpEnd(win, op) {
        if (!win || !MOVE_GRAB_OPS.has(op) || !this._settings.get_boolean('tiling-enabled'))
            return;

        const id = getWindowId(win);
        const ws = win.get_workspace();
        if (id === null || !ws)
            return;

        const monIdx = win.get_monitor();
        const key = `${ws.index()}:${monIdx}`;
        const slots = this._slots.get(key) ?? [];
        if (slots.length === 2 && slots.includes(id)) {
            const rect = win.get_frame_rect();
            const workArea = ws.get_work_area_for_monitor(monIdx);
            if (shouldSwapOnDragEnd({
                slots,
                draggedId: id,
                draggedCenterX: rect.x + rect.width / 2,
                workArea,
            })) {
                this._slots.set(key, swapSlots(slots));
            }
        }

        this.scheduleLayout();
    }

    _getActivePairContext() {
        const ws = global.workspace_manager.get_active_workspace();
        if (!ws)
            return null;

        const focusedWin = global.display.get_focus_window();
        const monIdx = focusedWin && focusedWin.get_monitor() >= 0
            ? focusedWin.get_monitor()
            : global.display.get_current_monitor();
        const key = `${ws.index()}:${monIdx}`;
        const slots = this._slots.get(key) ?? [];
        const focusedId = getWindowId(focusedWin);
        return {ws, monIdx, key, slots, focusedId};
    }

    _getMonitorWorkspaceSlots(monIdx) {
        const wm = global.workspace_manager;
        const nWorkspaces = wm.get_n_workspaces();
        const workspaces = [];
        for (let wsIdx = 0; wsIdx < nWorkspaces; wsIdx += 1)
            workspaces.push(this._slots.get(`${wsIdx}:${monIdx}`) ?? []);

        return workspaces;
    }

    _collectEligibleByWorkspaceMonitor() {
        const wm = global.workspace_manager;
        const grouped = new Map();

        for (let wsIdx = 0; wsIdx < wm.get_n_workspaces(); wsIdx += 1) {
            const ws = wm.get_workspace_by_index(wsIdx);
            for (const win of ws.list_windows()) {
                this._trackWindow(win);
                if (!isWindowEligible(win, this._floatingIds, Meta.WindowType.NORMAL))
                    continue;

                const id = getWindowId(win);
                if (id === null)
                    continue;

                const monIdx = win.get_monitor();
                if (monIdx < 0)
                    continue;

                const key = `${wsIdx}:${monIdx}`;
                if (!grouped.has(key))
                    grouped.set(key, []);
                grouped.get(key).push(id);
            }
        }

        return grouped;
    }

    _applyLayout() {
        if (this._destroyed || !this._settings.get_boolean('tiling-enabled'))
            return;

        this._isApplyingLayout = true;
        try {
            const overflowEnabled = this._settings.get_boolean('overflow-to-next-workspace');
            if (overflowEnabled)
                this._handleOverflow();

            const wm = global.workspace_manager;
            const grouped = this._collectEligibleByWorkspaceMonitor();
            const gap = this._settings.get_int('window-gap');

            for (const key of Array.from(this._slots.keys())) {
                if (!grouped.has(key))
                    this._slots.delete(key);
            }

            for (const [key, eligibleIds] of grouped.entries()) {
                const [wsIdxStr, monIdxStr] = key.split(':');
                const wsIdx = Number(wsIdxStr);
                const monIdx = Number(monIdxStr);
                const ws = wm.get_workspace_by_index(wsIdx);
                if (!ws)
                    continue;

                const currentSlots = this._slots.get(key) ?? [];
                const useAnchors = overflowEnabled || currentSlots.length < MAX_WINDOWS_PER_WORKSPACE;
                const {kept} = reconcileWorkspaceSlots({
                    currentSlots,
                    eligibleIds,
                    insertAfter: useAnchors ? this._pendingInsertAnchors : null,
                });
                this._slots.set(key, kept);

                for (const id of eligibleIds)
                    this._pendingInsertAnchors.delete(id);

                let monocleIndex = null;
                if (kept.length === 2) {
                    const monocleId = this._monocle.get(key);
                    const idx = monocleId !== undefined ? kept.indexOf(monocleId) : -1;
                    if (idx >= 0)
                        monocleIndex = idx;
                    else
                        this._monocle.delete(key);
                } else {
                    this._monocle.delete(key);
                }

                const workArea = ws.get_work_area_for_monitor(monIdx);
                const rects = computeBookRects({
                    workArea,
                    windowCount: kept.length,
                    gap,
                    monocleIndex,
                });

                for (let i = 0; i < kept.length; i += 1) {
                    const win = this._trackedWindows.get(kept[i]);
                    const rect = rects[i];
                    if (win && rect)
                        this._applyWindowRect(win, rect);
                }

                if (monocleIndex !== null) {
                    const monocleWin = this._trackedWindows.get(kept[monocleIndex]);
                    monocleWin?.raise();
                }
            }

            this._syncLastFocused();
        } finally {
            this._isApplyingLayout = false;
        }

        this._onLayoutApplied?.();
    }

    _handleOverflow() {
        const wm = global.workspace_manager;
        const nMonitors = global.display.get_n_monitors();
        const focusedId = getWindowId(global.display.get_focus_window());
        const activeWsIdx = wm.get_active_workspace_index();

        const priorSlottedIds = new Set();
        for (const slots of this._slots.values()) {
            for (const id of slots)
                priorSlottedIds.add(id);
        }

        const grouped = this._collectEligibleByWorkspaceMonitor();

        for (let monIdx = 0; monIdx < nMonitors; monIdx += 1) {
            const nWorkspaces = wm.get_n_workspaces();
            const workspaces = [];
            for (let wsIdx = 0; wsIdx < nWorkspaces; wsIdx += 1) {
                const key = `${wsIdx}:${monIdx}`;
                workspaces.push({
                    currentSlots: this._slots.get(key) ?? [],
                    eligibleIds: grouped.get(key) ?? [],
                });
            }

            const {slots, moves} = cascadeWorkspaceOverflow({
                workspaces,
                insertAfter: this._pendingInsertAnchors,
            });

            for (let wsIdx = 0; wsIdx < slots.length; wsIdx += 1) {
                const key = `${wsIdx}:${monIdx}`;
                if (slots[wsIdx].length > 0)
                    this._slots.set(key, slots[wsIdx]);
                else
                    this._slots.delete(key);
            }

            const now = global.get_current_time();
            let activationTarget = null;

            for (const move of moves) {
                const win = this._trackedWindows.get(move.id);
                if (!win)
                    continue;

                while (wm.get_n_workspaces() <= move.toIndex)
                    wm.append_new_workspace(false, now);

                const targetWs = wm.get_workspace_by_index(move.toIndex);
                if (!targetWs)
                    continue;

                win.change_workspace(targetWs);

                const shouldActivate =
                    move.id === focusedId ||
                    (focusedId === null && !priorSlottedIds.has(move.id) && move.fromIndex === activeWsIdx);

                if (shouldActivate)
                    activationTarget = {ws: targetWs, win};
            }

            if (activationTarget)
                activationTarget.ws.activate_with_focus(activationTarget.win, now);
        }
    }

    _applyWindowRect(win, rect) {
        const maxFlags = typeof win.get_maximize_flags === 'function'
            ? win.get_maximize_flags()
            : 0;
        const isMaximized = maxFlags !== Meta.MaximizeFlags.NONE ||
            (typeof win.is_maximized === 'function' && win.is_maximized());

        if (isMaximized) {
            if (typeof win.set_unmaximize_flags === 'function')
                win.unmaximize();
            else
                win.unmaximize(Meta.MaximizeFlags.BOTH);
        }

        const current = win.get_frame_rect();
        if (!isMaximized &&
            current.x === rect.x &&
            current.y === rect.y &&
            current.width === rect.width &&
            current.height === rect.height)
            return;

        win.move_resize_frame(false, rect.x, rect.y, rect.width, rect.height);
    }
}
