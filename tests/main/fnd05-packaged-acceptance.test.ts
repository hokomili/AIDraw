import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  assertFnd05OwnedProcessShape,
  assertFnd05EvidenceRedacted,
  assertFnd05DebuggerDetachProof,
  assertFnd05UnresponsiveSafeReporterEnvironment,
  classifyFnd05DebuggerDetachCommandObservation,
  classifyFnd05UnresponsiveFailureStage,
  FND05_PACKAGED_ASAR_HASH_ENV,
  FND05_PACKAGED_EXE_HASH_ENV,
  FND05_PACKAGED_FILES,
  FND05_PACKAGED_PROFILE_ENV,
  FND05_UNRESPONSIVE_ASAR_HASH_ENV,
  FND05_UNRESPONSIVE_CONFIRMATION_MARGIN_MS,
  FND05_UNRESPONSIVE_CONFIRMATION_MARKER,
  FND05_UNRESPONSIVE_CONFIRMATION_WAIT_MS,
  FND05_UNRESPONSIVE_DEBUGGER_DETACH_DEADLINE_MS,
  FND05_UNRESPONSIVE_DEBUGGER_DETACH_TIMEOUT_MS,
  FND05_UNRESPONSIVE_DISCOVERY_ENV,
  FND05_UNRESPONSIVE_EXE_HASH_ENV,
  FND05_UNRESPONSIVE_FAILURE_PREFIX,
  FND05_UNRESPONSIVE_FAILURE_ROOT_ENV,
  FND05_UNRESPONSIVE_INPUT_ACK_BUDGET_MS,
  FND05_UNRESPONSIVE_INPUT_ADMISSION_WAIT_MS,
  FND05_UNRESPONSIVE_INPUT_EVENT,
  FND05_UNRESPONSIVE_OBSERVATION_MS,
  FND05_UNRESPONSIVE_PACKAGE_PREFIX,
  FND05_UNRESPONSIVE_PACKAGED_SCENARIO,
  FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS,
  FND05_UNRESPONSIVE_POLICY_GRACE_MS,
  FND05_UNRESPONSIVE_POST_REPLACEMENT_MARGIN_MS,
  FND05_UNRESPONSIVE_PROFILE_ENV,
  FND05_UNRESPONSIVE_PROFILE_PREFIX,
  FND05_UNRESPONSIVE_REPLACEMENT_WAIT_MS,
  FND05_UNRESPONSIVE_STALL_EXPRESSION,
  FND05_UNRESPONSIVE_STALL_MS,
  FND05_UNRESPONSIVE_UNSAFE_REPORT_ENVIRONMENTS,
  observeFnd05DeliberatePageCrash,
  parseFnd05OwnedProcesses,
  redactFnd05FailureText,
  resolveFnd05PackagedAcceptance,
  resolveFnd05UnresponsiveAcceptance,
} from '../../scripts/fnd05-packaged-acceptance.mjs';
import { EDITOR_RENDERER_UNRESPONSIVE_GRACE_MS } from '../../src/main/editor-window-lifecycle';

const digest = 'A'.repeat(64);
const execute = promisify(execFile);

function environment(profile: string): NodeJS.ProcessEnv {
  return {
    [FND05_PACKAGED_PROFILE_ENV]: profile,
    [FND05_PACKAGED_EXE_HASH_ENV]: digest,
    [FND05_PACKAGED_ASAR_HASH_ENV]: digest.toLowerCase(),
  };
}

function unresponsiveEnvironment(workspace: string, runId: string): NodeJS.ProcessEnv {
  return {
    AIDRAW_E2E_OUT_DIR: join(workspace, 'test-results', 'prepared-packages', `${FND05_UNRESPONSIVE_PACKAGE_PREFIX}${runId}`),
    [FND05_UNRESPONSIVE_PROFILE_ENV]: join(workspace, 'test-results', 'retained', `${FND05_UNRESPONSIVE_PROFILE_PREFIX}${runId}`),
    [FND05_UNRESPONSIVE_FAILURE_ROOT_ENV]: join(workspace, 'test-results', 'retained-failures', `${FND05_UNRESPONSIVE_FAILURE_PREFIX}${runId}`),
    [FND05_UNRESPONSIVE_EXE_HASH_ENV]: digest,
    [FND05_UNRESPONSIVE_ASAR_HASH_ENV]: digest.toLowerCase(),
  };
}

describe('FND-05 retained exact-package acceptance boundary', () => {
  it('requires one immutable direct-child retained profile and exact package hashes', () => {
    const workspace = resolve('synthetic-workspace');
    const profile = join(workspace, 'test-results', 'retained', 'aidraw-e2e-fnd05-stale-renderer-20260814t120000z');
    const resolved = resolveFnd05PackagedAcceptance({ workspacePath: workspace, environment: environment(profile) });
    expect(resolved).toMatchObject({ workspace, profile, runId: '20260814t120000z', executableSha256: digest, asarSha256: digest });
    expect(resolved.paths.ownerConnection).toBe(join(profile, FND05_PACKAGED_FILES.ownerConnection));
    expect(resolved.paths.relaunchConnection).not.toBe(resolved.paths.ownerConnection);
  });

  it('fails closed for a default, nested, reused-looking, or underdeclared profile/hash contract', () => {
    const workspace = resolve('synthetic-workspace');
    const valid = join(workspace, 'test-results', 'retained', 'aidraw-e2e-fnd05-stale-renderer-20260814t120000z');
    expect(() => resolveFnd05PackagedAcceptance({ workspacePath: workspace, environment: environment(join(workspace, 'Default')) })).toThrow(/direct child/);
    expect(() => resolveFnd05PackagedAcceptance({ workspacePath: workspace, environment: environment(join(valid, 'nested')) })).toThrow(/direct child/);
    expect(() => resolveFnd05PackagedAcceptance({ workspacePath: workspace, environment: environment(join(workspace, 'test-results', 'retained', 'aidraw-e2e-fnd05-stale-renderer-short')) })).toThrow(/8-80/);
    expect(() => resolveFnd05PackagedAcceptance({ workspacePath: workspace, environment: { ...environment(valid), [FND05_PACKAGED_ASAR_HASH_ENV]: 'abc' } })).toThrow(/SHA-256/);
    expect(() => resolveFnd05PackagedAcceptance({ workspacePath: workspace, environment: {} })).toThrow(/is required/);
  });

  it('finds only processes carrying the exact run-owned profile and reports renderer identity separately', () => {
    const profile = resolve('test-results/retained/aidraw-e2e-fnd05-stale-renderer-20260814t120000z');
    const table = [
      ` 100 1 /candidate/AIDraw --user-data-dir=${profile}`,
      ` 101 100 /candidate/AIDraw Helper --type=renderer --user-data-dir=${profile}`,
      ` 102 100 /candidate/AIDraw Helper --type=gpu-process --user-data-dir=${profile}`,
      ` 103 100 /candidate/AIDraw Helper --type=renderer --user-data-dir=${profile}-sibling`,
      ' 999 1 /candidate/AIDraw --user-data-dir=/Users/example/Library/Application Support/AIDraw',
    ].join('\n');
    expect(parseFnd05OwnedProcesses(table, profile)).toEqual([
      { pid: 100, ppid: 1, type: 'browser' },
      { pid: 101, ppid: 100, type: 'renderer' },
      { pid: 102, ppid: 100, type: 'gpu-process' },
    ]);
  });

  it('redacts live values and rejects secret-bearing retained evidence', () => {
    const secret = 'fnd05-private-token-value';
    const failure = redactFnd05FailureText(`Authorization: Bearer ${secret}; token=${secret}`, [secret]);
    expect(failure).not.toContain(secret);
    expect(assertFnd05EvidenceRedacted(JSON.stringify({ status: 'failed', failure }), [secret])).toBe(true);
    expect(() => assertFnd05EvidenceRedacted(JSON.stringify({ token: secret }), [secret])).toThrow(/secret-bearing/);
    expect(() => assertFnd05EvidenceRedacted(JSON.stringify({ detail: `Bearer ${secret}` }), [secret])).toThrow(/secret-bearing/);
  });

  it('accepts only a positively observed deliberate crash and its expected command settlement', async () => {
    await expect(observeFnd05DeliberatePageCrash(Promise.resolve(), Promise.resolve())).resolves.toEqual({ crashObserved: true, command: 'resolved' });
    await expect(observeFnd05DeliberatePageCrash(
      Promise.resolve(),
      Promise.reject(new Error('cdpSession.send: Protocol error (Page.crash): Target closed')),
    )).resolves.toEqual({ crashObserved: true, command: 'rejected-after-crash' });
    await expect(observeFnd05DeliberatePageCrash(
      Promise.resolve(),
      Promise.reject(new Error('cdpSession.send: Page crashed')),
    )).resolves.toEqual({ crashObserved: true, command: 'rejected-after-crash' });
  });

  it('does not swallow an unrelated Page.crash protocol failure', async () => {
    await expect(observeFnd05DeliberatePageCrash(
      Promise.resolve(),
      Promise.reject(new Error('cdpSession.send: Protocol error (Page.crash): Permission denied')),
    )).rejects.toThrow(/unrelated reason:.*Permission denied/);
    await expect(observeFnd05DeliberatePageCrash(
      Promise.resolve(),
      Promise.reject(new Error('cdpSession.send: Protocol error (Page.crash): Permission denied: Target closed')),
    )).rejects.toThrow(/unrelated reason:.*Permission denied/);
  });

  it('requires the crash event even when the Page.crash command reports target closure', async () => {
    await expect(observeFnd05DeliberatePageCrash(
      Promise.reject(new Error('page.waitForEvent: Page closed before a crash event')),
      Promise.reject(new Error('cdpSession.send: Protocol error (Page.crash): Target closed')),
    )).rejects.toThrow(/not positively observed:.*Page closed/);
  });

  it('correlates one fresh prepared package, profile, failure root, selector, and exact hashes for the alive-hang route', () => {
    const workspace = resolve('synthetic-workspace');
    const runId = '20260814t120000z-a3e4de5-r1';
    const configured = resolveFnd05UnresponsiveAcceptance({ workspacePath: workspace, environment: unresponsiveEnvironment(workspace, runId) });
    expect(configured).toMatchObject({
      workspace,
      runId,
      packageRoot: join(workspace, 'test-results', 'prepared-packages', `${FND05_UNRESPONSIVE_PACKAGE_PREFIX}${runId}`),
      profile: join(workspace, 'test-results', 'retained', `${FND05_UNRESPONSIVE_PROFILE_PREFIX}${runId}`),
      failureRoot: join(workspace, 'test-results', 'retained-failures', `${FND05_UNRESPONSIVE_FAILURE_PREFIX}${runId}`),
      executableSha256: digest,
      asarSha256: digest,
    });
    expect(configured.playwrightOutput).toBe(join(configured.failureRoot, 'playwright'));
    expect(FND05_UNRESPONSIVE_PACKAGED_SCENARIO).toContain('exact package replaces one persistently unresponsive renderer');
  });

  it('fails closed on uncorrelated output/failure roots, nested profiles, and wrong hashes', () => {
    const workspace = resolve('synthetic-workspace');
    const runId = '20260814t120000z-a3e4de5-r1';
    const valid = unresponsiveEnvironment(workspace, runId);
    expect(() => resolveFnd05UnresponsiveAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [FND05_UNRESPONSIVE_PROFILE_ENV]: join(String(valid[FND05_UNRESPONSIVE_PROFILE_ENV]), 'nested') },
    })).toThrow(/direct child/);
    expect(() => resolveFnd05UnresponsiveAcceptance({
      workspacePath: workspace,
      environment: { ...valid, AIDRAW_E2E_OUT_DIR: join(workspace, 'test-results', 'prepared-packages', `${FND05_UNRESPONSIVE_PACKAGE_PREFIX}other-run`) },
    })).toThrow(/matching fresh/);
    expect(() => resolveFnd05UnresponsiveAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [FND05_UNRESPONSIVE_FAILURE_ROOT_ENV]: join(workspace, 'test-results', 'retained-failures', `${FND05_UNRESPONSIVE_FAILURE_PREFIX}other-run`) },
    })).toThrow(/matching fresh/);
    expect(() => resolveFnd05UnresponsiveAcceptance({
      workspacePath: workspace,
      environment: { ...valid, [FND05_UNRESPONSIVE_EXE_HASH_ENV]: 'not-a-digest' },
    })).toThrow(/SHA-256/);
    expect(() => resolveFnd05UnresponsiveAcceptance({ workspacePath: workspace, environment: {} })).toThrow(/is required/);
  });

  it('requires one exact owner and one direct-child renderer for the declared profile', () => {
    const rows = [
      { pid: 100, ppid: 1, type: 'browser' },
      { pid: 101, ppid: 100, type: 'renderer' },
      { pid: 102, ppid: 100, type: 'gpu-process' },
    ];
    expect(assertFnd05OwnedProcessShape(rows, 100)).toEqual({ ownerPid: 100, rendererPid: 101 });
    expect(assertFnd05OwnedProcessShape([{ pid: 100, ppid: 1, type: 'browser' }, { pid: 201, ppid: 100, type: 'renderer' }], 100, 101)).toEqual({ ownerPid: 100, rendererPid: 201 });
    expect(() => assertFnd05OwnedProcessShape([...rows, { pid: 103, ppid: 100, type: 'renderer' }], 100)).toThrow(/one expected owner/);
    expect(() => assertFnd05OwnedProcessShape([{ pid: 100, ppid: 1, type: 'browser' }, { pid: 101, ppid: 999, type: 'renderer' }], 100)).toThrow(/direct-child renderer/);
    expect(() => assertFnd05OwnedProcessShape(rows, 999)).toThrow(/one expected owner/);
  });

  it('binds the bounded stall to a complete pre-ACK debugger detach and classifies bounded post-detach command observations', () => {
    expect(FND05_UNRESPONSIVE_POLICY_GRACE_MS).toBe(EDITOR_RENDERER_UNRESPONSIVE_GRACE_MS);
    expect(FND05_UNRESPONSIVE_OBSERVATION_MS).toBeLessThan(FND05_UNRESPONSIVE_POLICY_GRACE_MS);
    expect(FND05_UNRESPONSIVE_INPUT_ACK_BUDGET_MS).toBe(15_000);
    expect(FND05_UNRESPONSIVE_INPUT_ADMISSION_WAIT_MS).toBeLessThan(FND05_UNRESPONSIVE_OBSERVATION_MS);
    expect(FND05_UNRESPONSIVE_DEBUGGER_DETACH_TIMEOUT_MS).toBe(2_000);
    expect(FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS).toBe(2_000);
    expect(FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS).toBeLessThan(FND05_UNRESPONSIVE_POLICY_GRACE_MS);
    expect(FND05_UNRESPONSIVE_DEBUGGER_DETACH_DEADLINE_MS).toBe(
      FND05_UNRESPONSIVE_OBSERVATION_MS
        + FND05_UNRESPONSIVE_INPUT_ADMISSION_WAIT_MS
        + FND05_UNRESPONSIVE_DEBUGGER_DETACH_TIMEOUT_MS,
    );
    expect(FND05_UNRESPONSIVE_DEBUGGER_DETACH_DEADLINE_MS).toBeLessThan(FND05_UNRESPONSIVE_INPUT_ACK_BUDGET_MS);
    expect(FND05_UNRESPONSIVE_CONFIRMATION_WAIT_MS).toBe(
      FND05_UNRESPONSIVE_INPUT_ACK_BUDGET_MS
        + FND05_UNRESPONSIVE_POLICY_GRACE_MS
        + FND05_UNRESPONSIVE_CONFIRMATION_MARGIN_MS,
    );
    expect(FND05_UNRESPONSIVE_STALL_MS).toBe(
      FND05_UNRESPONSIVE_DEBUGGER_DETACH_DEADLINE_MS
        + FND05_UNRESPONSIVE_CONFIRMATION_WAIT_MS
        + FND05_UNRESPONSIVE_REPLACEMENT_WAIT_MS
        + FND05_UNRESPONSIVE_POST_REPLACEMENT_MARGIN_MS,
    );
    expect(FND05_UNRESPONSIVE_STALL_MS).toBe(65_000);
    expect(FND05_UNRESPONSIVE_STALL_EXPRESSION).toContain('performance.now()');
    expect(FND05_UNRESPONSIVE_STALL_EXPRESSION).toContain(String(FND05_UNRESPONSIVE_STALL_MS));
    expect(FND05_UNRESPONSIVE_STALL_EXPRESSION).not.toMatch(/aidraw|ipc|preload|fetch|WebSocket|Page\.crash/);
    const proof = {
      originalRendererAliveBeforeStall: true,
      originalRendererResponsiveBeforeStall: true,
      commandPendingDuringObservation: true,
      originalRendererAliveDuringObservation: true,
      sameOwnerMcpResponsiveDuringObservation: true,
      inputAdmission: 'ack-pending' as const,
      productConfirmationAbsentThroughDebuggerDetach: true,
      allDebuggerAttachmentsDetached: true,
      debuggerDetachedElapsedMs: FND05_UNRESPONSIVE_DEBUGGER_DETACH_DEADLINE_MS - 1,
      ownerAliveAfterDebuggerDetach: true,
      sameOwnerMcpResponsiveAfterDebuggerDetach: true,
    };
    expect(assertFnd05DebuggerDetachProof(proof)).toMatchObject({
      allDebuggerAttachmentsDetached: true,
      ownerAliveAfterDebuggerDetach: true,
    });
    expect(classifyFnd05DebuggerDetachCommandObservation(
      { status: 'rejected', reason: new Error('cdpSession.send: Protocol error (Runtime.evaluate): Target closed') },
      'Runtime.evaluate',
      proof,
    )).toEqual({ method: 'Runtime.evaluate', command: 'rejected-after-debugger-detach' });
    expect(classifyFnd05DebuggerDetachCommandObservation(
      { status: 'pending', observedForMs: FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS },
      'Runtime.evaluate',
      proof,
    )).toEqual({
      method: 'Runtime.evaluate',
      command: 'pending-after-debugger-detach',
      observedForMs: FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS,
    });
    expect(classifyFnd05DebuggerDetachCommandObservation(
      { status: 'resolved' },
      'Input.dispatchKeyEvent',
      { ...proof, inputAdmission: 'admitted' },
    )).toEqual({ method: 'Input.dispatchKeyEvent', command: 'resolved-after-browser-admission' });
    expect(classifyFnd05DebuggerDetachCommandObservation(
      { status: 'rejected', reason: new Error('cdpSession.send: Target page, context or browser has been closed') },
      'Input.dispatchKeyEvent',
      proof,
    )).toEqual({ method: 'Input.dispatchKeyEvent', command: 'rejected-after-debugger-detach' });
    expect(classifyFnd05DebuggerDetachCommandObservation(
      { status: 'pending', observedForMs: FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS },
      'Input.dispatchKeyEvent',
      proof,
    )).toEqual({
      method: 'Input.dispatchKeyEvent',
      command: 'pending-after-debugger-detach',
      observedForMs: FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS,
    });
    expect(() => classifyFnd05DebuggerDetachCommandObservation({ status: 'resolved' }, 'Runtime.evaluate', proof)).toThrow(/resolved unexpectedly/);
    expect(() => classifyFnd05DebuggerDetachCommandObservation(
      { status: 'pending', observedForMs: FND05_UNRESPONSIVE_POST_DETACH_COMMAND_OBSERVATION_MS - 1 },
      'Runtime.evaluate',
      proof,
    )).toThrow(/exact bounded post-detach interval/);
    expect(() => classifyFnd05DebuggerDetachCommandObservation(
      { status: 'rejected', reason: new Error('cdpSession.send: Protocol error (Runtime.evaluate): Permission denied: Target closed') },
      'Runtime.evaluate',
      proof,
    )).toThrow(/unrelated reason/);
    expect(() => assertFnd05DebuggerDetachProof({ ...proof, debuggerDetachedElapsedMs: FND05_UNRESPONSIVE_DEBUGGER_DETACH_DEADLINE_MS + 1 })).toThrow(/before the ACK deadline/);
    expect(() => assertFnd05DebuggerDetachProof({ ...proof, productConfirmationAbsentThroughDebuggerDetach: false })).toThrow(/complete debugger detach/);
    expect(() => assertFnd05DebuggerDetachProof({ ...proof, sameOwnerMcpResponsiveAfterDebuggerDetach: false })).toThrow(/same-owner continuity/);
  });

  it('uses one exact-target benign input ACK stimulus and classifies private failure progress without overclaiming', () => {
    expect(FND05_UNRESPONSIVE_INPUT_EVENT).toEqual({
      type: 'rawKeyDown',
      key: 'F24',
      code: 'F24',
      modifiers: 0,
      windowsVirtualKeyCode: 135,
      nativeVirtualKeyCode: 0,
      autoRepeat: false,
      isKeypad: false,
    });
    expect(Object.isFrozen(FND05_UNRESPONSIVE_INPUT_EVENT)).toBe(true);
    expect(FND05_UNRESPONSIVE_CONFIRMATION_MARKER).toBe(
      `AIDraw editor recovery: renderer remained unresponsive for ${EDITOR_RENDERER_UNRESPONSIVE_GRACE_MS} ms. The editor was detached without replacing canonical engine state.`,
    );
    expect(classifyFnd05UnresponsiveFailureStage()).toBe('pre-input-stimulus');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'rejected' })).toBe('input-stimulus-not-admitted');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'unexpected' as never })).toBe('input-stimulus-admission-unconfirmed');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'ack-pending' })).toBe('debugger-detach-not-completed');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'admitted', allDebuggerAttachmentsDetached: true })).toBe('product-unresponsive-confirmation-not-observed');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'admitted', allDebuggerAttachmentsDetached: true, productUnresponsiveConfirmationObserved: true })).toBe('replacement-not-admitted');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'admitted', allDebuggerAttachmentsDetached: true, productUnresponsiveConfirmationObserved: true, replacementProcessAdmitted: true })).toBe('debugger-transport-reconnect-not-completed');
    expect(classifyFnd05UnresponsiveFailureStage({ inputAdmission: 'ack-pending', allDebuggerAttachmentsDetached: true, productUnresponsiveConfirmationObserved: true, replacementProcessAdmitted: true, debuggerTransportReconnected: true, replacementAdmitted: true })).toBe('post-replacement-assertion');
  });

  it('keeps retired persistent stores absent and rejects evidence-capable reporters', () => {
    expect(FND05_PACKAGED_FILES.retiredProviderStore).toBe(join('credentials', 'generation.json'));
    expect(FND05_PACKAGED_FILES.retiredAuthorityStore).toBe(join('credentials', 'mcp-token.json'));
    expect(assertFnd05UnresponsiveSafeReporterEnvironment({})).toBe(true);
    for (const name of ['PLAYWRIGHT_HTML_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JUNIT_OUTPUT_FILE', 'PLAYWRIGHT_BLOB_OUTPUT_DIR']) {
      expect(() => assertFnd05UnresponsiveSafeReporterEnvironment({ [name]: '/tmp/unsafe' })).toThrow(new RegExp(name));
    }
  });

  it('orders the exact-target stall and benign input before product confirmation and keeps the wrapper private and graceful-only', async () => {
    const [config, electronPackageText] = await Promise.all([
      readFile(resolve('playwright.fnd05-unresponsive.config.ts'), 'utf8'),
      readFile(resolve('node_modules/electron/package.json'), 'utf8'),
    ]);
    expect(JSON.parse(electronPackageText)).toMatchObject({ version: '43.8.1' });
    expect(config).toContain("reporter: [['list']]");
    expect(config).toContain("trace: 'off'");
    expect(config).toContain("screenshot: 'off'");
    expect(config).toContain("video: 'off'");
    expect(config).toContain("AIDRAW_E2E_FND05_UNRESPONSIVE_WRAPPER !== '1'");
    expect(config).not.toContain("['html'");
  });

  it('discovers exactly the dedicated alive-hang selector through real Playwright without creating run roots', async () => {
    const workspace = process.cwd();
    const runId = 'source-list-discovery-fixture';
    const configuredEnvironment = unresponsiveEnvironment(workspace, runId);
    const packageRoot = configuredEnvironment.AIDRAW_E2E_OUT_DIR!;
    const profile = configuredEnvironment[FND05_UNRESPONSIVE_PROFILE_ENV]!;
    const failureRoot = configuredEnvironment[FND05_UNRESPONSIVE_FAILURE_ROOT_ENV]!;
    const roots = [packageRoot, profile, failureRoot];
    for (const path of roots) expect(await access(path).then(() => true, () => false), `${path} must start absent`).toBe(false);

    const childEnvironment: NodeJS.ProcessEnv = {
      ...process.env,
      ...configuredEnvironment,
      [FND05_UNRESPONSIVE_DISCOVERY_ENV]: '1',
      PLAYWRIGHT_NO_COPY_PROMPT: '1',
    };
    delete childEnvironment.AIDRAW_E2E_FND05_UNRESPONSIVE_WRAPPER;
    delete childEnvironment.AIDRAW_E2E_LAUNCH_CONTEXT;
    for (const name of FND05_UNRESPONSIVE_UNSAFE_REPORT_ENVIRONMENTS) delete childEnvironment[name];

    const playwrightCli = resolve('node_modules', '@playwright', 'test', 'cli.js');
    const { stdout, stderr } = await execute(process.execPath, [
      playwrightCli,
      'test',
      '--config=playwright.fnd05-unresponsive.config.ts',
      '--list',
      '--grep',
      FND05_UNRESPONSIVE_PACKAGED_SCENARIO,
    ], { cwd: workspace, env: childEnvironment, maxBuffer: 4 * 1024 * 1024 });
    const listing = `${stdout}\n${stderr}`;
    expect(listing).not.toContain('First argument must use the object destructuring pattern');
    expect(listing.split(FND05_UNRESPONSIVE_PACKAGED_SCENARIO)).toHaveLength(2);
    expect(listing).toContain('Total: 1 test in 1 file');
    for (const path of roots) expect(await access(path).then(() => true, () => false), `${path} must remain absent`).toBe(false);
  });
});
