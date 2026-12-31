/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import {
  findGroupForTeamId,
  isValidWorkplaceTeamGroupState,
  nextDefaultChatTitle,
  WORKPLACE_TEAM_CHAT_DURABLE_KEY,
  WORKPLACE_TEAM_CHAT_LOCAL_STORAGE_KEY,
  type WorkplaceTeamChat,
  type WorkplaceTeamGroup,
  type WorkplaceTeamGroupState,
} from '@/common/team/workplaceTeamChatTypes';
import type { TTeam } from '@/common/types/team/teamTypes';

type StoreSnapshot = {
  state: WorkplaceTeamGroupState;
  hydrated: boolean;
};

function monotonicNow(prevUpdatedAt: number): number {
  return Math.max(Date.now(), prevUpdatedAt + 1);
}

function createEmptyState(updatedAt = 0): WorkplaceTeamGroupState {
  return {
    schemaVersion: 1,
    groups: [],
    updatedAt,
  };
}

function readLocalState(): WorkplaceTeamGroupState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(WORKPLACE_TEAM_CHAT_LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidWorkplaceTeamGroupState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalState(state: WorkplaceTeamGroupState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WORKPLACE_TEAM_CHAT_LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore restricted/quota storage errors.
  }
}

function persistState(state: WorkplaceTeamGroupState): void {
  writeLocalState(state);
  try {
    void ipcBridge?.org?.saveData?.(WORKPLACE_TEAM_CHAT_DURABLE_KEY, JSON.stringify(state))?.catch(() => {});
  } catch {
    // Safe no-op in WebUI/tests without org IPC
  }
}

function createInitialSnapshot(): StoreSnapshot {
  return {
    state: readLocalState() ?? createEmptyState(),
    hydrated: false,
  };
}

let snapshot: StoreSnapshot = createInitialSnapshot();
let hydrationStarted = false;
let localMutationVersion = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): StoreSnapshot {
  return snapshot;
}

function commitGroups(nextGroups: WorkplaceTeamGroup[]): WorkplaceTeamGroupState {
  localMutationVersion += 1;
  const nextState: WorkplaceTeamGroupState = {
    schemaVersion: 1,
    groups: nextGroups,
    updatedAt: monotonicNow(snapshot.state.updatedAt),
  };
  snapshot = { ...snapshot, state: nextState };
  persistState(nextState);
  notify();
  return nextState;
}

/** Hydrate persisted Workplace team chat groups from durable IPC storage with race protection. */
export async function hydrateWorkplaceTeamChatGroups(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;
  const startMutationVersion = localMutationVersion;

  try {
    const raw = await ipcBridge?.org?.loadData?.(WORKPLACE_TEAM_CHAT_DURABLE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (
        isValidWorkplaceTeamGroupState(parsed) &&
        localMutationVersion === startMutationVersion &&
        parsed.updatedAt > snapshot.state.updatedAt
      ) {
        snapshot = { state: parsed, hydrated: true };
        writeLocalState(parsed);
        notify();
        return;
      }
    }
  } catch {
    // Allow retry on transient IPC failure
    hydrationStarted = false;
  }

  snapshot = { ...snapshot, hydrated: true };
  notify();
}

/** Return the current snapshot of Workplace team chat groups (non-reactive helper). */
export function getWorkplaceTeamChatGroups(): WorkplaceTeamGroup[] {
  return snapshot.state.groups;
}

/**
 * Register a newly cloned `newTeam` chat inside `sourceTeam`'s logical group
 * (creating the group with `sourceTeam` as Chat 1 if ungrouped).
 */
export function registerChatInGroup(
  sourceTeam: Pick<TTeam, 'id' | 'name' | 'created_at' | 'updated_at'>,
  newTeam: Pick<TTeam, 'id' | 'created_at' | 'updated_at'>,
  title?: string,
  defaultFirstTitle = 'Main Chat'
): { group: WorkplaceTeamGroup; chat: WorkplaceTeamChat } {
  const existingGroup = findGroupForTeamId(snapshot.state.groups, sourceTeam.id);
  const now = monotonicNow(snapshot.state.updatedAt);

  if (existingGroup) {
    const resolvedTitle = title?.trim() || nextDefaultChatTitle(existingGroup.chats);
    const chat: WorkplaceTeamChat = {
      chatId: newTeam.id,
      title: resolvedTitle,
      createdAt: newTeam.created_at || now,
      updatedAt: newTeam.updated_at || now,
    };
    const nextGroup: WorkplaceTeamGroup = {
      ...existingGroup,
      activeChatId: newTeam.id,
      chats: existingGroup.chats.some((c) => c.chatId === newTeam.id)
        ? existingGroup.chats
        : [...existingGroup.chats, chat],
      updatedAt: now,
    };
    commitGroups(snapshot.state.groups.map((g) => (g.groupId === existingGroup.groupId ? nextGroup : g)));
    return { group: nextGroup, chat };
  }

  const firstChat: WorkplaceTeamChat = {
    chatId: sourceTeam.id,
    title: defaultFirstTitle,
    createdAt: sourceTeam.created_at || now,
    updatedAt: sourceTeam.updated_at || now,
  };
  const resolvedTitle = title?.trim() || nextDefaultChatTitle([firstChat]);
  const newChat: WorkplaceTeamChat = {
    chatId: newTeam.id,
    title: resolvedTitle,
    createdAt: newTeam.created_at || now,
    updatedAt: newTeam.updated_at || now,
  };
  const nextGroup: WorkplaceTeamGroup = {
    groupId: sourceTeam.id,
    name: sourceTeam.name,
    activeChatId: newTeam.id,
    chats: [firstChat, newChat],
    updatedAt: now,
  };
  commitGroups([...snapshot.state.groups, nextGroup]);
  return { group: nextGroup, chat: newChat };
}

export function setGroupActiveChat(groupId: string, chatId: string): void {
  const target = snapshot.state.groups.find((g) => g.groupId === groupId);
  if (!target || target.activeChatId === chatId) return;
  if (!target.chats.some((c) => c.chatId === chatId)) return;
  const now = monotonicNow(snapshot.state.updatedAt);
  commitGroups(
    snapshot.state.groups.map((g) => (g.groupId === groupId ? { ...g, activeChatId: chatId, updatedAt: now } : g))
  );
}

export function renameChatInGroup(groupId: string, chatId: string, newTitle: string): void {
  const trimmed = newTitle.trim();
  if (!trimmed) return;
  const target = snapshot.state.groups.find((g) => g.groupId === groupId);
  if (!target) return;
  const now = monotonicNow(snapshot.state.updatedAt);
  commitGroups(
    snapshot.state.groups.map((g) =>
      g.groupId === groupId
        ? {
            ...g,
            chats: g.chats.map((c) => (c.chatId === chatId ? { ...c, title: trimmed, updatedAt: now } : c)),
            updatedAt: now,
          }
        : g
    )
  );
}

/**
 * Remove a chat from its group. Returns `{ nextChatId, groupRemoved }`.
 */
export function removeChatFromGroup(
  groupId: string,
  chatId: string
): { nextChatId: string | null; groupRemoved: boolean } {
  const target = snapshot.state.groups.find((g) => g.groupId === groupId);
  if (!target) return { nextChatId: null, groupRemoved: true };

  const remaining = target.chats.filter((c) => c.chatId !== chatId);
  if (remaining.length === 0) {
    commitGroups(snapshot.state.groups.filter((g) => g.groupId !== groupId));
    return { nextChatId: null, groupRemoved: true };
  }

  const nextActive = target.activeChatId === chatId ? remaining[0].chatId : target.activeChatId;
  const now = monotonicNow(snapshot.state.updatedAt);
  commitGroups(
    snapshot.state.groups.map((g) =>
      g.groupId === groupId ? { ...g, activeChatId: nextActive, chats: remaining, updatedAt: now } : g
    )
  );
  return { nextChatId: nextActive, groupRemoved: false };
}

export function renameTeamGroup(groupId: string, newName: string): void {
  const trimmed = newName.trim();
  if (!trimmed) return;
  const target = snapshot.state.groups.find((g) => g.groupId === groupId);
  if (!target) return;
  const now = monotonicNow(snapshot.state.updatedAt);
  commitGroups(snapshot.state.groups.map((g) => (g.groupId === groupId ? { ...g, name: trimmed, updatedAt: now } : g)));
}

export function removeTeamGroup(groupId: string): void {
  if (!snapshot.state.groups.some((g) => g.groupId === groupId)) return;
  commitGroups(snapshot.state.groups.filter((g) => g.groupId !== groupId));
}

const PRUNE_GRACE_WINDOW_MS = 10_000;

/** Prune orphaned chatIds and empty groups against the live backend team list. */
export function pruneGroupsAgainstLiveTeams(liveTeamIds: readonly string[], now = Date.now()): void {
  if (!snapshot.hydrated || liveTeamIds.length === 0) return;

  const liveSet = new Set(liveTeamIds);
  let changed = false;
  const nextGroups: WorkplaceTeamGroup[] = [];

  for (const group of snapshot.state.groups) {
    if (group.chats.length === 0) {
      changed = true;
      continue;
    }
    const aliveChats = group.chats.filter((c) => liveSet.has(c.chatId) || now - c.createdAt < PRUNE_GRACE_WINDOW_MS);
    if (aliveChats.length !== group.chats.length) changed = true;
    if (aliveChats.length === 0) {
      changed = true;
      continue;
    }
    const nextActive = aliveChats.some((c) => c.chatId === group.activeChatId)
      ? group.activeChatId
      : aliveChats[0].chatId;
    if (nextActive !== group.activeChatId) changed = true;
    nextGroups.push(
      aliveChats.length === group.chats.length && nextActive === group.activeChatId
        ? group
        : { ...group, chats: aliveChats, activeChatId: nextActive }
    );
  }

  if (changed) {
    commitGroups(nextGroups);
  }
}

/** Reset store state for isolated unit/DOM tests. */
export function resetWorkplaceTeamChatStoreForTest(initial?: WorkplaceTeamGroupState): void {
  hydrationStarted = false;
  localMutationVersion = 0;
  snapshot = {
    state: initial ?? createEmptyState(),
    hydrated: true,
  };
  notify();
}

/** React hook exposing reactive Workplace multi-chat team groups and hydration state. */
export function useWorkplaceTeamChatGroups() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    void hydrateWorkplaceTeamChatGroups();
  }, []);

  return {
    groups: snap.state.groups,
    hydrated: snap.hydrated,
    updatedAt: snap.state.updatedAt,
    registerChatInGroup,
    setGroupActiveChat,
    renameChatInGroup,
    removeChatFromGroup,
    renameTeamGroup,
    removeTeamGroup,
    pruneGroupsAgainstLiveTeams,
  };
}
