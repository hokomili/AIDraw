import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { EDITOR_DENSITY, MACOS_EDITOR_WINDOW_CHROME } from '../../src/common/editor-layout';
import {
  assertUx01DecoratedFrameRelationStable,
  assertUx01WindowInsideWorkArea,
  assertUx01WindowMovedWithinCoordinateSpaces,
  assertUx01WindowStationaryWithinCoordinateSpaces,
  assertUx01WindowChromeSafeReporterEnvironment,
  buildUx01WindowChromeChildEnvironment,
  createUx01WindowGeometryDiagnostics,
  deriveUx01DecoratedFrameRelation,
  deriveUx01TrafficLightCenters,
  mapUx01FramePointToQuartzLocal,
  mapUx01RendererHitTargetToQuartzLocal,
  parseUx01NativeClickDelivery,
  parseUx01WindowDriverAction,
  parseUx01WindowDriverActivation,
  parseUx01WindowDriverInspection,
  parseUx01WindowDriverPreflight,
  resolveUx01WindowChromeAcceptance,
  UX01_WINDOW_CHROME_ASAR_HASH_ENV,
  UX01_WINDOW_CHROME_DISCOVERY_ENV,
  UX01_WINDOW_CHROME_EXE_HASH_ENV,
  UX01_WINDOW_CHROME_FAILURE_PREFIX,
  UX01_WINDOW_CHROME_FAILURE_ROOT_ENV,
  UX01_WINDOW_CHROME_PACKAGE_PREFIX,
  UX01_WINDOW_CHROME_PROFILE_ENV,
  UX01_WINDOW_CHROME_PROFILE_PREFIX,
  UX01_WINDOW_CHROME_SCENARIO,
  UX01_WINDOW_CHROME_UNSAFE_REPORT_ENVIRONMENTS,
  UX01_WINDOW_COORDINATE_SPACES,
} from '../../scripts/ux01-window-chrome-acceptance.mjs';

const execute = promisify(execFile);
const digest = 'A'.repeat(64);

function applicationReadiness(overrides: Record<string, unknown> = {}) {
  return {
    pid: 100,
    terminated: false,
    finishedLaunching: true,
    activationPolicy: 0,
    active: true,
    frontmostPid: 100,
    readyForInput: true,
    ...overrides,
  };
}

function environment(workspace: string, runId: string): NodeJS.ProcessEnv {
  return {
    AIDRAW_E2E_OUT_DIR: join(workspace, 'test-results', 'prepared-packages', `${UX01_WINDOW_CHROME_PACKAGE_PREFIX}${runId}`),
    [UX01_WINDOW_CHROME_PROFILE_ENV]: join(workspace, 'test-results', 'retained', `${UX01_WINDOW_CHROME_PROFILE_PREFIX}${runId}`),
    [UX01_WINDOW_CHROME_FAILURE_ROOT_ENV]: join(workspace, 'test-results', 'retained-failures', `${UX01_WINDOW_CHROME_FAILURE_PREFIX}${runId}`),
    [UX01_WINDOW_CHROME_EXE_HASH_ENV]: digest,
    [UX01_WINDOW_CHROME_ASAR_HASH_ENV]: digest.toLowerCase(),
  };
}

function inspection(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    pid: 100,
    postEventAccess: true,
    applicationReadiness: applicationReadiness(),
    windows: [{ windowId: 200, onScreen: true, bounds: { x: 203, y: 32, width: 1_514, height: 936 } }],
    buttonMetrics: {
      close: { width: 14, height: 14 },
      minimize: { offsetX: 20, width: 14, height: 14 },
      zoom: { offsetX: 40, width: 14, height: 14 },
    },
    ...overrides,
  };
}

function driverAction(action: 'click' | 'option-click' | 'drag') {
  return {
    version: 1,
    action,
    posted: true,
    postCallCompleted: true,
    deliveryAcknowledged: false,
    pid: 100,
    windowId: 200,
    applicationReadiness: applicationReadiness(),
    nativeBounds: { x: 203, y: 32, width: 1_514, height: 936 },
  };
}

function nativeClickDelivery(overrides: Record<string, unknown> = {}) {
  const event = (type: string) => ({
    type,
    isTrusted: true,
    targetMatched: true,
    button: 0,
    clientX: 1_400,
    clientY: 28,
  });
  return {
    version: 1,
    armed: true,
    completed: true,
    selector: 'button[aria-label="All open documents"]',
    events: ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(event),
    ...overrides,
  };
}

function rendererMeasurement(overrides: Record<string, unknown> = {}) {
  return {
    location: 'aidraw://app/index.html',
    content: { width: 1_520, height: 940, devicePixelRatio: 1 },
    outer: { x: 200, y: 30, width: 1_520, height: 940 },
    screen: { width: 1_920, height: 1_080, availLeft: 0, availTop: 30, availWidth: 1_920, availHeight: 960 },
    layout: {
      root: { clientWidth: 1_520, clientHeight: 940, scrollWidth: 1_520, scrollHeight: 940 },
      body: { clientWidth: 1_520, clientHeight: 940, scrollWidth: 1_520, scrollHeight: 940 },
    },
    ...overrides,
  };
}

describe('UX-01 exact-package native window-chrome preparation', () => {
  it('correlates one fresh prepared package, profile, failure root, selector, and exact hashes', () => {
    const workspace = resolve('synthetic-workspace');
    const runId = '20260814t120000z-10b5379-r1';
    const configured = resolveUx01WindowChromeAcceptance({ workspacePath: workspace, environment: environment(workspace, runId) });
    expect(configured).toMatchObject({
      workspace,
      runId,
      packageRoot: join(workspace, 'test-results', 'prepared-packages', `${UX01_WINDOW_CHROME_PACKAGE_PREFIX}${runId}`),
      profile: join(workspace, 'test-results', 'retained', `${UX01_WINDOW_CHROME_PROFILE_PREFIX}${runId}`),
      failureRoot: join(workspace, 'test-results', 'retained-failures', `${UX01_WINDOW_CHROME_FAILURE_PREFIX}${runId}`),
      executableSha256: digest,
      asarSha256: digest,
    });
    expect(configured.driverSource).toBe(join(workspace, 'scripts', 'macos-window-chrome-driver.m'));
    expect(configured.driverExecutable).toBe(join(configured.failureRoot, 'macos-window-chrome-driver'));
    expect(configured.playwrightOutput).toBe(join(configured.failureRoot, 'playwright'));
    expect(UX01_WINDOW_CHROME_SCENARIO).toContain('native traffic lights and drag/no-drag routing');
  });

  it('fails closed on uncorrelated or nested roots, reused-looking IDs, and wrong hashes', () => {
    const workspace = resolve('synthetic-workspace');
    const runId = '20260814t120000z-10b5379-r1';
    const valid = environment(workspace, runId);
    expect(() => resolveUx01WindowChromeAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [UX01_WINDOW_CHROME_PROFILE_ENV]: join(String(valid[UX01_WINDOW_CHROME_PROFILE_ENV]), 'nested') },
    })).toThrow(/direct child/);
    expect(() => resolveUx01WindowChromeAcceptance({
      workspacePath: workspace,
      environment: { ...valid, AIDRAW_E2E_OUT_DIR: join(workspace, 'test-results', 'prepared-packages', `${UX01_WINDOW_CHROME_PACKAGE_PREFIX}different-run`) },
    })).toThrow(/matching fresh/);
    expect(() => resolveUx01WindowChromeAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [UX01_WINDOW_CHROME_FAILURE_ROOT_ENV]: join(workspace, 'test-results', 'retained-failures', `${UX01_WINDOW_CHROME_FAILURE_PREFIX}different-run`) },
    })).toThrow(/matching fresh/);
    expect(() => resolveUx01WindowChromeAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [UX01_WINDOW_CHROME_PROFILE_ENV]: join(workspace, 'test-results', 'retained', `${UX01_WINDOW_CHROME_PROFILE_PREFIX}short`) },
    })).toThrow(/8-80/);
    expect(() => resolveUx01WindowChromeAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [UX01_WINDOW_CHROME_ASAR_HASH_ENV]: 'abc' },
    })).toThrow(/SHA-256/);
    expect(() => resolveUx01WindowChromeAcceptance({ workspacePath: workspace, environment: {} })).toThrow(/is required/);
  });

  it('parses one exact-owner Quartz window and maps native-frame controls through the observed decorated-frame relation', () => {
    expect(parseUx01WindowDriverPreflight({ version: 1, postEventAccess: true })).toEqual({ version: 1, postEventAccess: true });
    const parsed = parseUx01WindowDriverInspection(inspection());
    expect(parsed).toEqual(inspection());
    expect(MACOS_EDITOR_WINDOW_CHROME.trafficLightPosition).toEqual({ x: 12, y: 11 });
    const centers = deriveUx01TrafficLightCenters(parsed.buttonMetrics, {
      trafficLightPosition: MACOS_EDITOR_WINDOW_CHROME.trafficLightPosition,
      trafficLightReservedWidth: MACOS_EDITOR_WINDOW_CHROME.trafficLightReservedWidth,
      topbarHeight: EDITOR_DENSITY.topbarHeight,
    });
    expect(centers).toEqual({
      close: { x: 19, y: 18 },
      minimize: { x: 39, y: 18 },
      zoom: { x: 59, y: 18 },
    });
    const relation = deriveUx01DecoratedFrameRelation(parsed.windows[0], rendererMeasurement());
    expect(relation).toMatchObject({
      model: 'dynamic-contained-quartz-visible-frame',
      windowId: 200,
      nativeBounds: { x: 203, y: 32, width: 1_514, height: 936 },
      rendererOuter: { x: 200, y: 30, width: 1_520, height: 940 },
      insets: { left: 3, top: 2, right: 3, bottom: 2 },
      mappingUncertainty: { x: 2, y: 2, source: 'exact-driver-current-bounds-reinspection' },
    });
    expect(mapUx01FramePointToQuartzLocal(relation, centers.close)).toEqual({ x: 16, y: 16 });
    expect(mapUx01RendererHitTargetToQuartzLocal(relation, {
      region: 'no-drag',
      point: { x: 1_400, y: 28 },
      safeRect: { x: 1_396, y: 24, width: 8, height: 8 },
    })).toMatchObject({
      region: 'no-drag',
      point: { x: 1_397, y: 26 },
      rendererPoint: { x: 1_400, y: 28 },
    });
    expect(assertUx01WindowInsideWorkArea({
      outer: { x: 30, y: 40, width: 1_520, height: 940 },
      screen: { availLeft: 0, availTop: 0, availWidth: 1_920, availHeight: 1_080 },
    })).toBe(true);
    expect(parseUx01WindowDriverAction(driverAction('drag'))).toEqual(driverAction('drag'));
    expect(parseUx01WindowDriverAction(driverAction('option-click'))).toEqual(driverAction('option-click'));
    expect(parseUx01WindowDriverActivation({
      version: 1,
      activated: true,
      activationRequested: true,
      requestAccepted: true,
      pid: 100,
      windowId: 200,
      before: applicationReadiness({ active: false, frontmostPid: 90, readyForInput: false }),
      after: applicationReadiness(),
      windowBefore: inspection().windows[0],
      windowAfter: inspection().windows[0],
    })).toMatchObject({
      activated: true,
      activationRequested: true,
      pid: 100,
      windowId: 200,
      after: { readyForInput: true },
    });
    expect(parseUx01NativeClickDelivery(nativeClickDelivery(), {
      selector: 'button[aria-label="All open documents"]',
      safeRect: { x: 1_396, y: 24, width: 8, height: 8 },
    })).toEqual(nativeClickDelivery());
  });

  it('retains decoration changes during activation without admitting a different owner/window', () => {
    const activation = {
      version: 1, activated: true, activationRequested: true, requestAccepted: true, pid: 100, windowId: 200,
      before: applicationReadiness({ active: false, frontmostPid: 90, readyForInput: false }), after: applicationReadiness(),
      windowBefore: { ...inspection().windows[0], bounds: { x: 201, y: 31, width: 1518, height: 938 } },
      windowAfter: { ...inspection().windows[0], bounds: { x: 199, y: 30, width: 1522, height: 940 } },
    };
    expect(parseUx01WindowDriverActivation(activation)).toMatchObject({ windowBefore: activation.windowBefore, windowAfter: activation.windowAfter });
    expect(() => parseUx01WindowDriverActivation({ ...activation, windowAfter: { ...activation.windowAfter, windowId: 201 } })).toThrow(/frontmost exact owner/);
    expect(() => parseUx01WindowDriverActivation({ ...activation, after: applicationReadiness({ pid: 101 }) })).toThrow();
  });

  it('rejects ambiguous windows, malformed metrics/actions, and unsafe decorated-frame mappings', () => {
    expect(() => parseUx01WindowDriverPreflight({ version: 1, postEventAccess: 'yes' })).toThrow(/preflight contract/);
    expect(() => parseUx01WindowDriverInspection(inspection({ windows: [inspection().windows[0], { ...inspection().windows[0], windowId: 201 }] }))).toThrow(/ambiguous/);
    expect(() => parseUx01WindowDriverInspection(inspection({
      applicationReadiness: applicationReadiness({ active: false, readyForInput: true }),
    }))).toThrow(/inconsistent/);
    expect(() => parseUx01WindowDriverInspection(inspection({ buttonMetrics: { ...inspection().buttonMetrics, zoom: { offsetX: 100, width: 14, height: 14 } } }))).toThrow(/zoom button offset/);
    expect(() => deriveUx01TrafficLightCenters(inspection().buttonMetrics, {
      trafficLightPosition: { x: 60, y: 13 }, trafficLightReservedWidth: 84, topbarHeight: 56,
    })).toThrow(/do not fit/);
    expect(() => parseUx01WindowDriverAction({ ...driverAction('click'), posted: false })).toThrow(/did not confirm/);
    expect(() => parseUx01WindowDriverAction({ ...driverAction('click'), action: 'fullscreen-click' })).toThrow(/did not confirm/);
    expect(() => parseUx01WindowDriverAction({
      ...driverAction('click'),
      applicationReadiness: applicationReadiness({ active: false, readyForInput: false }),
    })).toThrow(/frontmost readiness/);
    expect(() => parseUx01WindowDriverActivation({
      version: 1,
      activated: true,
      activationRequested: true,
      requestAccepted: true,
      pid: 100,
      windowId: 200,
      before: applicationReadiness({ active: false, readyForInput: false }),
      after: applicationReadiness({ active: false, readyForInput: false }),
      windowBefore: inspection().windows[0],
      windowAfter: inspection().windows[0],
    })).toThrow(/frontmost exact owner/);
    expect(() => parseUx01NativeClickDelivery(nativeClickDelivery({
      events: nativeClickDelivery().events.map((event: Record<string, unknown>, index: number) => index === 4 ? { ...event, isTrusted: false } : event),
    }), {
      selector: 'button[aria-label="All open documents"]',
      safeRect: { x: 1_396, y: 24, width: 8, height: 8 },
    })).toThrow(/untrusted/);
    expect(() => parseUx01NativeClickDelivery(nativeClickDelivery({
      events: [...nativeClickDelivery().events].reverse(),
    }), {
      selector: 'button[aria-label="All open documents"]',
      safeRect: { x: 1_396, y: 24, width: 8, height: 8 },
    })).toThrow(/out of order/);
    expect(() => parseUx01NativeClickDelivery(nativeClickDelivery({
      events: nativeClickDelivery().events.map((event: Record<string, unknown>) => ({ ...event, clientX: 1_500 })),
    }), {
      selector: 'button[aria-label="All open documents"]',
      safeRect: { x: 1_396, y: 24, width: 8, height: 8 },
    })).toThrow(/safe hit-test rectangle/);
    const parsed = parseUx01WindowDriverInspection(inspection());
    expect(() => deriveUx01DecoratedFrameRelation(parsed.windows[0], rendererMeasurement({
      content: { width: 1_520, height: 940, devicePixelRatio: 2 },
    }))).toThrow(/DPR-1/);
    expect(() => deriveUx01DecoratedFrameRelation(parsed.windows[0], rendererMeasurement({
      screen: { width: 1_920, height: 1_080, availLeft: 1_920, availTop: 30, availWidth: 1_920, availHeight: 960 },
    }))).toThrow(/main-display/);
    expect(() => deriveUx01DecoratedFrameRelation(parsed.windows[0], rendererMeasurement({
      content: { width: 1_519, height: 940, devicePixelRatio: 1 },
    }))).toThrow(/viewport does not cover/);
    expect(() => deriveUx01DecoratedFrameRelation(parsed.windows[0], rendererMeasurement({
      layout: {
        root: { clientWidth: 1_520, clientHeight: 940, scrollWidth: 1_521, scrollHeight: 940 },
        body: { clientWidth: 1_520, clientHeight: 940, scrollWidth: 1_520, scrollHeight: 940 },
      },
    }))).toThrow(/cannot safely anchor/);
    expect(() => deriveUx01DecoratedFrameRelation(
      { ...parsed.windows[0], bounds: { x: 196, y: 30, width: 1_514, height: 936 } },
      rendererMeasurement(),
    )).toThrow(/not contained/);
    const relation = deriveUx01DecoratedFrameRelation(parsed.windows[0], rendererMeasurement());
    expect(() => mapUx01RendererHitTargetToQuartzLocal(relation, {
      region: 'drag', point: { x: 100, y: 28 }, safeRect: { x: 99, y: 27, width: 2, height: 2 },
    })).toThrow(/hit-target neighborhood/);
    expect(() => mapUx01FramePointToQuartzLocal(relation, { x: 3, y: 2 })).toThrow(/mapped-action-neighborhood/);
    expect(() => mapUx01FramePointToQuartzLocal({
      ...relation,
      insets: { ...relation.insets, left: 4 },
    }, { x: 100, y: 28 })).toThrow(/internally inconsistent/);
    expect(() => assertUx01WindowInsideWorkArea({
      outer: { x: 30, y: 40, width: 1_900, height: 1_050 },
      screen: { availLeft: 0, availTop: 0, availWidth: 1_920, availHeight: 1_080 },
    })).toThrow(/outside the renderer-reported work area/);
  });

  it('keeps raw Quartz/Blink measurements while deriving a contained visible-frame relation instead of equality', () => {
    const parsed = parseUx01WindowDriverInspection(inspection());
    const renderer = rendererMeasurement();
    const diagnostics = createUx01WindowGeometryDiagnostics(parsed, renderer);
    expect(diagnostics).toEqual({
      coordinateModel: {
        native: UX01_WINDOW_COORDINATE_SPACES.native,
        renderer: UX01_WINDOW_COORDINATE_SPACES.renderer,
        sharedBasis: 'electron-43-primary-screen-top-left-at-dpr-1',
        directBoundsEquality: false,
        dynamicDecoratedFrameRelationRequired: true,
      },
      native: parsed,
      renderer,
    });
    expect(diagnostics.native.windows[0].bounds).toEqual({ x: 203, y: 32, width: 1_514, height: 936 });
    expect(diagnostics.renderer.outer).toEqual({ x: 200, y: 30, width: 1_520, height: 940 });
    expect(deriveUx01DecoratedFrameRelation(diagnostics.native.windows[0], renderer).insets)
      .toEqual({ left: 3, top: 2, right: 3, bottom: 2 });
  });

  it('proves no-drag and drag movement independently in Quartz and Blink coordinate spaces', () => {
    const nativeBefore = inspection().windows[0];
    const rendererBefore = { x: 200, y: 30, width: 1_520, height: 940 };
    expect(assertUx01WindowStationaryWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, bounds: { x: 203, y: 32, width: 1_514, height: 936 } },
      rendererBefore,
      rendererAfter: { x: 200, y: 30, width: 1_520, height: 940 },
    })).toEqual({
      native: { x: 0, y: 0, width: 0, height: 0 },
      renderer: { x: 0, y: 0, width: 0, height: 0 },
    });

    expect(assertUx01WindowMovedWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, bounds: { x: 283, y: 32, width: 1_514, height: 936 } },
      rendererBefore,
      rendererAfter: { x: 280, y: 30, width: 1_520, height: 940 },
      requestedDelta: { x: 80, y: 0 },
    })).toEqual({
      native: { x: 80, y: 0, width: 0, height: 0 },
      renderer: { x: 80, y: 0, width: 0, height: 0 },
    });

    expect(() => assertUx01WindowMovedWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, bounds: { x: 203, y: 32, width: 1_514, height: 936 } },
      rendererBefore,
      rendererAfter: { x: 280, y: 30, width: 1_520, height: 940 },
      requestedDelta: { x: 80, y: 0 },
    })).toThrow(/native coordinate space/);
    expect(() => assertUx01WindowMovedWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, bounds: { x: 283, y: 32, width: 1_514, height: 936 } },
      rendererBefore,
      rendererAfter: { x: 120, y: 30, width: 1_520, height: 940 },
      requestedDelta: { x: 80, y: 0 },
    })).toThrow(/renderer coordinate space/);
    expect(() => assertUx01WindowMovedWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, bounds: { x: 288, y: 32, width: 1_514, height: 936 } },
      rendererBefore,
      rendererAfter: { x: 285, y: 30, width: 1_520, height: 940 },
      requestedDelta: { x: 80, y: 0 },
    })).toThrow(/native coordinate space/);
    expect(() => assertUx01WindowMovedWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, bounds: { x: 283, y: 32, width: 1_519, height: 936 } },
      rendererBefore,
      rendererAfter: { x: 280, y: 30, width: 1_520, height: 940 },
      requestedDelta: { x: 80, y: 0 },
    })).toThrow(/resized the window in native coordinate space/);
    expect(() => assertUx01WindowStationaryWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter: { ...nativeBefore, windowId: 201 },
      rendererBefore,
      rendererAfter: rendererBefore,
    })).toThrow(/window identity changed/);

    const beforeRelation = deriveUx01DecoratedFrameRelation(nativeBefore, rendererMeasurement());
    const afterRelation = deriveUx01DecoratedFrameRelation(
      { ...nativeBefore, bounds: { x: 283, y: 32, width: 1_514, height: 936 } },
      rendererMeasurement({ outer: { x: 280, y: 30, width: 1_520, height: 940 } }),
    );
    expect(assertUx01DecoratedFrameRelationStable(beforeRelation, afterRelation)).toEqual({
      left: 0, top: 0, right: 0, bottom: 0,
    });
    const driftedRelation = deriveUx01DecoratedFrameRelation(
      { ...nativeBefore, bounds: { x: 286, y: 32, width: 1_514, height: 936 } },
      rendererMeasurement({ outer: { x: 280, y: 30, width: 1_520, height: 940 } }),
    );
    expect(() => assertUx01DecoratedFrameRelationStable(beforeRelation, driftedRelation)).toThrow(/left inset changed/);
  });

  it('rejects a stale pre-target snapshot even when the moved window still has a valid decorated-frame relation', () => {
    const nativeBefore = inspection().windows[0];
    const nativeAfter = { ...nativeBefore, bounds: { ...nativeBefore.bounds, x: nativeBefore.bounds.x + 8 } };
    const rendererBefore = rendererMeasurement();
    const rendererAfter = rendererMeasurement({
      outer: { ...rendererBefore.outer, x: rendererBefore.outer.x + 8 },
    });
    const relationBefore = deriveUx01DecoratedFrameRelation(nativeBefore, rendererBefore);
    const relationAfter = deriveUx01DecoratedFrameRelation(nativeAfter, rendererAfter);
    expect(assertUx01DecoratedFrameRelationStable(relationBefore, relationAfter))
      .toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(() => assertUx01WindowStationaryWithinCoordinateSpaces({
      nativeBefore,
      nativeAfter,
      rendererBefore: rendererBefore.outer,
      rendererAfter: rendererAfter.outer,
    })).toThrow(/moved in native coordinate space/);
  });

  it('rejects ambient reporter outputs that could retain local credentials', () => {
    expect(assertUx01WindowChromeSafeReporterEnvironment({})).toBe(true);
    for (const name of ['PLAYWRIGHT_HTML_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JUNIT_OUTPUT_FILE', 'PLAYWRIGHT_BLOB_OUTPUT_DIR']) {
      expect(() => assertUx01WindowChromeSafeReporterEnvironment({ [name]: '/tmp/unsafe' })).toThrow(new RegExp(name));
    }
  });

  it('passes only explicit system and run identity values to compiler, controller, and package children', () => {
    const child = buildUx01WindowChromeChildEnvironment({
      HOME: '/Users/example',
      PATH: '/usr/bin:/bin',
      AIDRAW_E2E_OUT_DIR: '/workspace/test-results/prepared-packages/ux01-window-chrome-run-id',
      [UX01_WINDOW_CHROME_PROFILE_ENV]: '/workspace/test-results/retained/aidraw-e2e-ux01-window-chrome-run-id',
      [UX01_WINDOW_CHROME_FAILURE_ROOT_ENV]: '/workspace/test-results/retained-failures/ux01-window-chrome-native-run-id',
      [UX01_WINDOW_CHROME_EXE_HASH_ENV]: digest,
      [UX01_WINDOW_CHROME_ASAR_HASH_ENV]: digest,
      UNRELATED_SECRET: 'must-not-pass',
      ANTHROPIC_API_KEY: 'must-not-pass',
      SSH_AUTH_SOCK: '/must/not/pass',
      NODE_OPTIONS: '--inspect',
      PLAYWRIGHT_JSON_OUTPUT_FILE: '/must/not/pass',
    });
    expect(child).toMatchObject({
      HOME: '/Users/example',
      PATH: '/usr/bin:/bin',
      AIDRAW_E2E_UX01_WINDOW_CHROME_WRAPPER: '1',
      PLAYWRIGHT_NO_COPY_PROMPT: '1',
    });
    for (const name of ['UNRELATED_SECRET', 'ANTHROPIC_API_KEY', 'SSH_AUTH_SOCK', 'NODE_OPTIONS', 'PLAYWRIGHT_JSON_OUTPUT_FILE']) {
      expect(child).not.toHaveProperty(name);
    }
  });

  it('uses only public exact-PID macOS input/window APIs and no production testing backdoor', async () => {
    const config = await readFile(resolve('playwright.ux01-window-chrome.config.ts'), 'utf8');

    expect(config).toContain("reporter: [['list']]");
    expect(config).toContain("trace: 'off'");
    expect(config).toContain("screenshot: 'off'");
    expect(config).toContain("video: 'off'");
    expect(config).toContain("AIDRAW_E2E_UX01_WINDOW_CHROME_WRAPPER !== '1'");
    expect(config).not.toContain("['html'");
  });

  it('discovers exactly the dedicated window-chrome selector without creating any run root', async () => {
    const workspace = process.cwd();
    const runId = 'source-list-discovery-fixture';
    const configuredEnvironment = environment(workspace, runId);
    const roots = [
      configuredEnvironment.AIDRAW_E2E_OUT_DIR!,
      configuredEnvironment[UX01_WINDOW_CHROME_PROFILE_ENV]!,
      configuredEnvironment[UX01_WINDOW_CHROME_FAILURE_ROOT_ENV]!,
    ];
    for (const path of roots) expect(await access(path).then(() => true, () => false), `${path} must start absent`).toBe(false);
    const childEnvironment: NodeJS.ProcessEnv = {
      ...process.env,
      ...configuredEnvironment,
      [UX01_WINDOW_CHROME_DISCOVERY_ENV]: '1',
      PLAYWRIGHT_NO_COPY_PROMPT: '1',
    };
    delete childEnvironment.AIDRAW_E2E_LAUNCH_CONTEXT;
    for (const name of UX01_WINDOW_CHROME_UNSAFE_REPORT_ENVIRONMENTS) delete childEnvironment[name];
    const playwrightCli = resolve('node_modules', '@playwright', 'test', 'cli.js');
    const { stdout, stderr } = await execute(process.execPath, [
      playwrightCli,
      'test',
      '--config=playwright.ux01-window-chrome.config.ts',
      '--list',
      '--grep',
      UX01_WINDOW_CHROME_SCENARIO,
    ], { cwd: workspace, env: childEnvironment, maxBuffer: 4 * 1024 * 1024 });
    const listing = `${stdout}\n${stderr}`;
    expect(listing.split(UX01_WINDOW_CHROME_SCENARIO)).toHaveLength(2);
    expect(listing).toContain('Total: 1 test in 1 file');
    for (const path of roots) expect(await access(path).then(() => true, () => false), `${path} must remain absent`).toBe(false);
  });
});
