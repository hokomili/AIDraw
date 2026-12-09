import { describe, expect, it } from 'vitest';
import { assertPackagedUtilityQuantizationResultSources } from '../../scripts/packaged-utility-quantization-result.mjs';

const mainSource = [
  'AIDRAW_E2E_UTILITY_QUANTIZATION_RESULT',
  'AIDRAW_E2E_FND09_QUANTIZATION_RESULT_PROFILE',
  'fnd09-quantization-result-probe.json',
  'fnd09-quantization-result-forbidden-network.json',
  'FND-09 packaged quantization result containment',
  'runE2eQuantizationResultProbe',
  'Raster utility quantization result exceeds its ',
  '-pixel output budget.',
  'Raster utility returned a malformed quantization result.',
  'countGateBeforeDuplicateAllocation',
].join('\n');

const workerSource = [
  'AIDRAW_E2E_UTILITY_QUANTIZATION_RESULT',
  'e2eResultFault',
  'over-budget',
  'contradictory',
  'The quantization-result probe requires the exact valid real-quantizer baseline.',
  'The quantization-result probe is unavailable outside isolated packaged QA.',
].join('\n');

describe('packaged FND-09 quantization-result markers', () => {
  it('accepts only the complete private main/worker checkpoint contract', () => {
    expect(assertPackagedUtilityQuantizationResultSources({
      mainSource,
      workerSource,
      preloadSource: '',
      rendererSource: '',
    })).toEqual({
      isolatedMainHook: true,
      realUtilityFaultAfterQuantization: true,
      requestDerivedResultGate: true,
      queuedFreshWorkerRecovery: true,
      preloadPrivate: true,
      rendererPrivate: true,
    });
  });

  it.each([
    ['isolated main hook', mainSource.replace('AIDRAW_E2E_UTILITY_QUANTIZATION_RESULT', ''), workerSource, '', ''],
    ['request-derived budget', mainSource.replace('Raster utility quantization result exceeds its ', ''), workerSource, '', ''],
    ['malformed result gate', mainSource.replace('Raster utility returned a malformed quantization result.', ''), workerSource, '', ''],
    ['worker mutation', mainSource, workerSource.replace('e2eResultFault', ''), '', ''],
    ['real quantization first', mainSource, workerSource.replace('The quantization-result probe requires the exact valid real-quantizer baseline.', ''), '', ''],
    ['worker isolation guard', mainSource, workerSource.replace('The quantization-result probe is unavailable outside isolated packaged QA.', ''), '', ''],
    ['preload privacy', mainSource, workerSource, 'e2eResultFault', ''],
    ['renderer privacy', mainSource, workerSource, '', 'AIDRAW_E2E_UTILITY_QUANTIZATION_RESULT'],
  ])('rejects a package missing or exposing the %s', (_label, candidateMain, candidateWorker, preloadSource, rendererSource) => {
    expect(() => assertPackagedUtilityQuantizationResultSources({
      mainSource: candidateMain,
      workerSource: candidateWorker,
      preloadSource,
      rendererSource,
    })).toThrow(/FND-09/);
  });
});
