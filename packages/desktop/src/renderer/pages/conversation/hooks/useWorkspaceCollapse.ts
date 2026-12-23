import { blurActiveElement } from '@/renderer/utils/ui/focus';
import {
  WORKSPACE_HAS_FILES_EVENT,
  WORKSPACE_TOGGLE_EVENT,
  dispatchWorkspaceStateEvent,
  type WorkspaceHasFilesDetail,
} from '@/renderer/utils/workspace/workspaceEvents';
import { useEffect, useRef, useState } from 'react';

type UseWorkspaceCollapseParams = {
  workspaceEnabled: boolean;
  isMobile: boolean;
  /**
   * Identifier whose change forces a mobile collapse (typically the active
   * conversation id; in team mode, the active agent's conversation id).
   */
  conversation_id?: string;
  /**
   * Stable key used to persist the user's manual toggle preference. Single-chat
   * uses `conversation_id`; team mode passes `team_id` so the preference
   * survives agent-tab switches and follows the team as a whole.
   */
  preferenceKey?: string;
  /**
   * True when the current workspace is an auto-created temporary one (no folder
   * picked by the user). Auto-expand on hasFiles is suppressed in that case so
   * that "send 你好 without picking a folder" leaves the panel collapsed.
   */
  isTemporaryWorkspace?: boolean;
};

type UseWorkspaceCollapseReturn = {
  rightSiderCollapsed: boolean;
  setRightSiderCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
};

const LAST_WORKSPACE_PREFERENCE_KEY = 'workspace-preference-last';

const readWorkspacePreference = (preferenceKey?: string): 'expanded' | 'collapsed' | null => {
  if (typeof window === 'undefined') return null;
  try {
    if (preferenceKey) {
      const stored = localStorage.getItem(`workspace-preference-${preferenceKey}`);
      if (stored === 'expanded' || stored === 'collapsed') {
        return stored;
      }
    }
    const lastStored = localStorage.getItem(LAST_WORKSPACE_PREFERENCE_KEY);
    if (lastStored === 'expanded' || lastStored === 'collapsed') {
      return lastStored;
    }
  } catch {
    // ignore errors
  }
  return null;
};

/**
 * Manages workspace panel collapse/expand state.
 *
 * Default: collapsed. The panel never auto-expands on file events — it opens
 * only when the user manually expanded it (persisted under
 * `workspace-preference-${preferenceKey}` with a fallback to the last manual
 * toggle state under `workspace-preference-last`).
 */
export function useWorkspaceCollapse({
  workspaceEnabled,
  isMobile,
  conversation_id,
  preferenceKey,
  isTemporaryWorkspace: _isTemporaryWorkspace,
}: UseWorkspaceCollapseParams): UseWorkspaceCollapseReturn {
  // Default: restore user preference (or last state) if present, otherwise stay collapsed.
  const [rightSiderCollapsed, setRightSiderCollapsed] = useState<boolean>(() => {
    if (isMobile) return true;
    return readWorkspacePreference(preferenceKey) !== 'expanded';
  });

  // Keep preference in sync when active conversation/team changes
  useEffect(() => {
    if (isMobile) {
      setRightSiderCollapsed(true);
      return;
    }
    const stored = readWorkspacePreference(preferenceKey);
    if (stored === 'expanded') {
      setRightSiderCollapsed(false);
    } else if (stored === 'collapsed') {
      setRightSiderCollapsed(true);
    }
  }, [preferenceKey, isMobile]);

  // Mirror ref for collapse state
  const rightCollapsedRef = useRef(rightSiderCollapsed);

  // Keep ref in sync
  useEffect(() => {
    rightCollapsedRef.current = rightSiderCollapsed;
  }, [rightSiderCollapsed]);

  // Listen for workspace toggle events
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleWorkspaceToggle = (event: Event) => {
      if (!workspaceEnabled) {
        return;
      }
      // Mark the cancelable event as handled so keyboard callers only suppress
      // the native shortcut when a mounted workspace actually toggles.
      event.preventDefault();
      setRightSiderCollapsed((prev) => {
        const newState = !prev;
        const nextPreference = newState ? 'collapsed' : 'expanded';
        try {
          if (preferenceKey) {
            localStorage.setItem(`workspace-preference-${preferenceKey}`, nextPreference);
          }
          localStorage.setItem(LAST_WORKSPACE_PREFERENCE_KEY, nextPreference);
        } catch {
          // ignore errors
        }
        return newState;
      });
    };
    window.addEventListener(WORKSPACE_TOGGLE_EVENT, handleWorkspaceToggle);
    return () => {
      window.removeEventListener(WORKSPACE_TOGGLE_EVENT, handleWorkspaceToggle);
    };
  }, [workspaceEnabled, preferenceKey]);

  // Respect persisted user preference when workspace file state arrives (never auto-expand)
  useEffect(() => {
    if (typeof window === 'undefined' || !workspaceEnabled) {
      return undefined;
    }
    const handleHasFiles = (event: Event) => {
      void (event as CustomEvent<WorkspaceHasFilesDetail>).detail;

      // Mobile: always keep workspace collapsed to avoid covering main chat area
      if (isMobile) {
        if (!rightCollapsedRef.current) {
          setRightSiderCollapsed(true);
        }
        return;
      }

      const userPreference = readWorkspacePreference(preferenceKey);
      const shouldCollapse = userPreference !== 'expanded';
      if (shouldCollapse !== rightCollapsedRef.current) {
        setRightSiderCollapsed(shouldCollapse);
      }
    };
    window.addEventListener(WORKSPACE_HAS_FILES_EVENT, handleHasFiles);
    return () => {
      window.removeEventListener(WORKSPACE_HAS_FILES_EVENT, handleHasFiles);
    };
  }, [isMobile, workspaceEnabled, preferenceKey]);

  // Broadcast workspace state event
  useEffect(() => {
    if (!workspaceEnabled) {
      dispatchWorkspaceStateEvent(true);
      return;
    }
    dispatchWorkspaceStateEvent(rightSiderCollapsed);
  }, [rightSiderCollapsed, workspaceEnabled]);

  // Force collapse when workspace is disabled
  useEffect(() => {
    if (!workspaceEnabled) {
      setRightSiderCollapsed(true);
    }
  }, [workspaceEnabled]);

  // Mobile: force collapse when entering mobile mode
  useEffect(() => {
    if (!workspaceEnabled || !isMobile || rightCollapsedRef.current) {
      return;
    }
    setRightSiderCollapsed(true);
  }, [isMobile, workspaceEnabled]);

  // Mobile: force collapse workspace on conversation switch to prevent overlay
  useEffect(() => {
    if (!workspaceEnabled || !isMobile) {
      return;
    }
    setRightSiderCollapsed(true);
  }, [conversation_id, isMobile, workspaceEnabled]);

  // Mobile: blur active element on conversation switch to prevent soft keyboard
  useEffect(() => {
    if (!isMobile) {
      return;
    }
    const rafId = requestAnimationFrame(() => {
      blurActiveElement();
    });
    return () => cancelAnimationFrame(rafId);
  }, [conversation_id, isMobile]);

  return { rightSiderCollapsed, setRightSiderCollapsed };
}
