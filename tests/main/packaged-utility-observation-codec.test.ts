import { describe, expect, it } from 'vitest';
import { assertPackagedUtilityObservationCodecSources } from '../../scripts/packaged-utility-observation-codec.mjs';

const mainSource = [
  'AIDRAW_E2E_UTILITY_OBSERVATION_CODEC',
  'AIDRAW_E2E_FND09_OBSERVATION_CODEC_PROFILE',
  'fnd09-observation-codec-probe.json',
  'fnd09-observation-codec-forbidden-network.json',
  'FND-09 packaged observation codec result containment',
  'Raster utility returned an undecodable observation image.',
].join('\n');

const workerSource = [
  'AIDRAW_E2E_UTILITY_OBSERVATION_CODEC',
  'e2eCorruptIdat',
  'The observation codec probe is unavailable outside isolated packaged QA.',
  'The observation codec fixture requires one nonempty IDAT chunk.',
  'The observation codec probe requires one available PNG result.',
].join('\n');

describe('packaged FND-09 observation codec markers', () => {
  it('accepts only the complete private main/worker checkpoint contract', () => {
    expect(assertPackagedUtilityObservationCodecSources({
      mainSource,
      workerSource,
      preloadSource: '',
      rendererSource: '',
    })).toEqual({
      isolatedMainHook: true,
      realUtilityCorruption: true,
      fullDecodeBoundary: true,
      preloadPrivate: true,
      rendererPrivate: true,
    });
  });

  it.each([
    ['isolated main hook', mainSource.replace('AIDRAW_E2E_UTILITY_OBSERVATION_CODEC', ''), workerSource, '', ''],
    ['main decoder boundary', mainSource.replace('Raster utility returned an undecodable observation image.', ''), workerSource, '', ''],
    ['worker mutation', mainSource, workerSource.replace('e2eCorruptIdat', ''), '', ''],
    ['worker isolation guard', mainSource, workerSource.replace('The observation codec probe is unavailable outside isolated packaged QA.', ''), '', ''],
    ['preload privacy', mainSource, workerSource, 'e2eCorruptIdat', ''],
    ['renderer privacy', mainSource, workerSource, '', 'AIDRAW_E2E_UTILITY_OBSERVATION_CODEC'],
  ])('rejects a package missing or exposing the %s', (_label, candidateMain, candidateWorker, preloadSource, rendererSource) => {
    expect(() => assertPackagedUtilityObservationCodecSources({
      mainSource: candidateMain,
      workerSource: candidateWorker,
      preloadSource,
      rendererSource,
    })).toThrow(/FND-09/);
  });
});
