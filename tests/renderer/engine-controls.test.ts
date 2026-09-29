import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentClientId, AgentClientSetupResult } from '../../src/common/agent-clients';
import type { EngineStatus } from '../../src/common/contracts';
import { useEngineControls } from '../../src/renderer/use-engine-controls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => {
  const effect = (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps, setup, cleanup: setup() }; }); };
  return { ...await original<typeof import('react')>(),
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) hooks.values[index] = { deps, callback }; return hooks.values[index].callback; },
    useEffect: effect, useLayoutEffect: effect,
  };
});
const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; vi.unstubAllGlobals(); });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
const status = (startsAtLogin = false, startAtLoginSupported = true) => ({ startsAtLogin, startAtLoginSupported }) as EngineStatus;
const setup = (clientId: AgentClientId = 'codex') => ({ clientId, clientName: clientId, message: 'Add the bridge', status: 'manual' }) as AgentClientSetupResult;
function fixture() {
  const api = { getEngineStatus: vi.fn().mockResolvedValue(status()), setEngineStartAtLogin: vi.fn(), getAgentClientSetup: vi.fn() }; vi.stubGlobal('window', { aidraw: api });
  function ControlsHarness() { return useEngineControls(); }
  const render = () => { hooks.cursor = 0; const result = ControlsHarness(); hooks.effects.splice(0).forEach((effect) => effect()); return result; };
  const replayEffects = () => { unmount(); for (const value of hooks.values) if (value?.setup) value.cleanup = value.setup(); };
  return { api, render, replayEffects };
}
describe('Activity engine and setup controls', () => {
  it('loads status before admitting login changes and serializes against refresh', async () => {
    const f = fixture(); const read = deferred<EngineStatus>(); f.api.getEngineStatus.mockReturnValue(read.promise); const old = f.render(); await old.toggleLogin(); old.refresh(); expect(f.api.setEngineStartAtLogin).not.toHaveBeenCalled(); expect(f.api.getEngineStatus).toHaveBeenCalledOnce();
    read.resolve(status(false)); await flush(); const change = deferred<EngineStatus>(); f.api.setEngineStartAtLogin.mockReturnValue(change.promise); const a = f.render(); const request = a.toggleLogin(); await a.toggleLogin(); a.refresh();
    expect(f.api.setEngineStartAtLogin).toHaveBeenCalledExactlyOnceWith(true); expect(f.render().enginePending).toBe('toggle'); change.resolve(status(true)); await request; expect(f.render().engine?.startsAtLogin).toBe(true); expect(f.render().enginePending).toBeUndefined();
  });
  it('contains load failures, supports one explicit refresh and leaves unsupported controls inactive', async () => {
    const f = fixture(); f.api.getEngineStatus.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(status(false, false)); f.render(); await flush(); const failed = f.render(); expect(failed.engineError).toMatch(/could not be loaded/); expect(failed.engine).toBeUndefined();
    failed.refresh(); failed.refresh(); f.render(); await flush(); const next = f.render(); expect(f.api.getEngineStatus).toHaveBeenCalledTimes(2); expect(next.engineError).toBeUndefined(); await next.toggleLogin(); expect(f.api.setEngineStartAtLogin).not.toHaveBeenCalled();
  });
  it('requires status recovery after an uncertain login mutation and does not replay it', async () => {
    const f = fixture(); f.render(); await flush(); f.api.setEngineStartAtLogin.mockRejectedValueOnce(new Error('reply lost')).mockResolvedValueOnce(status(false)); const a = f.render(); await a.toggleLogin();
    const failed = f.render(); expect(failed.engine).toBeUndefined(); expect(failed.engineError).toMatch(/Refresh status before trying again/); await failed.toggleLogin(); expect(f.api.setEngineStartAtLogin).toHaveBeenCalledOnce();
    f.api.getEngineStatus.mockResolvedValue(status(true)); failed.refresh(); f.render(); await flush(); await f.render().toggleLogin(); expect(f.api.setEngineStartAtLogin).toHaveBeenLastCalledWith(false);
  });
  it('retires the first initial read when effects reconnect without blocking the new read', async () => {
    const f = fixture(); const first = deferred<EngineStatus>(); const next = deferred<EngineStatus>(); f.api.getEngineStatus.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise); f.render(); f.replayEffects(); expect(f.api.getEngineStatus).toHaveBeenCalledTimes(2);
    next.resolve(status(true)); await flush(); first.resolve(status(false)); await flush(); expect(f.render().engine?.startsAtLogin).toBe(true); expect(f.render().enginePending).toBeUndefined();
  });
  it('reads the latest client before repaint and freezes selection while setup is pending or open', async () => {
    const f = fixture(); const reply = deferred<AgentClientSetupResult>(); f.api.getAgentClientSetup.mockReturnValue(reply.promise); const a = f.render(); a.selectClient('generic'); const request = a.showSetup(); a.selectClient('codex'); await a.showSetup();
    expect(f.api.getAgentClientSetup).toHaveBeenCalledExactlyOnceWith('generic'); expect(f.render().client).toBe('generic'); const result = setup('generic'); reply.resolve(result); await request; const open = f.render(); open.selectClient('codex'); await open.showSetup(); expect(f.api.getAgentClientSetup).toHaveBeenCalledOnce(); expect(open.setup).toBe(result);
    open.closeSetup(setup('generic')); expect(f.render().setup).toBe(result); open.closeSetup(result); f.render().selectClient('codex'); expect(f.render().client).toBe('codex'); expect(f.api.getEngineStatus).toHaveBeenCalledOnce();
  });
  it('keeps setup errors with the request and rejects a mismatched response', async () => {
    const f = fixture(); f.api.getAgentClientSetup.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(setup('generic')).mockResolvedValueOnce(setup()); const a = f.render(); a.selectClient('invalid'); expect(f.render().client).toBe('codex');
    await a.showSetup(); expect(f.render().setupError).toMatch(/could not be prepared/); expect(f.render().configuring).toBe(false); await f.render().showSetup(); expect(f.render().setup).toBeUndefined();
    await f.render().showSetup(); expect(f.render().setup?.clientId).toBe('codex'); expect(f.render().setupError).toBeUndefined();
  });
  it('does not let a previously closed setup dismiss a new result for the same client', async () => {
    const f = fixture(); const first = setup(); const next = setup(); f.api.getAgentClientSetup.mockResolvedValueOnce(first).mockResolvedValueOnce(next); f.render(); await f.render().showSetup(); const old = f.render(); old.closeSetup(first); await f.render().showSetup(); old.closeSetup(first); expect(f.render().setup).toBe(next);
  });
  it.each(['status', 'toggle', 'setup'] as const)('retires pending %s completion and retained callbacks after cleanup', async (action) => {
    const f = fixture(); const pending = deferred<any>(); if (action === 'status') f.api.getEngineStatus.mockReturnValue(pending.promise); else if (action === 'toggle') f.api.setEngineStartAtLogin.mockReturnValue(pending.promise); else f.api.getAgentClientSetup.mockReturnValue(pending.promise);
    f.render(); if (action !== 'status') await flush(); const a = f.render(); const request = action === 'toggle' ? a.toggleLogin() : action === 'setup' ? a.showSetup() : undefined; unmount(); const writes = hooks.writes;
    pending.reject(new Error('closed')); await request; await flush(); a.refresh(); a.selectClient('generic'); await a.toggleLogin(); await a.showSetup(); expect(hooks.writes).toBe(writes);
    expect(f.api.getEngineStatus).toHaveBeenCalledOnce(); expect(f.api.setEngineStartAtLogin).toHaveBeenCalledTimes(action === 'toggle' ? 1 : 0); expect(f.api.getAgentClientSetup).toHaveBeenCalledTimes(action === 'setup' ? 1 : 0);
  });
  it('exposes pending/error recovery and confirmed login state in the Activity controls', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
    expect(source.includes('aria-pressed={engine?.startsAtLogin}')).toBe(true);
    expect(source.includes('onClick={controls.refresh}')).toBe(true);
    expect(source.includes('disabled={controls.configuring || Boolean(setupResult)}')).toBe(true);
    expect(source.includes('onClose={() => controls.closeSetup(setupResult)}')).toBe(true);
  });
});
