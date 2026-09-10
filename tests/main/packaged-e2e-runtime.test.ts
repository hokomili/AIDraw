import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import {
  assertPackagedE2eProfile,
  packagedE2ePrimaryModifier,
  packagedE2ePrimaryShortcut,
  packagedE2eSpawnOptions,
  PACKAGED_E2E_RETAINED_CASES,
  PACKAGED_E2E_RETAINED_PROFILE_ENVS,
  PACKAGED_E2E_RETAINED_TITLE_PATTERN,
  PACKAGED_E2E_SELF_CONTAINED_CASES,
  resolvePackagedE2eArtifact,
  resolvePackagedE2eSelection,
} from '../../scripts/packaged-e2e-runtime.mjs';

describe('packaged Level 2 platform routing', () => {
  it('does not route retired native content-generation workflows into packaged acceptance', () => {
    expect(PACKAGED_E2E_RETAINED_PROFILE_ENVS).not.toContain('AIDRAW_E2E_FND09_GENERATION_RESULT_PROFILE');
    expect(PACKAGED_E2E_RETAINED_PROFILE_ENVS).not.toContain('AIDRAW_E2E_FND09_NORMALIZATION_PROFILE');
    expect(PACKAGED_E2E_RETAINED_TITLE_PATTERN.test('FND-09-GENERATION-NORMALIZATION retired workflow')).toBe(false);
  });

  it('resolves the native Windows and macOS package layouts without changing the output override contract', () => {
    const workspacePath = resolve('synthetic-workspace');
    const windows = resolvePackagedE2eArtifact({ workspacePath, environment: { AIDRAW_E2E_OUT_DIR: 'out-windows' }, platform: 'win32', arch: 'x64' });
    expect(windows.executable).toBe(join(workspacePath, 'out-windows', 'AIDraw-win32-x64', 'AIDraw.exe'));
    expect(windows.asar).toBe(join(workspacePath, 'out-windows', 'AIDraw-win32-x64', 'resources', 'app.asar'));

    const mac = resolvePackagedE2eArtifact({ workspacePath, environment: { AIDRAW_E2E_OUT_DIR: 'out-macos' }, platform: 'darwin', arch: 'arm64' });
    expect(mac.executable).toBe(join(workspacePath, 'out-macos', 'AIDraw-darwin-arm64', 'AIDraw.app', 'Contents', 'MacOS', 'AIDraw'));
    expect(mac.asar).toBe(join(workspacePath, 'out-macos', 'AIDraw-darwin-arm64', 'AIDraw.app', 'Contents', 'Resources', 'app.asar'));

    const sharedGeneration = resolvePackagedE2eArtifact({ workspacePath, environment: { AIDRAW_FORGE_OUT_DIR: 'out-generation-3' }, platform: 'linux', arch: 'x64' });
    expect(sharedGeneration.outRoot).toBe(join(workspacePath, 'out-generation-3'));
    const explicitE2e = resolvePackagedE2eArtifact({ workspacePath, environment: { AIDRAW_FORGE_OUT_DIR: 'out-generation-3', AIDRAW_E2E_OUT_DIR: 'reviewed-package' }, platform: 'linux', arch: 'x64' });
    expect(explicitE2e.outRoot).toBe(join(workspacePath, 'reviewed-package'));
  });

  it('accepts an explicit macOS app or launcher while still deriving the matching ASAR', () => {
    const workspacePath = resolve('synthetic-workspace');
    const fromApp = resolvePackagedE2eArtifact({ workspacePath, environment: { AIDRAW_E2E_EXECUTABLE: 'candidate/AIDraw.app' }, platform: 'darwin', arch: 'arm64' });
    expect(fromApp.executable).toBe(join(workspacePath, 'candidate', 'AIDraw.app', 'Contents', 'MacOS', 'AIDraw'));
    expect(fromApp.asar).toBe(join(workspacePath, 'candidate', 'AIDraw.app', 'Contents', 'Resources', 'app.asar'));
  });

  it('keeps the clean Level 2 default self-contained and routes explicit retained work without skipping its guards', () => {
    const ordinary = resolvePackagedE2eSelection({}, []);
    expect(ordinary.suite).toBe('self-contained');
    expect(ordinary.grepInvert?.test('FND-09-UTILITY-CONTAINMENT exact package')).toBe(true);
    expect(PACKAGED_E2E_RETAINED_TITLE_PATTERN.test('opens the configurable New Document dialog')).toBe(false);
    expect(ordinary.grep).toBeUndefined();

    const retained = resolvePackagedE2eSelection({ AIDRAW_E2E_SUITE: 'retained' }, []);
    expect(retained.suite).toBe('retained');
    expect(retained.grep?.test('MCP-COLD-DISCOVERY exact package')).toBe(true);
    expect(retained.grep?.test('FND-05-STALE-RENDERER exact package')).toBe(true);
    expect(retained.grep?.test('FND-05-UNRESPONSIVE-RENDERER exact package')).toBe(true);
    expect(retained.grep?.test('UX-01-DENSITY exact package')).toBe(true);
    expect(retained.grep?.test('UX-01-WINDOW-CHROME exact package')).toBe(true);
    expect(retained.grep?.test('UX-09-TEXT-REFLOW exact package')).toBe(true);
    expect(retained.grepInvert).toBeUndefined();

    const historicalWindowsInvocation = resolvePackagedE2eSelection({ AIDRAW_E2E_FND09_UTILITY_PROFILE: 'E:\\AIDraw\\test-results\\retained\\aidraw-e2e-fnd09-utility-run' }, ['--grep=FND-09-UTILITY-CONTAINMENT']);
    expect(historicalWindowsInvocation.suite).toBe('retained');
    expect(historicalWindowsInvocation.configuredRetainedProfiles).toEqual(['AIDRAW_E2E_FND09_UTILITY_PROFILE']);
    expect(() => resolvePackagedE2eSelection({ AIDRAW_E2E_SUITE: 'self-contained', AIDRAW_E2E_FND09_UTILITY_PROFILE: 'configured' }, [])).toThrow(/cannot be combined/);
  });

  it('matches the ordinary and retained declarations in the actual packaged suite', () => {
    const titles: string[] = [];
    for (const file of readdirSync(resolve('tests/e2e')).filter((name) => name.endsWith('.spec.ts'))) {
      const source = ts.createSourceFile(file, readFileSync(resolve('tests/e2e', file), 'utf8'), ts.ScriptTarget.Latest, true);
      const constants = new Map<string, string>();
      const collectConstants = (parsed: ts.SourceFile) => {
        for (const statement of parsed.statements) {
          if (!ts.isVariableStatement(statement)) continue;
          for (const declaration of statement.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && declaration.initializer && ts.isStringLiteral(declaration.initializer)) {
              constants.set(declaration.name.text, declaration.initializer.text);
            }
          }
        }
      };
      // Retained titles are also exported by their launch-controller modules.
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
        const modulePath = statement.moduleSpecifier.text;
        if (!modulePath.startsWith('../../scripts/') || !modulePath.endsWith('.mjs')) continue;
        const path = resolve('tests/e2e', modulePath);
        collectConstants(ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true));
      }
      collectConstants(source);
      for (const statement of source.statements) {
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
        const call = statement.expression;
        if (!ts.isIdentifier(call.expression) || call.expression.text !== 'test') continue;
        const argument = call.arguments[0];
        const title = ts.isStringLiteral(argument) ? argument.text : ts.isIdentifier(argument) ? constants.get(argument.text) : undefined;
        expect(title, `Unresolved packaged test title in ${file}`).toBeTypeOf('string');
        titles.push(title!);
      }
    }
    const retained = titles.filter((title) => PACKAGED_E2E_RETAINED_TITLE_PATTERN.test(title));
    expect(PACKAGED_E2E_SELF_CONTAINED_CASES).toBe(titles.length - retained.length);
    expect(PACKAGED_E2E_RETAINED_CASES).toBe(retained.length);
  });

  it('keeps spawn behavior and primary shortcuts native on both desktop platforms', () => {
    expect(packagedE2eSpawnOptions({ stdio: 'ignore' }, 'win32').windowsHide).toBe(true);
    expect(packagedE2eSpawnOptions({ stdio: 'ignore' }, 'darwin').windowsHide).toBe(false);
    expect(packagedE2ePrimaryShortcut('N', 'win32')).toBe('Control+N');
    expect(packagedE2ePrimaryShortcut('N', 'darwin')).toBe('Meta+N');
    expect(packagedE2ePrimaryModifier('win32')).toBe('Control');
    expect(packagedE2ePrimaryModifier('darwin')).toBe('Meta');
  });

  it('allows only explicitly isolated aidraw-e2e profiles below test-results or the system temporary root', () => {
    const workspacePath = process.cwd();
    expect(assertPackagedE2eProfile(join(workspacePath, 'test-results', 'playwright-profiles', 'aidraw-e2e-case-123'), workspacePath)).toBe(resolve(workspacePath, 'test-results', 'playwright-profiles', 'aidraw-e2e-case-123'));
    expect(() => assertPackagedE2eProfile(join(workspacePath, 'user-profile'), workspacePath)).toThrow(/aidraw-e2e/);
    expect(() => assertPackagedE2eProfile(join(workspacePath, 'aidraw-e2e-global'), workspacePath)).toThrow(/outside test-results/);
  });
});
