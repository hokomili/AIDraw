import { describe, expect, it } from 'vitest';
import { assertPackagedUtilityImportResultSources } from '../../scripts/packaged-utility-import-result.mjs';

const mainSource = [
  'AIDRAW_E2E_UTILITY_IMPORT_RESULT',
  'AIDRAW_E2E_FND09_IMPORT_RESULT_PROFILE',
  'fnd09-import-result-probe.json',
  'fnd09-import-result-fixture.svg',
  'fnd09-import-result-forbidden-network.json',
  'FND-09 packaged import result containment',
  'runE2eImportResultProbe',
  'Raster utility returned a malformed imported document.',
  'Raster utility returned malformed import warnings.',
  'rejectedBeforeWorkspaceUse',
].join('\n');

const workerSource = [
  'AIDRAW_E2E_UTILITY_IMPORT_RESULT',
  'e2eResultFault',
  'document-schema',
  'warning-shape',
  'The import-result probe requires the exact one-document real SVG importer baseline.',
  'The import-result probe is unavailable outside isolated packaged QA.',
].join('\n');

describe('packaged FND-09 import-result markers', () => {
  it('accepts only the complete private main/worker checkpoint contract', () => {
    expect(assertPackagedUtilityImportResultSources({
      mainSource,
      workerSource,
      preloadSource: '',
      rendererSource: '',
    })).toEqual({
      isolatedMainHook: true,
      realUtilityFaultAfterImport: true,
      canonicalMigrationAndWarningGate: true,
      queuedFreshWorkerRecovery: true,
      preloadPrivate: true,
      rendererPrivate: true,
    });
  });

  it.each([
    ['isolated main hook', mainSource.replace('AIDRAW_E2E_UTILITY_IMPORT_RESULT', ''), workerSource, '', ''],
    ['document migration gate', mainSource.replace('Raster utility returned a malformed imported document.', ''), workerSource, '', ''],
    ['warning shape gate', mainSource.replace('Raster utility returned malformed import warnings.', ''), workerSource, '', ''],
    ['worker mutation', mainSource, workerSource.replace('e2eResultFault', ''), '', ''],
    ['real importer first', mainSource, workerSource.replace('The import-result probe requires the exact one-document real SVG importer baseline.', ''), '', ''],
    ['worker isolation guard', mainSource, workerSource.replace('The import-result probe is unavailable outside isolated packaged QA.', ''), '', ''],
    ['preload privacy', mainSource, workerSource, 'e2eResultFault', ''],
    ['renderer privacy', mainSource, workerSource, '', 'AIDRAW_E2E_UTILITY_IMPORT_RESULT'],
  ])('rejects a package missing or exposing the %s', (_label, candidateMain, candidateWorker, preloadSource, rendererSource) => {
    expect(() => assertPackagedUtilityImportResultSources({
      mainSource: candidateMain,
      workerSource: candidateWorker,
      preloadSource,
      rendererSource,
    })).toThrow(/FND-09/);
  });
});
