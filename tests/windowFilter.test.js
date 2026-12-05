import {getWindowId, isWindowEligible} from '../lib/windowFilter.js';

function makeMockWindow(overrides = {}) {
    return {
        id: 1,
        minimized: false,
        fullscreen: false,
        get_id: () => overrides.id ?? 1,
        is_override_redirect: () => overrides.overrideRedirect ?? false,
        get_window_type: () => overrides.windowType ?? 0,
        get_transient_for: () => overrides.transientFor ?? null,
        is_skip_taskbar: () => overrides.skipTaskbar ?? false,
        is_on_all_workspaces: () => overrides.onAllWorkspaces ?? false,
        allows_resize: () => overrides.allowsResize ?? true,
        allows_move: () => overrides.allowsMove ?? true,
        ...overrides,
    };
}

/**
 * Run unit tests for window eligibility filtering.
 *
 * @param {{assert: Function, assertEqual: Function}} assertions Assertion helpers.
 * @returns {number} Number of executed test cases.
 */
export function runWindowFilterTests({assert, assertEqual}) {
    let cases = 0;
    const floating = new Set([42]);

    assertEqual(getWindowId(makeMockWindow({id: 7})), 7, 'getWindowId uses get_id');
    assert(isWindowEligible(makeMockWindow({id: 7}), floating), 'standard normal window is eligible');
    assert(
        isWindowEligible(
            makeMockWindow({
                id: 8,
                maximized_horizontally: true,
                maximized_vertically: true,
                allowsResize: false,
                allowsMove: false,
                resizeable: true,
            }),
            floating
        ),
        'maximized resizable window (like Firefox/Calendar on launch) remains eligible'
    );
    cases += 1;

    assert(!isWindowEligible(makeMockWindow({id: 42}), floating), 'floating window is excluded');
    assert(!isWindowEligible(makeMockWindow({minimized: true}), floating), 'minimized window is excluded');
    assert(!isWindowEligible(makeMockWindow({fullscreen: true}), floating), 'fullscreen window is excluded');
    assert(!isWindowEligible(makeMockWindow({transientFor: {}}), floating), 'transient modal is excluded');
    assert(!isWindowEligible(makeMockWindow({windowType: 3}), floating), 'non-normal window type is excluded');
    assert(!isWindowEligible(makeMockWindow({skipTaskbar: true}), floating), 'skip-taskbar window is excluded');
    assert(!isWindowEligible(makeMockWindow({onAllWorkspaces: true}), floating), 'pinned all-workspace window is excluded');
    assert(!isWindowEligible(makeMockWindow({allowsResize: false}), floating), 'non-resizable window is excluded');
    cases += 1;

    return cases;
}
