/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import type {
  TriageApprovalQueueItem,
  TriageIpcResult,
  TriageKillSwitchSnapshot,
  TriageOutboxStatus,
} from '@/common/triage';

const DEFAULT_QUEUE_STATUSES: TriageOutboxStatus[] = [
  'pending_approval',
  'queued_auto',
  'unknown',
  'failed_permanent',
  'retry_wait',
];

const DEFAULT_KILL_SWITCHES: TriageKillSwitchSnapshot = {
  globalPauseAll: false,
  globalPauseReason: null,
  triageAutoReplyPaused: false,
  triageAutoReplyReason: null,
  triageAutoReplyPausedAt: null,
  triageAutoReplyPausedBy: null,
  pausedAccountIds: [],
};

const UNAVAILABLE: TriageIpcResult<never> = { success: false, error: 'Triage IPC bridge unavailable' };

function getElectronApi() {
  return typeof window !== 'undefined' ? window.electronAPI : undefined;
}

export function useTriageApprovalQueue(options?: { statuses?: TriageOutboxStatus[]; limit?: number }) {
  const [items, setItems] = useState<TriageApprovalQueueItem[]>([]);
  const [killSwitches, setKillSwitches] = useState<TriageKillSwitchSnapshot>(DEFAULT_KILL_SWITCHES);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const statusesKey = (options?.statuses ?? DEFAULT_QUEUE_STATUSES).join(',');
  const limit = options?.limit ?? 50;

  const refresh = useCallback(async () => {
    try {
      const api = getElectronApi();
      const statusList = statusesKey ? (statusesKey.split(',') as TriageOutboxStatus[]) : DEFAULT_QUEUE_STATUSES;
      if (!api?.triageListOutbox) {
        setItems([]);
        setLoading(false);
        return;
      }
      const [outboxRes, ksRes] = await Promise.all([
        api.triageListOutbox({ statuses: statusList, limit }),
        api.triageGetKillSwitchState
          ? api.triageGetKillSwitchState()
          : Promise.resolve({ success: true as const, data: DEFAULT_KILL_SWITCHES }),
      ]);
      if (outboxRes.success) {
        setItems(outboxRes.data);
        setError(null);
      } else {
        setError(outboxRes.error);
      }
      if (ksRes.success) {
        setKillSwitches(ksRes.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [statusesKey, limit]);

  useEffect(() => {
    void refresh();
    const api = getElectronApi();
    if (!api?.onTriageOutboxChanged) return undefined;
    const unsubscribe = api.onTriageOutboxChanged(() => {
      void refresh();
    });
    return () => {
      unsubscribe();
    };
  }, [refresh]);

  const approveItem = useCallback(
    async (
      outboxId: string,
      expectedBindingHash: string,
      approvedChannel: 'desktop_ui' | 'life_card' = 'desktop_ui'
    ) => {
      setBusyId(outboxId);
      try {
        const api = getElectronApi();
        if (!api?.triageApproveOutbox) return UNAVAILABLE;
        const res = await api.triageApproveOutbox({
          outboxId,
          expectedBindingHash,
          approvedChannel,
          dispatchNow: true,
        });
        await refresh();
        return res;
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  const editAndApproveItem = useCallback(
    async (outboxId: string, editedBody: string, approvedChannel: 'desktop_ui' | 'life_card' = 'desktop_ui') => {
      setBusyId(outboxId);
      try {
        const api = getElectronApi();
        if (!api?.triageEditAndApproveOutbox) return UNAVAILABLE;
        const res = await api.triageEditAndApproveOutbox({
          outboxId,
          editedBody,
          approvedChannel,
          dispatchNow: true,
        });
        await refresh();
        return res;
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  const rejectItem = useCallback(
    async (outboxId: string, reason?: string) => {
      setBusyId(outboxId);
      try {
        const api = getElectronApi();
        if (!api?.triageRejectOutbox) return UNAVAILABLE;
        const res = await api.triageRejectOutbox({ outboxId, reason });
        await refresh();
        return res;
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  const cancelInGrace = useCallback(
    async (outboxId: string) => {
      setBusyId(outboxId);
      try {
        const api = getElectronApi();
        if (!api?.triageCancelOutboxInGrace) return UNAVAILABLE;
        const res = await api.triageCancelOutboxInGrace(outboxId);
        await refresh();
        return res;
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  const toggleAutoReplyPause = useCallback(
    async (paused: boolean) => {
      setBusyId('__kill_switch__');
      try {
        const api = getElectronApi();
        if (!api?.triageSetAutoReplyKillSwitch) return UNAVAILABLE;
        const res = await api.triageSetAutoReplyKillSwitch({
          paused,
          reason: paused ? 'Paused from Triage Approval Queue' : undefined,
          actor: 'user',
        });
        if (res.success) {
          setKillSwitches(res.data);
        }
        await refresh();
        return res;
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  return {
    items,
    killSwitches,
    loading,
    busyId,
    error,
    refresh,
    approveItem,
    editAndApproveItem,
    rejectItem,
    cancelInGrace,
    toggleAutoReplyPause,
  };
}
