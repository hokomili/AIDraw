import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isAgentClientId, type AgentClientId, type AgentClientSetupResult } from '../common/agent-clients';
import type { EngineStatus } from '../common/contracts';
import { usePointerState } from './canvas/use-pointer-state';

export function useEngineControls() {
  const [engine, setEngine, engineRef] = usePointerState<EngineStatus | undefined>(undefined);
  const [enginePending, setEnginePending, enginePendingRef] = usePointerState<'refresh' | 'toggle' | undefined>(undefined);
  const [engineError, setEngineError] = useState<string>();
  const [refreshPulse, setRefreshPulse] = useState(0);
  const [client, setClient, clientRef] = usePointerState<AgentClientId>('codex');
  const [setup, setSetup, setupRef] = usePointerState<AgentClientSetupResult | undefined>(undefined);
  const [configuring, setConfiguring, configuringRef] = usePointerState(false);
  const [setupError, setSetupError] = useState<string>();
  const lifetime = useRef({ active: false, visit: {} });
  useLayoutEffect(() => {
    const owner = lifetime.current; owner.active = true; owner.visit = {};
    return () => { owner.active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    setEnginePending('refresh'); setEngineError(undefined);
    void (async () => {
      try { const result = await window.aidraw.getEngineStatus(); if (active && lifetime.current.active) setEngine(result); }
      catch { if (active && lifetime.current.active) { setEngine(undefined); setEngineError('Engine status could not be loaded. Refresh status to try again.'); } }
      finally { if (active && lifetime.current.active) setEnginePending(undefined); }
    })();
    return () => { active = false; };
  }, [refreshPulse, setEngine, setEnginePending]);
  const refresh = () => {
    if (!lifetime.current.active || enginePendingRef.current) return;
    setEnginePending('refresh'); setRefreshPulse((value) => value + 1);
  };
  const toggleLogin = async () => {
    const previous = engineRef.current;
    if (!lifetime.current.active || enginePendingRef.current || !previous?.startAtLoginSupported) return;
    const visit = lifetime.current.visit;
    const current = () => lifetime.current.active && lifetime.current.visit === visit;
    setEnginePending('toggle'); setEngineError(undefined);
    try {
      const result = await window.aidraw.setEngineStartAtLogin(!previous.startsAtLogin);
      if (current()) setEngine(result);
    } catch {
      if (current()) { setEngine(undefined); setEngineError('The start-at-login change could not be confirmed. Refresh status before trying again.'); }
    } finally { if (current()) setEnginePending(undefined); }
  };
  const showSetup = async () => {
    if (!lifetime.current.active || configuringRef.current || setupRef.current) return;
    const requestedClient = clientRef.current;
    const visit = lifetime.current.visit;
    const current = () => lifetime.current.active && lifetime.current.visit === visit;
    setConfiguring(true); setSetupError(undefined);
    try {
      const result = await window.aidraw.getAgentClientSetup(requestedClient);
      if (!current()) return;
      if (result.clientId !== requestedClient) throw new Error('Client setup response changed.');
      setSetup(result);
    } catch {
      if (current()) setSetupError('Client setup could not be prepared. Try Show setup again.');
    } finally { if (current()) setConfiguring(false); }
  };
  return { engine, enginePending, engineError, client, setup, configuring, setupError, refresh, toggleLogin, showSetup,
    selectClient: (value: string) => {
      if (!lifetime.current.active || configuringRef.current || setupRef.current || !isAgentClientId(value)) return;
      setClient(value); setSetupError(undefined);
    },
    closeSetup: (result: AgentClientSetupResult) => {
      if (lifetime.current.active && setupRef.current === result) setSetup(undefined);
    },
  };
}
