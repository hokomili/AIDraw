import { describe, expect, it } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, migrateDocument, nowIso } from '@aidraw/core';

describe('generated inverse transaction labels', () => {
  it.each(['L'.repeat(200), '🎨'.repeat(100), 'Rename document'])('keeps Undo and repeated inverse history canonically readable', (label) => {
    const document = createPixelDocument('sprite', 'Before');
    const transaction = CanvasTransactionSchema.parse({
      id: createId('tx'), clientOperationId: createId('op'), documentId: document.id,
      actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations: [{ kind: 'document.rename', name: 'After' }],
    });
    let result = applyTransaction(document, transaction);
    for (let index = 0; index < 8; index += 1) {
      const inverse = result.inverse; result = applyTransaction(result.document, inverse);
      expect(() => migrateDocument(result.document)).not.toThrow();
      expect(CanvasTransactionSchema.safeParse(inverse).success).toBe(true);
      expect(inverse.label.length).toBeLessThanOrEqual(200); expect(Buffer.from(inverse.label).toString('utf8')).toBe(inverse.label);
      expect(result.document.name).toBe(index % 2 ? 'After' : 'Before');
    }
    expect(document.name).toBe('Before');
  });
});

describe('generated inverse operation identities', () => {
  it.each(['K'.repeat(200), '🎨'.repeat(100), 'ordinary-key'])('keeps repeated inverse keys bounded, distinct and strictly admissible', (clientOperationId) => {
    const document = createPixelDocument('sprite', 'Before');
    const transaction = CanvasTransactionSchema.parse({
      id: createId('tx'), clientOperationId, documentId: document.id,
      actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Rename', operations: [{ kind: 'document.rename', name: 'After' }],
    });
    let result = applyTransaction(document, transaction); const keys = new Set([clientOperationId]);
    for (let index = 0; index < 24; index += 1) {
      const inverse = result.inverse;
      expect(inverse.clientOperationId.length).toBeLessThanOrEqual(200);
      expect(keys.has(inverse.clientOperationId)).toBe(false); keys.add(inverse.clientOperationId);
      result = applyTransaction(result.document, CanvasTransactionSchema.parse(inverse));
      expect(result.document.name).toBe(index % 2 ? 'After' : 'Before');
    }
    expect(transaction.clientOperationId).toBe(clientOperationId); expect(document.name).toBe('Before');
  });
});
