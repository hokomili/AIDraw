import { describe, expect, it } from 'vitest';
import { setCustomProperty } from '../../src/renderer/custom-properties';

describe('explicit custom property types', () => {
  it.each(['123', 'true', 'false', ' 42 ', '', '0x10'])('authors exact string %j without inference', (value) => {
    const source = { kept: 'unchanged' }; const next = setCustomProperty(source, '  literal  ', value, 'string');
    expect(next).toEqual({ kept: 'unchanged', literal: value }); expect(source).toEqual({ kept: 'unchanged' });
  });
  it.each([['0', 0], [' -2.5 ', -2.5], ['1e3', 1000]])('authors finite number %s', (draft, expected) => {
    expect(setCustomProperty({}, 'value', draft, 'number')).toEqual({ value: expected });
  });
  it.each([['true', true], ['false', false]])('authors explicit boolean %s', (draft, expected) => {
    expect(setCustomProperty({}, 'value', draft, 'boolean')).toEqual({ value: expected });
  });
  it.each([['number', ''], ['number', '   '], ['number', 'Infinity'], ['number', 'NaN'], ['boolean', 'True'], ['boolean', ' false '], ['boolean', '1']] as const)('refuses invalid %s draft %j without changing retained properties', (type, draft) => {
    const source = { value: 'keep exact text' }; expect(() => setCustomProperty(source, 'value', draft, type)).toThrow(); expect(source).toEqual({ value: 'keep exact text' });
  });
});
