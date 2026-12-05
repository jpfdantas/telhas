export const MAX_WINDOWS_PER_WORKSPACE = 2;
export const MIN_WINDOW_GAP = 0;
export const MAX_WINDOW_GAP = 32;
export const DEFAULT_WINDOW_GAP = 6;
export const MIN_WINDOW_DIMENSION = 100;

/**
 * Clamp window gap into [0, 32] pixels.
 *
 * @param {number} gap Candidate gap in pixels.
 * @returns {number} Safe integer gap.
 */
export function clampWindowGap(gap) {
    if (!Number.isFinite(gap))
        return DEFAULT_WINDOW_GAP;

    return Math.min(MAX_WINDOW_GAP, Math.max(MIN_WINDOW_GAP, Math.trunc(gap)));
}

/**
 * Compute target rectangles for 1 or 2 windows in horizontal book mode.
 *
 * @param {object} options Layout calculation parameters.
 * @param {{x: number, y: number, width: number, height: number}} options.workArea Usable monitor area.
 * @param {number} options.windowCount Number of managed windows (1 or 2).
 * @param {number} [options.gap] Outer/inner gap in pixels.
 * @param {number | null} [options.monocleIndex] Index (0 or 1) expanded to full work area.
 * @returns {Array<{x: number, y: number, width: number, height: number}>} Target frame rectangles by slot.
 */
export function computeBookRects({
    workArea,
    windowCount,
    gap = DEFAULT_WINDOW_GAP,
    monocleIndex = null,
}) {
    if (windowCount <= 0 || !workArea)
        return [];

    const safeGap = clampWindowGap(gap);
    const fullWidth = Math.max(MIN_WINDOW_DIMENSION, workArea.width - 2 * safeGap);
    const fullHeight = Math.max(MIN_WINDOW_DIMENSION, workArea.height - 2 * safeGap);
    const fullRect = {
        x: workArea.x + safeGap,
        y: workArea.y + safeGap,
        width: fullWidth,
        height: fullHeight,
    };

    if (windowCount === 1)
        return [fullRect];

    const usableWidth = Math.max(MIN_WINDOW_DIMENSION * 2, workArea.width - 3 * safeGap);
    const leftWidth = Math.floor(usableWidth / 2);
    const rightWidth = usableWidth - leftWidth;

    const leftRect = {
        x: workArea.x + safeGap,
        y: workArea.y + safeGap,
        width: leftWidth,
        height: fullHeight,
    };
    const rightRect = {
        x: workArea.x + 2 * safeGap + leftWidth,
        y: workArea.y + safeGap,
        width: rightWidth,
        height: fullHeight,
    };

    if (monocleIndex === 0)
        return [fullRect, rightRect];
    if (monocleIndex === 1)
        return [leftRect, fullRect];

    return [leftRect, rightRect];
}

/**
 * Resolve the existing window ID immediately to whose right a new window should be inserted.
 *
 * @template T
 * @param {object} options Anchor resolution inputs.
 * @param {T} options.newId Newly added window ID.
 * @param {T[]} options.slots Current ordered slots on the target workspace/monitor.
 * @param {T | null} [options.focusedId] Currently focused window ID.
 * @param {boolean} [options.focusedInTarget] Whether focusedId belongs to the target workspace/monitor.
 * @param {Set<T> | Map<T, T | null> | null} [options.pendingIds] Windows already queued for insertion.
 * @param {T | null} [options.lastFocusedId] Most recently focused slotted window on the target workspace/monitor.
 * @returns {T | null} Anchor window ID, or null to append at the end.
 */
export function resolveInsertAnchor({
    newId,
    slots,
    focusedId = null,
    focusedInTarget = false,
    pendingIds = null,
    lastFocusedId = null,
}) {
    if (focusedId !== null && focusedId !== undefined && focusedId !== newId && focusedInTarget) {
        if (slots.includes(focusedId) || pendingIds?.has(focusedId))
            return focusedId;
    }

    if (lastFocusedId !== null && lastFocusedId !== undefined && lastFocusedId !== newId) {
        if (slots.includes(lastFocusedId) || pendingIds?.has(lastFocusedId))
            return lastFocusedId;
    }

    return null;
}

/**
 * Keep existing slot order, insert new windows immediately right of their anchor (or append),
 * and split any excess beyond maxWindows.
 *
 * @template T
 * @param {object} options Slot reconciliation inputs.
 * @param {T[]} options.currentSlots Existing ordered window IDs for the workspace/monitor.
 * @param {T[]} options.eligibleIds Currently eligible window IDs on that workspace/monitor.
 * @param {Map<T, T> | null} [options.insertAfter] Optional map from new ID to anchor ID.
 * @param {number} [options.maxWindows] Maximum tiled windows allowed.
 * @returns {{kept: T[], overflow: T[]}} Kept slots (<= maxWindows) and overflow IDs.
 */
export function reconcileWorkspaceSlots({
    currentSlots,
    eligibleIds,
    insertAfter = null,
    maxWindows = MAX_WINDOWS_PER_WORKSPACE,
}) {
    const eligibleSet = new Set(eligibleIds);
    const ordered = [];
    const seen = new Set();
    const anchorCursor = new Map();

    for (const id of currentSlots) {
        if (eligibleSet.has(id) && !seen.has(id)) {
            ordered.push(id);
            seen.add(id);
        }
    }

    for (const id of eligibleIds) {
        if (seen.has(id))
            continue;

        const requestedAnchor = insertAfter?.get(id);
        const effectiveAnchor = requestedAnchor !== undefined && requestedAnchor !== null
            ? (anchorCursor.get(requestedAnchor) ?? requestedAnchor)
            : null;
        const anchorIdx = effectiveAnchor !== null ? ordered.indexOf(effectiveAnchor) : -1;
        if (anchorIdx >= 0) {
            ordered.splice(anchorIdx + 1, 0, id);
            anchorCursor.set(requestedAnchor, id);
        } else {
            ordered.push(id);
        }

        seen.add(id);
    }

    return {
        kept: ordered.slice(0, maxWindows),
        overflow: ordered.slice(maxWindows),
    };
}

/**
 * Distribute windows across horizontal workspaces in Niri-like order:
 * new windows insert right of their anchor and any overflow shifts subsequent
 * windows one slot to the right across following workspaces.
 *
 * @template T
 * @param {object} options Cascade inputs.
 * @param {Array<{currentSlots?: T[], eligibleIds?: T[]}>} options.workspaces Ordered workspaces for one monitor.
 * @param {Map<T, T> | null} [options.insertAfter] Optional map from new ID to anchor ID.
 * @param {number} [options.maxWindows] Maximum windows per workspace.
 * @returns {{slots: T[][], moves: Array<{id: T, fromIndex: number, toIndex: number, needsAppend: boolean}>}} Resulting workspace slots and cross-workspace moves.
 */
export function cascadeWorkspaceOverflow({
    workspaces,
    insertAfter = null,
    maxWindows = MAX_WINDOWS_PER_WORKSPACE,
}) {
    const originById = new Map();
    for (let wsIdx = 0; wsIdx < workspaces.length; wsIdx += 1) {
        for (const id of workspaces[wsIdx].eligibleIds ?? []) {
            if (!originById.has(id))
                originById.set(id, wsIdx);
        }
    }

    const resultSlots = [];
    const moves = [];
    let incoming = [];

    for (let wsIdx = 0; wsIdx < workspaces.length; wsIdx += 1) {
        const {currentSlots = [], eligibleIds = []} = workspaces[wsIdx];
        const incomingSet = new Set(incoming);
        const combinedCurrent = incoming.length > 0
            ? [...incoming, ...currentSlots.filter(id => !incomingSet.has(id))]
            : currentSlots;
        const combinedEligible = incoming.length > 0
            ? [...incoming, ...eligibleIds.filter(id => !incomingSet.has(id))]
            : eligibleIds;

        const {kept, overflow} = reconcileWorkspaceSlots({
            currentSlots: combinedCurrent,
            eligibleIds: combinedEligible,
            insertAfter,
            maxWindows,
        });

        resultSlots.push(kept);

        for (const id of kept) {
            const fromIndex = originById.get(id);
            if (fromIndex !== undefined && fromIndex !== wsIdx)
                moves.push({id, fromIndex, toIndex: wsIdx, needsAppend: false});
        }

        incoming = overflow;
    }

    while (incoming.length > 0) {
        const targetIdx = resultSlots.length;
        const kept = incoming.slice(0, maxWindows);
        const overflow = incoming.slice(maxWindows);

        resultSlots.push(kept);

        for (const id of kept) {
            const fromIndex = originById.get(id);
            if (fromIndex !== undefined)
                moves.push({id, fromIndex, toIndex: targetIdx, needsAppend: true});
        }

        incoming = overflow;
    }

    return {slots: resultSlots, moves};
}

/**
 * Find the next workspace index with room for an overflowing window.
 *
 * @param {object} options Search inputs.
 * @param {number[]} options.workspaceCounts Eligible window count per workspace index.
 * @param {number} options.fromIndex Source workspace index.
 * @param {number} [options.maxWindows] Maximum windows per workspace.
 * @returns {{targetIndex: number, needsAppend: boolean}} Destination workspace index and whether to append.
 */
export function findOverflowTargetWorkspace({
    workspaceCounts,
    fromIndex,
    maxWindows = MAX_WINDOWS_PER_WORKSPACE,
}) {
    for (let i = fromIndex + 1; i < workspaceCounts.length; i += 1) {
        if (workspaceCounts[i] < maxWindows)
            return {targetIndex: i, needsAppend: false};
    }

    return {
        targetIndex: workspaceCounts.length,
        needsAppend: true,
    };
}

/**
 * Swap the two slots in a 2-window workspace.
 *
 * @template T
 * @param {T[]} slots Current slots.
 * @returns {T[]} Swapped slot list.
 */
export function swapSlots(slots) {
    if (slots.length < 2)
        return [...slots];

    return [slots[1], slots[0], ...slots.slice(2)];
}

/**
 * Resolve adjacent window ID in horizontal focus navigation.
 *
 * @template T
 * @param {T[]} slots Ordered slots [left, right].
 * @param {T | null} focusedId Currently focused window ID.
 * @param {'left' | 'right'} direction Navigation direction.
 * @returns {T | null} Target window ID or null when navigation is not applicable.
 */
export function getAdjacentWindowId(slots, focusedId, direction) {
    if (slots.length < 2)
        return null;

    if (direction === 'left')
        return focusedId === slots[1] || focusedId !== slots[0] ? slots[0] : null;

    if (direction === 'right')
        return focusedId === slots[0] || focusedId !== slots[1] ? slots[1] : null;

    return null;
}

/**
 * Detect if a dragged window crossed the workspace horizontal midpoint, indicating a swap.
 *
 * @template T
 * @param {object} options Drag geometry parameters.
 * @param {T[]} options.slots Current ordered slots [left, right].
 * @param {T} options.draggedId Window ID that finished dragging.
 * @param {number} options.draggedCenterX Horizontal center of the dragged frame.
 * @param {{x: number, width: number}} options.workArea Work area bounds.
 * @returns {boolean} True when slots should swap.
 */
export function shouldSwapOnDragEnd({slots, draggedId, draggedCenterX, workArea}) {
    if (slots.length < 2 || !workArea)
        return false;

    const midX = workArea.x + workArea.width / 2;
    const index = slots.indexOf(draggedId);
    if (index === 0)
        return draggedCenterX > midX;
    if (index === 1)
        return draggedCenterX < midX;

    return false;
}

/**
 * Compute the overlay rectangle for the active window focus border.
 * Expands slightly outside the window frame when gap permits, clamped inside workArea.
 *
 * @param {object} options Border calculation parameters.
 * @param {{x: number, y: number, width: number, height: number}} options.frameRect Window frame rect.
 * @param {{x: number, y: number, width: number, height: number} | null} [options.workArea] Monitor work area bounds.
 * @param {number} [options.outset] Pixels to expand outside frameRect (clamped to workArea).
 * @param {number} [options.borderWidth] Deprecated alias for outset.
 * @returns {{x: number, y: number, width: number, height: number} | null} Clamped overlay rectangle.
 */
export function computeFocusBorderRect({frameRect, workArea = null, outset, borderWidth = 3}) {
    if (!frameRect || frameRect.width <= 0 || frameRect.height <= 0)
        return null;

    const safeOutset = Math.max(0, Math.trunc(outset ?? borderWidth));
    let x = frameRect.x - safeOutset;
    let y = frameRect.y - safeOutset;
    let right = frameRect.x + frameRect.width + safeOutset;
    let bottom = frameRect.y + frameRect.height + safeOutset;

    if (workArea && workArea.width > 0 && workArea.height > 0) {
        x = Math.max(workArea.x, x);
        y = Math.max(workArea.y, y);
        right = Math.min(workArea.x + workArea.width, right);
        bottom = Math.min(workArea.y + workArea.height, bottom);
    }

    const width = right - x;
    const height = bottom - y;
    if (width <= 0 || height <= 0)
        return null;

    return {x, y, width, height};
}
