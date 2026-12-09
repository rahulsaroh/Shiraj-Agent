import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { bridge } from '../services/bridge';
import { wsService } from '../services/websocket';
import { notificationsService } from '../services/notifications';
import { useConnection } from './ConnectionContext';

/**
 * Organization types for mobile
 * Simplified versions of desktop org types for mobile display
 */
export type OrgDepartment = {
  id: string;
  name: string;
  description?: string;
  memberIds: string[];
};

export type OrgProject = {
  id: string;
  name: string;
  departmentId?: string;
  workspacePath?: string;
};

export type OrgRun = {
  runId: string;
  directiveId: string;
  directive: string;
  status: 'running' | 'interrupted' | 'completed' | 'failed' | 'cancelled';
  targetNodeId?: string;
  projectId?: string;
  departmentId?: string;
  teamId?: string;
  depth: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  resultPayload?: string;
  idempotencyKey: string;
};

export type ApprovalRequest = {
  requestId: string;
  expiresAt?: number;
  kind: 'shell' | 'file_write' | 'file_read';
  projectId: string;
  reason: string;
  command?: string;
  cwd?: string;
  filePath?: string;
};

export type OrgEvent = {
  type: string;
  payload: unknown;
  timestamp: number;
  seq: number;
};

type OrgContextType = {
  departments: OrgDepartment[];
  projects: OrgProject[];
  runningTasks: OrgRun[];
  approvals: ApprovalRequest[];
  isLoading: boolean;
  sendDirective: (directive: string, toNodeId?: string) => Promise<boolean>;
  respondToApproval: (requestId: string, decision: 'allow' | 'allow_always' | 'deny') => void;
  refresh: () => Promise<void>;
};

const OrgContext = createContext<OrgContextType>({
  departments: [],
  projects: [],
  runningTasks: [],
  approvals: [],
  isLoading: false,
  sendDirective: async () => false,
  respondToApproval: () => {},
  refresh: async () => {},
});

export function OrgProvider({ children }: { children: React.ReactNode }) {
  const [departments, setDepartments] = useState<OrgDepartment[]>([]);
  const [projects, setProjects] = useState<OrgProject[]>([]);
  const [runningTasks, setRunningTasks] = useState<OrgRun[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { connectionState } = useConnection();
  const approvalsRef = useRef<ApprovalRequest[]>([]);

  // Keep ref in sync for event handler
  useEffect(() => {
    approvalsRef.current = approvals;
    // Update badge count based on pending approvals
    void notificationsService.setBadgeCount(approvals.length);
  }, [approvals]);

  // Initialize notifications on mount
  useEffect(() => {
    void notificationsService.initialize();
  }, []);

  // Register the Expo push token with the desktop so it can push alerts
  // (approval requests, task failures) even when the app is backgrounded.
  useEffect(() => {
    if (connectionState !== 'connected') return;
    void (async () => {
      try {
        await notificationsService.initialize();
        const token = notificationsService.getPushToken();
        if (!token) return;
        await bridge.request('org:registerMobilePushToken', { token, platform: Platform.OS });
      } catch {
        // Best-effort: older desktop builds may not expose this provider yet.
      }
    })();
  }, [connectionState]);

  const refresh = useCallback(async () => {
    if (connectionState !== 'connected') return;
    setIsLoading(true);
    try {
      // Fetch running tasks
      const runState = await bridge.request<{ running: OrgRun[]; busy: boolean }>('org:getRunState', {});
      if (runState?.running) {
        setRunningTasks(runState.running);
      }

      // Fetch org bundle for departments and projects
      const bundle = await bridge.request<unknown>('org:getFullBundle', {});
      if (bundle && typeof bundle === 'object') {
        const b = bundle as {
          departments?: OrgDepartment[];
          projects?: OrgProject[];
          hierarchy?: { departments?: OrgDepartment[]; projects?: OrgProject[] };
        };
        if (b.departments) {
          setDepartments(b.departments);
        } else if (b.hierarchy?.departments) {
          setDepartments(b.hierarchy.departments);
        }
        if (b.projects) {
          setProjects(b.projects);
        } else if (b.hierarchy?.projects) {
          setProjects(b.hierarchy.projects);
        }
      }
    } catch (e) {
      console.warn('[Org] Failed to fetch org state:', e);
    } finally {
      setIsLoading(false);
    }
  }, [connectionState]);

  // Auto-refresh when connected
  useEffect(() => {
    if (connectionState === 'connected') {
      void refresh();
    }
  }, [connectionState, refresh]);

  // Listen for org events via WebSocket
  useEffect(() => {
    if (connectionState !== 'connected') return;

    // Listen for approval requests
    const unsubApproval = bridge.on('org:approval-request', (data: unknown) => {
      const req = data as ApprovalRequest;
      if (req && req.requestId) {
        setApprovals((prev) => {
          // Avoid duplicates
          if (prev.some((a) => a.requestId === req.requestId)) {
            return prev;
          }
          return [...prev, req];
        });
        // Send push notification for approval request
        void notificationsService.notifyApprovalRequest(req.projectId, req.kind, req.reason);
      }
    });

    // Listen for org events (run progress, etc.) via the bridge.
    // NOTE: must NOT call wsService.onMessage here — it holds a single handler
    // owned by the bridge singleton; overwriting it breaks every bridge request.
    const unsubEvent = bridge.on('org:event', (data: unknown) => {
      try {
        const event = typeof data === 'string' ? JSON.parse(data) : data;
        const evt = event as OrgEvent;
        if (evt.type === 'org.runProgress') {
          const payload = evt.payload as {
            runId: string;
            directiveId: string;
            status: string;
            nodeId: string;
            message: string;
            timestamp: number;
          };
          // Update running tasks based on progress
          setRunningTasks((prev) => {
            const existing = prev.find((t) => t.runId === payload.runId);
            if (payload.status === 'completed' || payload.status === 'failed') {
              // Send notification for task completion/failure
              if (payload.status === 'failed') {
                void notificationsService.notifyTaskFailed(payload.directiveId, payload.message);
              } else {
                void notificationsService.notifyTaskCompleted(payload.message);
              }
              return prev.filter((t) => t.runId !== payload.runId);
            }
            if (existing) {
              return prev.map((t) =>
                t.runId === payload.runId ? { ...t, status: payload.status as OrgRun['status'] } : t
              );
            }
            return prev;
          });
        }
      } catch (e) {
        console.warn('[Org] Failed to parse org event:', e);
      }
    });

    // Poll for running tasks every 10 seconds
    const pollTimer = setInterval(() => {
      void refresh();
    }, 10000);

    return () => {
      unsubApproval();
      unsubEvent();
      clearInterval(pollTimer);
    };
  }, [connectionState, refresh]);

  // Clean up expired approvals
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setApprovals((prev) => prev.filter((a) => !a.expiresAt || a.expiresAt > now));
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const sendDirective = useCallback(
    async (directive: string, toNodeId: string = 'root-ceo'): Promise<boolean> => {
      if (connectionState !== 'connected') return false;
      try {
        const idempotencyKey = `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const result = await bridge.request<{ ok: boolean; error?: string }>('org:runDirective', {
          fromNodeId: 'mobile-device',
          toNodeId,
          directive,
          depth: 0,
          idempotencyKey,
        });
        if (result?.ok) {
          // Refresh to show the new task
          setTimeout(() => void refresh(), 500);
          return true;
        }
        console.warn('[Org] Directive failed:', result?.error);
        return false;
      } catch (e) {
        console.warn('[Org] Failed to send directive:', e);
        return false;
      }
    },
    [connectionState, refresh]
  );

  const respondToApproval = useCallback((requestId: string, decision: 'allow' | 'allow_always' | 'deny') => {
    // Send decision back to desktop via WebSocket
    wsService.send('org:approval-decision', { requestId, decision });
    // Remove from local list immediately for responsive UI
    setApprovals((prev) => prev.filter((a) => a.requestId !== requestId));
  }, []);

  return (
    <OrgContext.Provider
      value={{
        departments,
        projects,
        runningTasks,
        approvals,
        isLoading,
        sendDirective,
        respondToApproval,
        refresh,
      }}
    >
      {children}
    </OrgContext.Provider>
  );
}

export function useOrg() {
  return useContext(OrgContext);
}
