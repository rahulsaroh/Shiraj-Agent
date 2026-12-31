/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export {
  createWorkplaceTeamChat,
  deleteWorkplaceTeamChat,
  deleteWorkplaceTeamGroup,
  renameWorkplaceTeamGroup,
} from './workplaceTeamChatService';
export {
  getWorkplaceTeamChatGroups,
  hydrateWorkplaceTeamChatGroups,
  pruneGroupsAgainstLiveTeams,
  registerChatInGroup,
  removeChatFromGroup,
  removeTeamGroup,
  renameChatInGroup,
  renameTeamGroup,
  resetWorkplaceTeamChatStoreForTest,
  setGroupActiveChat,
  useWorkplaceTeamChatGroups,
} from './workplaceTeamChatStore';
export { WorkplaceTeamChatRow, type WorkplaceTeamChatRowProps } from './WorkplaceTeamChatRow';
export { TeamChatSwitcher, type TeamChatSwitcherProps } from './TeamChatSwitcher';
