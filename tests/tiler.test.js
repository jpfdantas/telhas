import {
    MAX_WINDOW_GAP,
    MIN_WINDOW_GAP,
    cascadeWorkspaceOverflow,
    clampWindowGap,
    computeBookRects,
    computeFocusBorderRect,
    findOverflowTargetWorkspace,
    getAdjacentWindowId,
    reconcileWorkspaceSlots,
    resolveCrossWorkspaceFocusTarget,
    resolveDirectionalSwap,
    resolveInsertAnchor,
    shouldSwapOnDragEnd,
    swapSlots,
} from '../lib/tiler.js';

/**
 * Run unit tests for the 2-window horizontal book tiler engine.
 *
 * @param {{assert: Function, assertEqual: Function}} assertions Assertion helpers.
 * @returns {number} Number of executed test cases.
 */
export function runTilerTests({assert, assertEqual}) {
    let cases = 0;

    assertEqual(clampWindowGap(-5), MIN_WINDOW_GAP, 'clampWindowGap clamps below 0');
    assertEqual(clampWindowGap(99), MAX_WINDOW_GAP, 'clampWindowGap clamps above max');
    cases += 1;

    const workArea = {x: 0, y: 32, width: 1921, height: 1048};

    const single = computeBookRects({workArea, windowCount: 1, gap: 6});
    assertEqual(single.length, 1, '1 window returns 1 rect');
    assertEqual(single[0].x, 6, 'single x includes left gap');
    assertEqual(single[0].y, 38, 'single y includes top gap');
    assertEqual(single[0].width, 1909, 'single width subtracts left+right gap');
    assertEqual(single[0].height, 1036, 'single height subtracts top+bottom gap');
    cases += 1;

    const pair = computeBookRects({workArea, windowCount: 2, gap: 6});
    assertEqual(pair.length, 2, '2 windows return 2 rects');
    assertEqual(pair[0].width + pair[1].width, 1921 - 18, 'odd width distributes without losing a pixel');
    assertEqual(pair[1].x, pair[0].x + pair[0].width + 6, 'right window starts after middle gap');
    cases += 1;

    const monocle = computeBookRects({workArea, windowCount: 2, gap: 6, monocleIndex: 1});
    assertEqual(monocle[1].width, 1909, 'monocle window expands to full work area');
    assertEqual(monocle[0].width, pair[0].width, 'background window preserves half width');
    cases += 1;

    const reconciled = reconcileWorkspaceSlots({
        currentSlots: [20, 10, 99],
        eligibleIds: [10, 20, 30],
    });
    assertEqual(JSON.stringify(reconciled.kept), '[20,10]', 'keeps existing 2 slots in order');
    assertEqual(JSON.stringify(reconciled.overflow), '[30]', '3rd window overflows');
    cases += 1;

    const insertedMiddle = reconcileWorkspaceSlots({
        currentSlots: [1, 2],
        eligibleIds: [1, 2, 5],
        insertAfter: new Map([[5, 1]]),
    });
    assertEqual(JSON.stringify(insertedMiddle.kept), '[1,5]', 'inserts new window immediately right of left slot');
    assertEqual(JSON.stringify(insertedMiddle.overflow), '[2]', 'pushes right slot to overflow');

    const insertedMultiple = reconcileWorkspaceSlots({
        currentSlots: [1, 2],
        eligibleIds: [1, 2, 5, 6],
        insertAfter: new Map([[5, 1], [6, 1]]),
    });
    assertEqual(JSON.stringify(insertedMultiple.kept), '[1,5]', 'first inserted window sits right of anchor');
    assertEqual(JSON.stringify(insertedMultiple.overflow), '[6,2]', 'second inserted window follows first before displaced slot');

    const insertedMissingAnchor = reconcileWorkspaceSlots({
        currentSlots: [1, 2],
        eligibleIds: [1, 2, 5],
        insertAfter: new Map([[5, 999]]),
    });
    assertEqual(JSON.stringify(insertedMissingAnchor.kept), '[1,2]', 'unknown anchor preserves existing slots');
    assertEqual(JSON.stringify(insertedMissingAnchor.overflow), '[5]', 'unknown anchor falls back to appending');
    cases += 1;

    assertEqual(
        resolveInsertAnchor({
            newId: 5,
            slots: [1, 2],
            focusedId: 2,
            focusedInTarget: true,
            lastFocusedId: 1,
        }),
        2,
        'resolveInsertAnchor prefers active focused window in target workspace'
    );
    assertEqual(
        resolveInsertAnchor({
            newId: 5,
            slots: [1, 2],
            focusedId: 5,
            focusedInTarget: true,
            lastFocusedId: 2,
        }),
        2,
        'resolveInsertAnchor falls back to lastFocusedId when new window already took focus'
    );
    assertEqual(
        resolveInsertAnchor({
            newId: 6,
            slots: [1, 2],
            focusedId: 5,
            focusedInTarget: true,
            pendingIds: new Map([[5, 2]]),
            lastFocusedId: 2,
        }),
        5,
        'resolveInsertAnchor chains onto pending new window when it already has focus'
    );
    assertEqual(
        resolveInsertAnchor({
            newId: 5,
            slots: [1, 2],
            focusedId: 99,
            focusedInTarget: false,
            lastFocusedId: 1,
        }),
        1,
        'resolveInsertAnchor uses lastFocusedId when focus is on another workspace or floating'
    );
    cases += 1;

    // Niri-like cascade: [1, 2] | [3, 4], focus on 2, new 5 -> [1, 2] | [5, 3] | [4]
    const niriRightSlot = cascadeWorkspaceOverflow({
        workspaces: [
            {currentSlots: [1, 2], eligibleIds: [1, 2, 5]},
            {currentSlots: [3, 4], eligibleIds: [3, 4]},
        ],
        insertAfter: new Map([[5, 2]]),
    });
    assertEqual(JSON.stringify(niriRightSlot.slots), '[[1,2],[5,3],[4]]', 'inserts at position 3 and shifts 3 and 4 right');
    assertEqual(
        JSON.stringify(niriRightSlot.moves),
        '[{"id":5,"fromIndex":0,"toIndex":1,"needsAppend":false},{"id":4,"fromIndex":1,"toIndex":2,"needsAppend":true}]',
        'moves 5 to workspace 2 and 4 to appended workspace 3'
    );
    cases += 1;

    // Focus on left slot 1: [1, 2] | [3, 4], new 5 -> [1, 5] | [2, 3] | [4]
    const niriLeftSlot = cascadeWorkspaceOverflow({
        workspaces: [
            {currentSlots: [1, 2], eligibleIds: [1, 2, 5]},
            {currentSlots: [3, 4], eligibleIds: [3, 4]},
        ],
        insertAfter: new Map([[5, 1]]),
    });
    assertEqual(JSON.stringify(niriLeftSlot.slots), '[[1,5],[2,3],[4]]', 'inserts at position 2 and shifts 2, 3, 4 right');
    assertEqual(
        JSON.stringify(niriLeftSlot.moves),
        '[{"id":2,"fromIndex":0,"toIndex":1,"needsAppend":false},{"id":4,"fromIndex":1,"toIndex":2,"needsAppend":true}]',
        'moves displaced 2 to workspace 2 and 4 to workspace 3'
    );
    cases += 1;

    // Cascade stops when next workspace has an open slot
    const cascadeStopsAtOpenSlot = cascadeWorkspaceOverflow({
        workspaces: [
            {currentSlots: [1, 2], eligibleIds: [1, 2, 7]},
            {currentSlots: [3], eligibleIds: [3]},
            {currentSlots: [5, 6], eligibleIds: [5, 6]},
        ],
        insertAfter: new Map([[7, 2]]),
    });
    assertEqual(JSON.stringify(cascadeStopsAtOpenSlot.slots), '[[1,2],[7,3],[5,6]]', 'stops shifting when next workspace absorbs overflow');
    assertEqual(
        JSON.stringify(cascadeStopsAtOpenSlot.moves),
        '[{"id":7,"fromIndex":0,"toIndex":1,"needsAppend":false}]',
        'only moves new window into workspace 2'
    );

    // No cascade when active workspace already has room
    const noOverflowNeeded = cascadeWorkspaceOverflow({
        workspaces: [
            {currentSlots: [1], eligibleIds: [1, 5]},
            {currentSlots: [3, 4], eligibleIds: [3, 4]},
        ],
        insertAfter: new Map([[5, 1]]),
    });
    assertEqual(JSON.stringify(noOverflowNeeded.slots), '[[1,5],[3,4]]', 'fills open slot without touching subsequent workspaces');
    assertEqual(noOverflowNeeded.moves.length, 0, 'produces no workspace moves when active workspace has room');

    // Multiple simultaneous insertions preserve origin indices across multi-workspace cascade
    const multiInsert = cascadeWorkspaceOverflow({
        workspaces: [
            {currentSlots: [1, 2], eligibleIds: [1, 2, 5, 6, 7]},
            {currentSlots: [3, 4], eligibleIds: [3, 4]},
        ],
        insertAfter: new Map([[5, 2], [6, 5], [7, 6]]),
    });
    assertEqual(JSON.stringify(multiInsert.slots), '[[1,2],[5,6],[7,3],[4]]', 'cascades multiple simultaneous insertions cleanly');
    assertEqual(multiInsert.moves.find(m => m.id === 7).fromIndex, 0, 'tracks original workspace index for multi-hop overflow');
    assertEqual(multiInsert.moves.find(m => m.id === 3).fromIndex, 1, 'tracks original workspace index for displaced existing window');
    cases += 1;

    const nextOpen = findOverflowTargetWorkspace({
        workspaceCounts: [2, 1, 0],
        fromIndex: 0,
    });
    assertEqual(nextOpen.targetIndex, 1, 'picks next workspace with open slot');
    assertEqual(nextOpen.needsAppend, false, 'does not append when slot exists');
    cases += 1;

    const appendNeeded = findOverflowTargetWorkspace({
        workspaceCounts: [2, 2],
        fromIndex: 0,
    });
    assertEqual(appendNeeded.targetIndex, 2, 'targets new workspace index at end');
    assertEqual(appendNeeded.needsAppend, true, 'requests append when all subsequent workspaces are full');
    cases += 1;

    assertEqual(JSON.stringify(swapSlots([10, 20])), '[20,10]', 'swapSlots reverses pair');
    assertEqual(getAdjacentWindowId([10, 20], 10, 'right'), 20, 'focus right selects second slot');
    assertEqual(getAdjacentWindowId([10, 20], 20, 'left'), 10, 'focus left selects first slot');
    assertEqual(getAdjacentWindowId([10, 20], 10, 'left'), null, 'focus left at left edge returns null');
    cases += 1;

    // Cross-workspace focus navigation
    const wsStrip = [[1, 2], [3, 4], []];
    assertEqual(
        JSON.stringify(resolveCrossWorkspaceFocusTarget({workspaces: wsStrip, currentWsIndex: 0, focusedId: 1, direction: 'right'})),
        '{"wsIndex":0,"windowId":2,"crossWorkspace":false}',
        'focus right inside workspace 1 moves to right slot'
    );
    assertEqual(
        JSON.stringify(resolveCrossWorkspaceFocusTarget({workspaces: wsStrip, currentWsIndex: 0, focusedId: 2, direction: 'right'})),
        '{"wsIndex":1,"windowId":3,"crossWorkspace":true}',
        'focus right from right slot of workspace 1 moves to left slot of workspace 2'
    );
    assertEqual(
        JSON.stringify(resolveCrossWorkspaceFocusTarget({workspaces: wsStrip, currentWsIndex: 1, focusedId: 3, direction: 'left'})),
        '{"wsIndex":0,"windowId":2,"crossWorkspace":true}',
        'focus left from left slot of workspace 2 moves to right slot of workspace 1'
    );
    assertEqual(
        resolveCrossWorkspaceFocusTarget({workspaces: wsStrip, currentWsIndex: 1, focusedId: 4, direction: 'right'}),
        null,
        'focus right at last occupied window ignores trailing empty workspace'
    );
    assertEqual(
        resolveCrossWorkspaceFocusTarget({workspaces: wsStrip, currentWsIndex: 0, focusedId: 1, direction: 'left'}),
        null,
        'focus left at first window returns null'
    );
    assertEqual(
        JSON.stringify(resolveCrossWorkspaceFocusTarget({workspaces: [[1, 2], [], [5, 6]], currentWsIndex: 0, focusedId: 2, direction: 'right'})),
        '{"wsIndex":2,"windowId":5,"crossWorkspace":true}',
        'focus right skips empty middle workspace to next occupied workspace'
    );
    assertEqual(
        JSON.stringify(resolveCrossWorkspaceFocusTarget({workspaces: wsStrip, currentWsIndex: 2, focusedId: null, direction: 'left'})),
        '{"wsIndex":1,"windowId":4,"crossWorkspace":true}',
        'focus left from empty workspace focuses rightmost window of previous workspace'
    );
    cases += 1;

    // Directional swap within and across workspaces
    const intraSwap = resolveDirectionalSwap({
        workspaces: [[1, 2], [3, 4]],
        currentWsIndex: 0,
        focusedId: 1,
        direction: 'right',
    });
    assertEqual(intraSwap.crossWorkspace, false, 'swapping left window right stays in workspace 1');
    assertEqual(JSON.stringify(intraSwap.sourceSlots), '[2,1]', 'intra-workspace swap reverses pair');

    const crossSwapRight = resolveDirectionalSwap({
        workspaces: [[1, 2], [3, 4]],
        currentWsIndex: 0,
        focusedId: 2,
        direction: 'right',
    });
    assertEqual(crossSwapRight.crossWorkspace, true, 'swapping right window of workspace 1 right crosses to workspace 2');
    assertEqual(JSON.stringify(crossSwapRight.sourceSlots), '[1,3]', 'left slot of workspace 2 moves to right slot of workspace 1');
    assertEqual(JSON.stringify(crossSwapRight.targetSlots), '[2,4]', 'right slot of workspace 1 moves to left slot of workspace 2');
    assertEqual(crossSwapRight.movedWindowId, 2, 'movedWindowId tracks focused window 2');
    assertEqual(crossSwapRight.displacedWindowId, 3, 'displacedWindowId tracks neighbor window 3');

    const crossSwapLeft = resolveDirectionalSwap({
        workspaces: [[1, 3], [2, 4]],
        currentWsIndex: 1,
        focusedId: 2,
        direction: 'left',
    });
    assertEqual(crossSwapLeft.crossWorkspace, true, 'swapping left window of workspace 2 left crosses back to workspace 1');
    assertEqual(JSON.stringify(crossSwapLeft.targetSlots), '[1,2]', 'restores window 2 to right slot of workspace 1');
    assertEqual(JSON.stringify(crossSwapLeft.sourceSlots), '[3,4]', 'restores window 3 to left slot of workspace 2');

    const moveIntoEmptyRight = resolveDirectionalSwap({
        workspaces: [[1, 2], []],
        currentWsIndex: 0,
        focusedId: 2,
        direction: 'right',
    });
    assertEqual(moveIntoEmptyRight.crossWorkspace, true, 'moving right into empty next workspace crosses workspaces');
    assertEqual(moveIntoEmptyRight.needsAppend, false, 'uses existing empty workspace without appending');
    assertEqual(JSON.stringify(moveIntoEmptyRight.sourceSlots), '[1]', 'leaves window 1 in source workspace');
    assertEqual(JSON.stringify(moveIntoEmptyRight.targetSlots), '[2]', 'places window 2 in empty next workspace');
    assertEqual(moveIntoEmptyRight.displacedWindowId, null, 'no displaced window when target workspace is empty');

    const appendOnMoveRight = resolveDirectionalSwap({
        workspaces: [[1, 2]],
        currentWsIndex: 0,
        focusedId: 2,
        direction: 'right',
    });
    assertEqual(appendOnMoveRight.crossWorkspace, true, 'moving right from 2-window last workspace appends workspace');
    assertEqual(appendOnMoveRight.needsAppend, true, 'requests workspace append when none exists');
    assertEqual(JSON.stringify(appendOnMoveRight.sourceSlots), '[1]', 'keeps left window in source workspace');
    assertEqual(JSON.stringify(appendOnMoveRight.targetSlots), '[2]', 'moves right window to new workspace');

    const moveIntoEmptyLeft = resolveDirectionalSwap({
        workspaces: [[], [2, 3]],
        currentWsIndex: 1,
        focusedId: 2,
        direction: 'left',
    });
    assertEqual(moveIntoEmptyLeft.crossWorkspace, true, 'moving left into empty previous workspace crosses workspaces');
    assertEqual(JSON.stringify(moveIntoEmptyLeft.sourceSlots), '[3]', 'leaves window 3 in workspace 2');
    assertEqual(JSON.stringify(moveIntoEmptyLeft.targetSlots), '[2]', 'places window 2 in empty workspace 1');
    assertEqual(moveIntoEmptyLeft.displacedWindowId, null, 'no displaced window when previous workspace is empty');

    const returnLeftToHalfFull = resolveDirectionalSwap({
        workspaces: [[1], [2]],
        currentWsIndex: 1,
        focusedId: 2,
        direction: 'left',
    });
    assertEqual(returnLeftToHalfFull.crossWorkspace, true, 'returning left into workspace with 1 window crosses workspaces');
    assertEqual(JSON.stringify(returnLeftToHalfFull.sourceSlots), '[]', 'leaves workspace 2 empty after returning');
    assertEqual(JSON.stringify(returnLeftToHalfFull.targetSlots), '[1,2]', 'appends returned window on the right side of workspace 1');
    assertEqual(returnLeftToHalfFull.displacedWindowId, null, 'does not displace existing window when workspace 1 has room');

    const moveRightToHalfFull = resolveDirectionalSwap({
        workspaces: [[1, 2], [3]],
        currentWsIndex: 0,
        focusedId: 2,
        direction: 'right',
    });
    assertEqual(moveRightToHalfFull.crossWorkspace, true, 'moving right into workspace with 1 window crosses workspaces');
    assertEqual(JSON.stringify(moveRightToHalfFull.sourceSlots), '[1]', 'leaves window 1 in workspace 1');
    assertEqual(JSON.stringify(moveRightToHalfFull.targetSlots), '[2,3]', 'places arriving window on the left side of workspace 2');
    assertEqual(moveRightToHalfFull.displacedWindowId, null, 'does not displace window 3 when workspace 2 has room');

    assertEqual(
        resolveDirectionalSwap({workspaces: [[1]], currentWsIndex: 0, focusedId: 1, direction: 'right'}),
        null,
        'lone window in final workspace does not append endless empty workspaces'
    );
    assertEqual(
        resolveDirectionalSwap({workspaces: [[1, 2], [3, 4]], currentWsIndex: 0, focusedId: 1, direction: 'left'}),
        null,
        'swap left at very first slot returns null'
    );
    cases += 1;

    assert(
        shouldSwapOnDragEnd({
            slots: [10, 20],
            draggedId: 10,
            draggedCenterX: 1400,
            workArea: {x: 0, width: 1920},
        }),
        'dragging left window past midpoint triggers swap'
    );
    assert(
        !shouldSwapOnDragEnd({
            slots: [10, 20],
            draggedId: 10,
            draggedCenterX: 500,
            workArea: {x: 0, width: 1920},
        }),
        'dragging left window within left half keeps order'
    );
    cases += 1;

    const gappedBorder = computeFocusBorderRect({
        frameRect: {x: 6, y: 38, width: 950, height: 1036},
        workArea: {x: 0, y: 32, width: 1920, height: 1048},
        outset: 3,
    });
    assertEqual(gappedBorder.x, 3, 'focus border expands outward by outset when gap allows');
    assertEqual(gappedBorder.y, 35, 'focus border expands vertically by outset when gap allows');
    assertEqual(gappedBorder.width, 956, 'focus border adds 2x outset width');

    const zeroGapBorder = computeFocusBorderRect({
        frameRect: {x: 0, y: 32, width: 1920, height: 1048},
        workArea: {x: 0, y: 32, width: 1920, height: 1048},
        outset: 3,
    });
    assertEqual(zeroGapBorder.x, 0, 'zero-gap focus border clamps x inside workArea');
    assertEqual(zeroGapBorder.width, 1920, 'zero-gap focus border clamps width inside workArea');
    cases += 1;

    return cases;
}
