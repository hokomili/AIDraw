import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, type AsyncJob } from '@aidraw/core';
import { DocumentService } from '../../src/main/document-service';
import { RecoveryJournal } from '../../src/main/journal';

const now = Date.parse('2026-09-29T00:00:00.000Z');
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
function fixture(options: NonNullable<AsyncJob['approval']>['options'] = ['allow-once', 'deny']) {
  // No document is initialized and no journal operation is used by these job-only cases.
  const service = new DocumentService(new RecoveryJournal(join(tmpdir(), 'aidraw-job-only-unused-journal')), 'test');
  const job: AsyncJob = { id: 'approval', kind: 'save', status: 'waiting-for-user', actor: HUMAN_ACTOR, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), progress: 0, message: 'Review this file', result: { request: { path: '/not-written/target.aidraw' } }, approval: { title: 'Save file', description: 'One exact output', expiresAt: new Date(now + 120_000).toISOString(), options } };
  service.upsertJob(job); const resolved = vi.fn(); service.on('approval-resolved', resolved);
  return { service, job, resolved };
}
describe('current approval resolution', () => {
  it.each([120_000, 120_001, 900_000])('rejects a resolution at +%i ms even when the expiry timer has not run', (elapsed) => {
    const f = fixture(); vi.setSystemTime(now + elapsed); expect(f.service.getJob(f.job.id)?.status).toBe('waiting-for-user');
    const result = f.service.resolveJob(f.job.id, 'allow-once'); expect(result).toMatchObject({ status: 'cancelled', error: { code: 'approval_timeout', retryable: true } }); expect(result?.approval).toBeUndefined(); expect(f.resolved).not.toHaveBeenCalled();
    expect(f.service.resolveJob(f.job.id, 'allow-once')).toEqual(result); expect(f.resolved).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['allow-session', 'allow-always', 'unexpected'] as const)('refuses an unoffered %s choice without granting trust or changing the review', (decision) => {
    const f = fixture(); const before = f.service.getJob(f.job.id);
    expect(() => f.service.resolveJob(f.job.id, decision as Parameters<DocumentService['resolveJob']>[1])).toThrow(/not offered/);
    expect(f.service.getJob(f.job.id)).toEqual(before); expect(f.resolved).not.toHaveBeenCalled();
  });
  it('refuses a missing or invalid approval envelope', () => {
    const f = fixture(); f.service.upsertJob({ ...f.job, approval: undefined }); expect(() => f.service.resolveJob(f.job.id, 'allow-once')).toThrow(/no current approval/);
    f.service.upsertJob({ ...f.job, approval: { ...f.job.approval!, expiresAt: 'invalid' } }); expect(() => f.service.resolveJob(f.job.id, 'allow-once')).toThrow(/expiry is invalid/); expect(f.resolved).not.toHaveBeenCalled();
  });
  it.each(['allow-once', 'allow-session', 'allow-always', 'deny'] as const)('preserves a current offered %s choice exactly once', (decision) => {
    const f = fixture(['allow-once', 'allow-session', 'allow-always', 'deny']); vi.setSystemTime(now + 119_999);
    const result = f.service.resolveJob(f.job.id, decision); expect(result).toMatchObject({ status: decision === 'deny' ? 'cancelled' : 'queued', result: { approvalDecision: decision } }); expect(result?.approval).toBeUndefined();
    expect(f.resolved).toHaveBeenCalledExactlyOnceWith(f.job, decision); expect(f.service.resolveJob(f.job.id, decision)).toEqual(result); expect(f.resolved).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it('preserves ordinary timer expiry and missing-job behavior', () => {
    const f = fixture(); vi.advanceTimersByTime(120_000); expect(f.service.getJob(f.job.id)).toMatchObject({ status: 'cancelled', error: { code: 'approval_timeout' } }); expect(f.service.resolveJob('missing', 'deny')).toBeUndefined(); expect(f.resolved).not.toHaveBeenCalled();
  });
});
