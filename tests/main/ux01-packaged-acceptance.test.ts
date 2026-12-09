import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import {
  assertUx01ContentSizeRequest,
  assertUx01EvidenceRedacted,
  assertUx01SafeReporterEnvironment,
  parseUx01WindowMeasurement,
  parseUx01OwnedProcesses,
  redactUx01FailureText,
  resolveUx01PackagedAcceptance,
  UX01_PACKAGED_ASAR_HASH_ENV,
  UX01_PACKAGED_EXE_HASH_ENV,
  UX01_PACKAGED_FAILURE_ROOT_ENV,
  UX01_PACKAGED_FAILURE_PREFIX,
  UX01_PACKAGED_FILES,
  UX01_PACKAGED_PROFILE_ENV,
  UX01_PACKAGED_SCREENSHOTS,
} from '../../scripts/ux01-packaged-acceptance.mjs';

const digest = 'A'.repeat(64);

function environment(profile: string): NodeJS.ProcessEnv {
  const workspace = resolve('synthetic-workspace');
  const runId = profile.slice(profile.lastIndexOf('aidraw-e2e-ux01-density-') + 'aidraw-e2e-ux01-density-'.length);
  return {
    [UX01_PACKAGED_PROFILE_ENV]: profile,
    [UX01_PACKAGED_FAILURE_ROOT_ENV]: join(workspace, 'test-results', 'retained-failures', `${UX01_PACKAGED_FAILURE_PREFIX}${runId}`),
    [UX01_PACKAGED_EXE_HASH_ENV]: digest,
    [UX01_PACKAGED_ASAR_HASH_ENV]: digest.toLowerCase(),
  };
}

describe('UX-01 retained exact-package acceptance boundary', () => {

  it('requires one immutable direct-child retained profile and exact package hashes', () => {
    const workspace = resolve('synthetic-workspace');
    const profile = join(workspace, 'test-results', 'retained', 'aidraw-e2e-ux01-density-20260814t120000z');
    const resolved = resolveUx01PackagedAcceptance({ workspacePath: workspace, environment: environment(profile) });
    expect(resolved).toMatchObject({ workspace, profile, runId: '20260814t120000z', executableSha256: digest, asarSha256: digest });
    expect(resolved.failureRoot).toBe(join(workspace, 'test-results', 'retained-failures', 'ux01-density-native-20260814t120000z'));
    expect(resolved.playwrightOutput).toBe(join(resolved.failureRoot, 'playwright'));
    expect(resolved.paths.ownerConnection).toBe(join(profile, UX01_PACKAGED_FILES.ownerConnection));
    expect(resolved.screenshots).toEqual(UX01_PACKAGED_SCREENSHOTS.map((file) => join(profile, file)));
    expect(new Set(resolved.screenshots).size).toBe(4);
  });

  it('fails closed for a default, nested, reused-looking, or underdeclared profile/hash contract', () => {
    const workspace = resolve('synthetic-workspace');
    const valid = join(workspace, 'test-results', 'retained', 'aidraw-e2e-ux01-density-20260814t120000z');
    expect(() => resolveUx01PackagedAcceptance({ workspacePath: workspace, environment: environment(join(workspace, 'Default')) })).toThrow(/direct child/);
    expect(() => resolveUx01PackagedAcceptance({ workspacePath: workspace, environment: environment(join(valid, 'nested')) })).toThrow(/direct child/);
    expect(() => resolveUx01PackagedAcceptance({ workspacePath: workspace, environment: environment(join(workspace, 'test-results', 'retained', 'aidraw-e2e-ux01-density-short')) })).toThrow(/8-80/);
    expect(() => resolveUx01PackagedAcceptance({ workspacePath: workspace, environment: { ...environment(valid), [UX01_PACKAGED_ASAR_HASH_ENV]: 'abc' } })).toThrow(/SHA-256/);
    expect(() => resolveUx01PackagedAcceptance({
      workspacePath: workspace,
      environment: { ...environment(valid), [UX01_PACKAGED_FAILURE_ROOT_ENV]: join(workspace, 'test-results', 'retained-failures', 'ux01-density-native-other-run') },
    })).toThrow(/matching fresh/);
    expect(() => resolveUx01PackagedAcceptance({ workspacePath: workspace, environment: {} })).toThrow(/is required/);
  });

  it('finds only processes carrying the exact run-owned profile', () => {
    const profile = resolve('test-results/retained/aidraw-e2e-ux01-density-20260814t120000z');
    const table = [
      ` 100 1 /candidate/AIDraw --user-data-dir=${profile}`,
      ` 101 100 /candidate/AIDraw Helper --type=renderer --user-data-dir=${profile}`,
      ` 102 100 /candidate/AIDraw Helper --type=gpu-process --user-data-dir=${profile}`,
      ` 103 100 /candidate/AIDraw Helper --type=renderer --user-data-dir=${profile}-sibling`,
      ' 999 1 /candidate/AIDraw --user-data-dir=/Users/example/Library/Application Support/AIDraw',
    ].join('\n');
    expect(parseUx01OwnedProcesses(table, profile)).toEqual([
      { pid: 100, ppid: 1, type: 'browser' },
      { pid: 101, ppid: 100, type: 'renderer' },
      { pid: 102, ppid: 100, type: 'gpu-process' },
    ]);
  });

  it('redacts live values and rejects secret-bearing retained evidence', () => {
    const secret = 'ux01-private-token-value';
    const failure = redactUx01FailureText(`Authorization: Bearer ${secret}; token=${secret}`, [secret]);
    expect(failure).not.toContain(secret);
    expect(assertUx01EvidenceRedacted(JSON.stringify({ status: 'failed', failure }), [secret])).toBe(true);
    expect(() => assertUx01EvidenceRedacted(JSON.stringify({ token: secret }), [secret])).toThrow(/secret-bearing/);
    expect(() => assertUx01EvidenceRedacted(JSON.stringify({ detail: `Bearer ${secret}` }), [secret])).toThrow(/secret-bearing/);
  });

  it('keeps retired persistent provider and MCP authority paths as absence sentinels', () => {
    expect(UX01_PACKAGED_FILES.retiredProviderStore).toBe(join('credentials', 'generation.json'));
    expect(UX01_PACKAGED_FILES.retiredAuthorityStore).toBe(join('credentials', 'mcp-token.json'));
  });

  it('parses only trusted bounded renderer window geometry and bounded content requests', () => {
    const measurement = {
      location: 'aidraw://app/index.html',
      content: { width: 980, height: 640, devicePixelRatio: 2 },
      outer: { x: 50, y: 80, width: 996, height: 679 },
      screen: { width: 1_728, height: 1_117, availLeft: 0, availTop: 39, availWidth: 1_728, availHeight: 1_078 },
      layout: {
        root: { clientWidth: 980, clientHeight: 640, scrollWidth: 980, scrollHeight: 640 },
        body: { clientWidth: 980, clientHeight: 640, scrollWidth: 980, scrollHeight: 640 },
      },
    };
    expect(parseUx01WindowMeasurement(measurement)).toEqual(measurement);
    expect(() => parseUx01WindowMeasurement({ ...measurement, location: 'https://example.test/' })).toThrow(/exact trusted/);
    expect(() => parseUx01WindowMeasurement({ ...measurement, outer: { x: 50, y: 80, width: 979, height: 639 } })).toThrow(/invalid native/);
    expect(() => parseUx01WindowMeasurement({
      ...measurement,
      layout: { ...measurement.layout, root: { ...measurement.layout.root, scrollHeight: 639 } },
    })).toThrow(/invalid native/);
    expect(() => parseUx01WindowMeasurement({
      ...measurement,
      screen: { ...measurement.screen, availHeight: 1_118 },
    })).toThrow(/invalid native/);
    expect(assertUx01ContentSizeRequest(980, 640)).toEqual({ width: 980, height: 640 });
    expect(() => assertUx01ContentSizeRequest(979.5, 640)).toThrow(/bounded integer/);
    expect(() => assertUx01ContentSizeRequest(100, 100)).toThrow(/bounded integer/);
  });

  it('rejects ambient reporter outputs that can retain live credential-bearing diagnostics', () => {
    expect(assertUx01SafeReporterEnvironment({})).toBe(true);
    for (const name of ['PLAYWRIGHT_HTML_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JUNIT_OUTPUT_FILE', 'PLAYWRIGHT_BLOB_OUTPUT_DIR']) {
      expect(() => assertUx01SafeReporterEnvironment({ [name]: '/tmp/unsafe' })).toThrow(new RegExp(name));
    }
  });
});
