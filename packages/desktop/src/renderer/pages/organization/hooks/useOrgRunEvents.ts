/**
 * Hook to subscribe to main-process org run events
 * Transforms main-process events into Zustand store updates
 */

import { useEffect, useCallback } from 'react';
import { useOrgStore } from '../store/useOrgStore';
import { ipcBridge } from '@/common';

export function useOrgRunEvents(): void {
  const { setRunState, updateRunProgress, addRun, removeRun, addApprovalRequest } = useOrgStore();

  useEffect(() => {
    // Subscribe to run progress events
    const unsubscribeProgress = ipcBridge.org.onRunProgress((event) => {
      const { type, runId, progress, message, error } = event;

      switch (type) {
        case 'progress':
          updateRunProgress(runId, progress, message);
          break;
        case 'completed':
          setRunState(runId, { status: 'completed', progress: 100, message });
          break;
        case 'failed':
          setRunState(runId, { status: 'failed', error: error ?? 'Unknown error', progress: progress ?? 0 });
          break;
        case 'cancelled':
          setRunState(runId, { status: 'cancelled', message: message ?? 'Cancelled' });
          break;
      }
    });

    // Subscribe to approval requested events
    const unsubscribeApproval = ipcBridge.org.onApprovalRequested((event) => {
      const { requestId, runId, tool, params, message } = event;
      // Store approval request in Zustand for UI display
      addApprovalRequest({
        requestId,
        runId,
        tool,
        params,
        message,
        status: 'pending',
        timestamp: Date.now(),
      });
    });

    // Cleanup subscriptions on unmount
    return () => {
      unsubscribeProgress();
      unsubscribeApproval();
    };
  }, [setRunState, updateRunProgress, addRun, removeRun, addApprovalRequest]);

  // Recovery function for app startup
  const recoverInFlightRuns = useCallback(async () => {
    try {
      const runs = await ipcBridge.org.getRunState?.({ runId: undefined });
      if (runs && Array.isArray(runs)) {
        for (const run of runs) {
          if (run.status === 'running' || run.status === 'pending') {
            addRun(run);
          }
        }
      }
    } catch (error) {
      console.error('[useOrgRunEvents] Failed to recover in-flight runs:', error);
    }
  }, [addRun]);

  return { recoverInFlightRuns };
}
