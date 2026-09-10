import { describe, expect, it } from 'vitest';
import { validateDocument } from '@aidraw/core';
import { illustrationToSvg } from '../../src/main/export-document';
import { importEditableSvg } from '../../src/main/svg-import';

describe('degenerate SVG affine import', () => {
  it.each([
    ['collapsed rotated axis', [0, 0, -2, 3, 11, 13]],
    ['collapsed reflected axis', [0, 0, 2, -3, 11, 13]],
    ['collapsed horizontal axis', [0, 0, 4, 0, 11, 13]],
    ['collapsed negative vertical axis', [0, 0, 0, -4, 11, 13]],
    ['fully collapsed transform', [0, 0, 0, 0, 11, 13]],
    ['near-zero rotated first column', [7e-14, 7e-14, -2, 3, 11, 13]],
    ['near-zero reflected first column', [-7e-14, -7e-14, -2, 3, 11, 13]],
    ['tiny finite first column', [7e-301, 7e-301, -2, 3, 11, 13]],
    ['first column above the former threshold', [7e-11, 7e-11, -2, 3, 11, 13]],
    ['nonzero rank-one transform', [1, 1, 2, 2, 11, 13]],
    ['smallest subnormal diagonal', [5e-324, 5e-324, -2, 3, 11, 13]],
    ['negative subnormal diagonal', [-5e-324, -5e-324, -2, 3, 11, 13]],
    ['reflected subnormal diagonal', [5e-324, -5e-324, -2, 3, 11, 13]],
    ['unequal subnormal components', [1e-320, 2e-320, -2, 3, 11, 13]],
    ['smallest unequal subnormal components', [5e-324, 1e-323, -2, 3, 11, 13]],
    ['smallest subnormal axis control', [0, 5e-324, -2, 3, 11, 13]],
  ] as const)('retains both matrix columns through editable round trips: %s', (_label, matrix) => {
    let source = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="20" height="30" fill="#167ac6" transform="matrix(${matrix.join(' ')})"/></svg>`;
    for (let pass = 0; pass < 2; pass += 1) {
      const document = importEditableSvg(source, 'Collapsed SVG').document;
      expect(() => validateDocument(document)).not.toThrow();
      const rectangles = Object.values(document.objects).filter((object) => object.type === 'shape' && object.shape === 'rectangle');
      expect(rectangles).toHaveLength(1);
      expect(rectangles[0]).toMatchObject({ width: 20, height: 30 });
      const before = structuredClone(document);
      source = illustrationToSvg(document);
      expect(document).toEqual(before);
      const match = /<rect\b[^>]*transform="matrix\(([^)]+)\)"/.exec(source);
      expect(match).not.toBeNull();
      const actual = match![1].split(' ').map(Number);
      expect(actual).toHaveLength(6);
      for (let index = 0; index < matrix.length; index += 1) {
        // Relative comparison keeps near-zero coefficients observable instead of
        // accepting their loss under an ordinary absolute epsilon.
        if (matrix[index] !== 0 && Math.abs(matrix[index]) < 2 ** -1022) {
          // A subnormal norm is rounded to a multiple of Number.MIN_VALUE.
          // Permit one representable step in that tiny column only; ordinary
          // coefficients must retain their relative precision across cycles.
          expect(Math.abs(actual[index] - matrix[index])).toBeLessThanOrEqual(Number.MIN_VALUE);
        } else if (matrix[index] !== 0) expect(actual[index] / matrix[index]).toBeCloseTo(1, 12);
        else expect(Math.abs(actual[index])).toBeLessThan(1e-12);
      }
    }
  });
});
