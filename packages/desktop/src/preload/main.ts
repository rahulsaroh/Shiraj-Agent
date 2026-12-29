/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

// Hook Sentry IPC so renderer SDK uses ipcRenderer.send instead of falling
// back to fetch('sentry-ipc://...') which floods the DevTools Network panel.
// Bundled into preload by `externalizeDepsPlugin({ exclude: [...] })` so
// Electron's sandbox-mode preload doesn't try to resolve node_modules.
import type { ChatFileRef } from '@/common/types/chatFile';
import '@sentry/electron/preload';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { COMPANION_CHANNELS, type CompanionAppId } from '@/common/types/companionApps';
import { ADAPTER_BRIDGE_EVENT_KEY } from '../common/adapter/constant';

type OrgEventSubscriber = (payload: { type: string; payload?: unknown }) => void;
const orgEventSubscribers = new Set<OrgEventSubscriber>();
let orgEventAttached = false;

const dispatchPreloadOrgEvent = (_event: unknown, payload: unknown): void => {
  const typed = payload as { type: string; payload?: unknown };
  for (const subscriber of orgEventSubscribers) {
    try {
      subscriber(typed);
    } catch (error) {
      console.error('[preload] org:event subscriber failed:', error);
    }
  }
};

/**
 * @description 注入到renderer进程中, 用于与main进程通信
 */
contextBridge.exposeInMainWorld('electronAPI', {
  listCompanionApps: () => ipcRenderer.invoke(COMPANION_CHANNELS.list),
  installCompanionApp: (id: CompanionAppId) => ipcRenderer.invoke(COMPANION_CHANNELS.install, id),
  runCompanionApp: (id: CompanionAppId) => ipcRenderer.invoke(COMPANION_CHANNELS.run, id),
  minimizePet: () => ipcRenderer.send('pet:minimize'),
  setPetAssistantCompact: (compact: boolean) => ipcRenderer.send('pet:set-assistant-compact', compact),
  setPetState: (state: string) => ipcRenderer.send('pet:set-state', state),
  onPetMinimized: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('pet:minimized', handler);
    return () => {
      ipcRenderer.off('pet:minimized', handler);
    };
  },
  onPetOpenMode: (callback: (payload: { mode: 'skydive' | 'teams'; autoListen?: boolean }) => void) => {
    const handler = (_event: unknown, payload: { mode: 'skydive' | 'teams'; autoListen?: boolean }) =>
      callback(payload);
    ipcRenderer.on('pet:open-mode', handler);
    return () => {
      ipcRenderer.off('pet:open-mode', handler);
    };
  },
  emit: (name: string, data: unknown) => {
    return ipcRenderer
      .invoke(
        ADAPTER_BRIDGE_EVENT_KEY,
        JSON.stringify({
          name: name,
          data: data,
        })
      )
      .catch((error) => {
        console.error('IPC invoke error:', error);
        throw error;
      });
  },

  on: (callback: (payload: { event: unknown; value: unknown }) => void) => {
    const handler = (event: unknown, value: unknown) => {
      callback({ event, value });
    };
    ipcRenderer.on(ADAPTER_BRIDGE_EVENT_KEY, handler);
    return () => {
      ipcRenderer.off(ADAPTER_BRIDGE_EVENT_KEY, handler);
    };
  },

  // 获取拖拽文件/目录的绝对路径 / Get absolute path of dragged file/directory
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  // Native folder picker (directory selection). Falls back to a typed/pasted path
  // when the native dialog is unavailable; returns the chosen absolute path(s).
  selectDirectory: (options?: { defaultPath?: string }) =>
    ipcRenderer
      .invoke(
        ADAPTER_BRIDGE_EVENT_KEY,
        JSON.stringify({
          name: 'show-open',
          data: {
            defaultPath: options?.defaultPath,
            properties: ['openDirectory', 'createDirectory'],
          },
        })
      )
      .then((res: unknown) => {
        const parsed = res as { filePaths?: string[] };
        return parsed.filePaths;
      })
      .catch((error) => {
        console.error('selectDirectory error:', error);
        throw error;
      }),
  // Feedback: collect and compress recent log files
  collectFeedbackLogs: () => ipcRenderer.invoke('feedback:collect-logs'),
  // Feedback: capture screenshot of the current window
  captureFeedbackScreenshot: () => ipcRenderer.invoke('feedback:capture-screenshot'),
  // Feedback: forward diagnostics logs to main process console
  logFeedbackEvent: (payload: { details?: unknown; level: 'info' | 'warn' | 'error'; message: string }) =>
    ipcRenderer.send('feedback:renderer-log', payload),
  recoverCorruptedDatabase: () => ipcRenderer.invoke('backend:recover-corrupted-database'),
  // Browser automation commands
  browserNavigate: (url: string) => ipcRenderer.invoke('browser:navigate', url),
  browserClick: (selector: string) => ipcRenderer.invoke('browser:click', selector),
  browserType: (selector: string, text: string) => ipcRenderer.invoke('browser:type', selector, text),
  browserScroll: (x: number, y: number) => ipcRenderer.invoke('browser:scroll', x, y),
  browserScreenshot: () => ipcRenderer.invoke('browser:screenshot'),
  browserGetProfiles: () => ipcRenderer.invoke('browser:getProfiles'),
  browserGetActiveProfile: () => ipcRenderer.invoke('browser:getActiveProfile'),
  browserSetActiveProfile: (id: string) => ipcRenderer.invoke('browser:setActiveProfile', id),
  browserCreateProfile: (input: unknown) => ipcRenderer.invoke('browser:createProfile', input),
  browserUpdateProfile: (input: unknown) => ipcRenderer.invoke('browser:updateProfile', input),
  browserDeleteProfile: (id: string) => ipcRenderer.invoke('browser:deleteProfile', id),
  browserClearProfileData: (id: string) => ipcRenderer.invoke('browser:clearProfileData', id),
  browserProbeExternalChrome: (port?: number) => ipcRenderer.invoke('browser:probeExternalChrome', port),
  browserLaunchExternalChrome: (config: unknown) => ipcRenderer.invoke('browser:launchExternalChrome', config),
  browserExecuteAction: (request: unknown) => ipcRenderer.invoke('browser:executeAction', request),
  browserGetSnapshot: (options?: unknown) => ipcRenderer.invoke('browser:getSnapshot', options),
  browserTakeScreenshot: (options?: unknown) => ipcRenderer.invoke('browser:takeScreenshot', options),
  browserWaitForDownload: (options?: unknown) => ipcRenderer.invoke('browser:waitForDownload', options),
  browserGetDownloads: () => ipcRenderer.invoke('browser:getDownloads'),
  browserGetToolDefinitions: () => ipcRenderer.invoke('browser:getToolDefinitions'),
  browserCallTool: (payload: { tool: string; args?: unknown; taskId?: string }) =>
    ipcRenderer.invoke('browser:callTool', payload),
  browserCancelToolTask: (taskId: string) => ipcRenderer.invoke('browser:cancelToolTask', taskId),
  browserGetWorkflows: () => ipcRenderer.invoke('browser:getWorkflows'),
  browserExecuteWorkflow: (payload: { workflowId: string; params?: unknown; profileId?: string }) =>
    ipcRenderer.invoke('browser:executeWorkflow', payload),
  browserPostSocial: (options: unknown) => ipcRenderer.invoke('browser:postSocial', options),
  browserRespondSafetyApproval: (payload: { requestId: string; approved: boolean; rememberChoice?: boolean }) =>
    ipcRenderer.invoke('browser:respondSafetyApproval', payload),
  browserSetSafetyAutoApprove: (payload: { actionType: string; enabled: boolean }) =>
    ipcRenderer.invoke('browser:setSafetyAutoApprove', payload),
  browserGetSafetyAutoApprove: (actionType: string) => ipcRenderer.invoke('browser:getSafetyAutoApprove', actionType),
  browserSetSocialDailyCap: (cap: number) => ipcRenderer.invoke('browser:setSocialDailyCap', cap),
  browserGetSocialDailyCap: () => ipcRenderer.invoke('browser:getSocialDailyCap'),
  browserGetSocialDailyCount: (platform: string) => ipcRenderer.invoke('browser:getSocialDailyCount', platform),
  browserRecordHistory: (entry: { url: string; title?: string; favicon?: string }) =>
    ipcRenderer.invoke('browser:recordHistory', entry),
  browserGetHistory: (limit?: number) => ipcRenderer.invoke('browser:getHistory', limit),
  browserClearHistory: () => ipcRenderer.invoke('browser:clearHistory'),
  browserDeleteHistoryEntry: (id: string) => ipcRenderer.invoke('browser:deleteHistoryEntry', id),
  browserGetAuditLogs: (filter?: unknown) => ipcRenderer.invoke('browser:getAuditLogs', filter),
  browserGetAuditRetentionDays: () => ipcRenderer.invoke('browser:getAuditRetentionDays'),
  browserSetAuditRetentionDays: (days: number) => ipcRenderer.invoke('browser:setAuditRetentionDays', days),
  browserClearAuditLogs: () => ipcRenderer.invoke('browser:clearAuditLogs'),
  browserRespondSensitiveApproval: (payload: { id: string; approved: boolean; alwaysAllow?: boolean }) =>
    ipcRenderer.invoke('browser:respondSensitiveApproval', payload),
  browserMarkSessionHealthy: (profileId: string) => ipcRenderer.invoke('browser:markSessionHealthy', profileId),
  browserAssignProfileScope: (payload: { profileId: string; scopeType: string; scopeId: string }) =>
    ipcRenderer.invoke('browser:assignProfileScope', payload),
  browserUnassignProfileScope: (payload: { profileId: string; scopeType: string; scopeId: string }) =>
    ipcRenderer.invoke('browser:unassignProfileScope', payload),
  browserGetAssignedProfiles: (payload: { scopeType: string; scopeId: string }) =>
    ipcRenderer.invoke('browser:getAssignedProfiles', payload),
  onBrowserToolProgress: (callback: (event: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('browser:toolProgress', handler);
    return () => {
      ipcRenderer.off('browser:toolProgress', handler);
    };
  },
  onBrowserSafetyApprovalRequest: (callback: (request: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('browser:safetyApprovalRequest', handler);
    return () => {
      ipcRenderer.off('browser:safetyApprovalRequest', handler);
    };
  },
  onBrowserSensitiveApprovalRequest: (callback: (request: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('browser:sensitiveApprovalRequested', handler);
    return () => {
      ipcRenderer.off('browser:sensitiveApprovalRequested', handler);
    };
  },
  onBrowserReloginNeeded: (callback: (event: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('browser:reloginNeeded', handler);
    return () => {
      ipcRenderer.off('browser:reloginNeeded', handler);
    };
  },
  // Teamwork Multi-Agent Orchestration APIs
  teamworkInitiate: (params: unknown) => ipcRenderer.invoke('teamwork:initiate', params),
  teamworkSubmitInterview: (params: unknown) => ipcRenderer.invoke('teamwork:submit-interview', params),
  teamworkConfirmPlan: (params: unknown) => ipcRenderer.invoke('teamwork:confirm-plan', params),
  teamworkAbort: (params: unknown) => ipcRenderer.invoke('teamwork:abort', params),
  teamworkGetState: (params: unknown) => ipcRenderer.invoke('teamwork:get-state', params),
  onTeamworkStatusUpdate: (callback: (state: unknown) => void) => {
    const handler = (_event: unknown, state: unknown) => callback(state);
    ipcRenderer.on('teamwork:status-update', handler);
    return () => {
      ipcRenderer.off('teamwork:status-update', handler);
    };
  },
  // Team Scoping & Verification APIs
  teamInitiateScoping: (params: unknown) => ipcRenderer.invoke('team:initiateScoping', params),
  teamSubmitInterviewAnswers: (params: unknown) => ipcRenderer.invoke('team:submitInterviewAnswers', params),
  teamApprovePlan: (params: unknown) => ipcRenderer.invoke('team:approvePlan', params),
  teamRejectPlan: (params: unknown) => ipcRenderer.invoke('team:rejectPlan', params),
  teamCancelScoping: (params: unknown) => ipcRenderer.invoke('team:cancelScoping', params),
  teamGetScopingState: (params: unknown) => ipcRenderer.invoke('team:getScopingState', params),
  onTeamScopingStatusChanged: (callback: (event: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('team.scopingStatusChanged', handler);
    return () => {
      ipcRenderer.off('team.scopingStatusChanged', handler);
    };
  },
  // Knowledge Repos APIs
  knowledgeRepoList: () => ipcRenderer.invoke('knowledgeRepo:list'),
  knowledgeRepoGet: (id: string) => ipcRenderer.invoke('knowledgeRepo:get', id),
  knowledgeRepoAdd: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:add', params),
  knowledgeRepoUpdate: (id: string) => ipcRenderer.invoke('knowledgeRepo:update', id),
  knowledgeRepoSyncRepo: (id: string) => ipcRenderer.invoke('knowledgeRepo:syncRepo', id),
  knowledgeRepoSyncWorkspace: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:syncWorkspace', params),
  knowledgeRepoSyncTeammate: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:syncTeammate', params),
  knowledgeRepoGetCacheDir: () => ipcRenderer.invoke('knowledgeRepo:getCacheDir'),
  knowledgeRepoSetCacheDir: (dir: string) => ipcRenderer.invoke('knowledgeRepo:setCacheDir', dir),
  knowledgeRepoOpenFolder: () => ipcRenderer.invoke('knowledgeRepo:openFolder'),
  knowledgeRepoIsCloudSyncPath: (targetPath?: string) =>
    ipcRenderer.invoke('knowledgeRepo:isCloudSyncPath', targetPath),
  knowledgeRepoRollback: (id: string) => ipcRenderer.invoke('knowledgeRepo:rollback', id),
  knowledgeRepoPin: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:pin', params),
  knowledgeRepoSetTrust: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:setTrust', params),
  knowledgeRepoRemove: (id: string) => ipcRenderer.invoke('knowledgeRepo:remove', id),
  knowledgeRepoBuildInstructions: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:buildInstructions', params),
  knowledgeRepoBuildTeamCapabilityCards: (members: unknown) =>
    ipcRenderer.invoke('knowledgeRepo:buildTeamCapabilityCards', members),
  knowledgeRepoSetTaskRunning: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:setTaskRunning', params),
  knowledgeRepoRunSetup: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:runSetup', params),
  knowledgeRepoCheckEnvironment: (repoId: string) => ipcRenderer.invoke('knowledgeRepo:checkEnvironment', repoId),
  knowledgeRepoProvisionWorkingCopy: (params: unknown) =>
    ipcRenderer.invoke('knowledgeRepo:provisionWorkingCopy', params),
  knowledgeRepoSetEnvVars: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:setEnvVars', params),
  knowledgeRepoGetAssignment: (memberKey: string) => ipcRenderer.invoke('knowledgeRepo:getAssignment', memberKey),
  knowledgeRepoSetAssignment: (params: unknown) => ipcRenderer.invoke('knowledgeRepo:setAssignment', params),
  knowledgeRepoListAssignments: () => ipcRenderer.invoke('knowledgeRepo:listAssignments'),
  onKnowledgeRepoProgress: (callback: (data: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('knowledgeRepo:progress', handler);
    return () => {
      ipcRenderer.off('knowledgeRepo:progress', handler);
    };
  },
  // Member Handbook APIs
  memberHandbookGetHandbookDir: () => ipcRenderer.invoke('memberHandbook:getHandbookDir'),
  memberHandbookSetHandbookDir: (dir: string) => ipcRenderer.invoke('memberHandbook:setHandbookDir', dir),
  memberHandbookOpenFolder: () => ipcRenderer.invoke('memberHandbook:openFolder'),
  memberHandbookCreate: (options: unknown) => ipcRenderer.invoke('memberHandbook:create', options),
  memberHandbookRead: (memberKey: string, model?: string) =>
    ipcRenderer.invoke('memberHandbook:read', memberKey, model),
  memberHandbookUpdate: (params: unknown) => ipcRenderer.invoke('memberHandbook:update', params),
  memberHandbookRename: (params: unknown) => ipcRenderer.invoke('memberHandbook:rename', params),
  memberHandbookDelete: (params: unknown) => ipcRenderer.invoke('memberHandbook:delete', params),
  memberHandbookList: () => ipcRenderer.invoke('memberHandbook:list'),
  memberHandbookGetStatus: (params: unknown) => ipcRenderer.invoke('memberHandbook:getStatus', params),
  memberHandbookRevert: (params: unknown) => ipcRenderer.invoke('memberHandbook:revert', params),
  memberHandbookListHistory: (memberKey: string) => ipcRenderer.invoke('memberHandbook:listHistory', memberKey),
  memberHandbookSetKnowledgeSection: (params: unknown) =>
    ipcRenderer.invoke('memberHandbook:setKnowledgeSection', params),
  memberHandbookGetInjectedBlock: (params: unknown) => ipcRenderer.invoke('memberHandbook:getInjectedBlock', params),
  // Gateway & Combos APIs
  gatewayGetStatus: () => ipcRenderer.invoke('gateway:getStatus'),
  gatewayGetAccounts: () => ipcRenderer.invoke('gateway:getAccounts'),
  gatewaySaveAccount: (account: unknown) => ipcRenderer.invoke('gateway:saveAccount', account),
  gatewayDeleteAccount: (id: string) => ipcRenderer.invoke('gateway:deleteAccount', id),
  gatewayGetCombos: () => ipcRenderer.invoke('gateway:getCombos'),
  gatewaySaveCombo: (combo: unknown) => ipcRenderer.invoke('gateway:saveCombo', combo),
  gatewayDeleteCombo: (id: string) => ipcRenderer.invoke('gateway:deleteCombo', id),
  gatewayGetLogs: (params?: unknown) => ipcRenderer.invoke('gateway:getLogs', params),
  gatewayClearLogs: () => ipcRenderer.invoke('gateway:clearLogs'),
  gatewayResetCooldown: (accountId: string) => ipcRenderer.invoke('gateway:resetCooldown', accountId),
  gatewaySyncBackend: () => ipcRenderer.invoke('gateway:syncBackend'),
  gatewayFetchModels: (params: unknown) => ipcRenderer.invoke('gateway:fetchModels', params),
  gatewayGoogleOAuthLogin: () => ipcRenderer.invoke('gateway:googleOAuthLogin'),
  gatewayOpenAIOAuthLogin: () => ipcRenderer.invoke('gateway:openaiOAuthLogin'),
  gatewayClaudeOAuthLogin: () => ipcRenderer.invoke('gateway:claudeOAuthLogin'),
  gatewayKiloOAuthLogin: () => ipcRenderer.invoke('gateway:kiloOAuthLogin'),
  gatewayCopilotOAuthLogin: () => ipcRenderer.invoke('gateway:copilotOAuthLogin'),
  getAionrsSessionUsage: (conversationId: string) => ipcRenderer.invoke('aionrs:getSessionUsage', conversationId),
  onGatewayLogAdded: (callback: (log: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('gateway:logAdded', handler);
    return () => {
      ipcRenderer.off('gateway:logAdded', handler);
    };
  },
  onGatewayQuotaUpdated: (callback: (account: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('gateway:quotaUpdated', handler);
    return () => {
      ipcRenderer.off('gateway:quotaUpdated', handler);
    };
  },
  // Org Mode APIs
  orgDepartmentFolder: (params: import('@/common/types/platform/electron').OrgDepartmentFolderRequest) =>
    ipcRenderer.invoke('org:departmentFolder', params),
  orgPickMasterRoot: (params?: { defaultPath?: string }) => ipcRenderer.invoke('org:pickMasterRoot', params),
  orgSetMasterRoot: (params: { masterRoot: string }) => ipcRenderer.invoke('org:setMasterRoot', params),
  orgGetMasterRoot: () => ipcRenderer.invoke('org:getMasterRoot'),
  orgGrantWorkspaceFolder: (params: { folderPath: string }) => ipcRenderer.invoke('org:grantWorkspaceFolder', params),
  orgRevokeFolderGrant: (params: { folderPath: string }) => ipcRenderer.invoke('org:revokeFolderGrant', params),
  orgAssertWithinScope: (params: { targetPath: string; allowedRoot?: string }) =>
    ipcRenderer.invoke('org:assertWithinScope', params),
  orgDiscoverProjects: (params: { folderPath: string; allowedRoot?: string }) =>
    ipcRenderer.invoke('org:discoverProjects', params),
  orgSaveData: (params: { key: string; value: string }) => ipcRenderer.invoke('org:saveData', params),
  orgLoadData: (params: { key: string }) => ipcRenderer.invoke('org:loadData', params),
  orgGetFullBundle: () => ipcRenderer.invoke('org:getFullBundle'),
  orgSaveFullBundle: (bundle: unknown) => ipcRenderer.invoke('org:saveFullBundle', bundle),
  orgGetMembers: () => ipcRenderer.invoke('org:getMembers'),
  orgSaveMembers: (members: unknown[]) => ipcRenderer.invoke('org:saveMembers', members),
  orgGetProjects: (params?: { mode?: 'workplace' | 'organization' }) => ipcRenderer.invoke('org:getProjects', params),
  orgSaveProjects: (params: { projects: unknown[]; mode?: 'workplace' | 'organization'; deletedProjectId?: string }) =>
    ipcRenderer.invoke('org:saveProjects', params),
  orgScanFolder: (params: {
    targetDir: string;
    allowedWorkspace: string;
    options?: { depth?: number; maxEntries?: number };
  }) => ipcRenderer.invoke('org:scanFolder', params),
  orgAnalyzeDepartmentFolder: (params: { departmentId: string; options?: { depth?: number; maxEntries?: number } }) =>
    ipcRenderer.invoke('org:analyzeDepartmentFolder', params),
  orgReadFile: (params: {
    targetFilePath: string;
    allowedWorkspace: string;
    maxBytes?: number;
    options?: { approvalToken?: string };
  }) => ipcRenderer.invoke('org:readFile', params),
  orgWriteFile: (params: { targetFilePath: string; content: string; allowedWorkspace: string }) =>
    ipcRenderer.invoke('org:writeFile', params),
  orgListDir: (params: { targetDir: string; allowedWorkspace: string }) => ipcRenderer.invoke('org:listDir', params),
  orgRunShell: (params: {
    command: string;
    cwd: string;
    allowedWorkspace: string;
    options?: { timeoutMs?: number; requiresApproval?: boolean; approvalToken?: string };
  }) => ipcRenderer.invoke('org:runShell', params),
  orgTeamMigrationPreview: (params: { projectId: string; teamId: string }) =>
    ipcRenderer.invoke('org:teamMigration:preview', params),
  orgTeamMigrationMigrate: (params: {
    projectId: string;
    teamId: string;
    options?: {
      preserveFolder?: boolean;
      preserveChats?: boolean;
      preserveTasks?: boolean;
      preserveBackendLinks?: boolean;
      folderReview?: { useProjectFolder?: boolean; acceptExistingTeamRoot?: boolean };
    };
  }) => ipcRenderer.invoke('org:teamMigration:migrate', params),
  orgTeamMigrationVerify: (params: { migrationId: string }) => ipcRenderer.invoke('org:teamMigration:verify', params),
  orgTeamMigrationList: () => ipcRenderer.invoke('org:teamMigration:list'),
  orgApproveCommand: (params: { command: string; cwd: string }) => ipcRenderer.invoke('org:approveCommand', params),
  orgApproveFileRead: (params: { targetFilePath: string }) => ipcRenderer.invoke('org:approveFileRead', params),
  orgCheckRiskyCommand: (params: { command: string }) => ipcRenderer.invoke('org:checkRiskyCommand', params),
  orgTelegramGetConfig: () => ipcRenderer.invoke('org:telegram:getConfig'),
  orgTelegramTestToken: (params: { token: string }) => ipcRenderer.invoke('org:telegram:testToken', params),
  orgTelegramSaveConfig: (params: {
    botToken?: string;
    enabled?: boolean;
    autoRunTasks?: boolean;
    defaultTarget?: unknown;
  }) => ipcRenderer.invoke('org:telegram:saveConfig', params),
  orgTelegramApprovePairing: (params: { code: string }) => ipcRenderer.invoke('org:telegram:approvePairing', params),
  orgTelegramRejectPairing: (params: { code: string }) => ipcRenderer.invoke('org:telegram:rejectPairing', params),
  orgTelegramRevokeUser: (params: { chatId: string }) => ipcRenderer.invoke('org:telegram:revokeUser', params),
  orgTelegramSendTurnResult: (result: unknown) => {
    ipcRenderer.send('org:telegram:turnResult', result);
  },
  onOrgTelegramTurnRequest: (callback: (req: unknown) => void) => {
    const subscription = (_event: unknown, req: unknown) => callback(req);
    ipcRenderer.on('org:telegram:turnRequest', subscription);
    return () => {
      ipcRenderer.removeListener('org:telegram:turnRequest', subscription);
    };
  },
  onOrgTelegramStateChanged: (callback: (snapshot: unknown) => void) => {
    const subscription = (_event: unknown, snapshot: unknown) => callback(snapshot);
    ipcRenderer.on('org:telegram:stateChanged', subscription);
    return () => {
      ipcRenderer.removeListener('org:telegram:stateChanged', subscription);
    };
  },
  orgRemoteListGrants: () => ipcRenderer.invoke('org:remote:listGrants'),
  orgRemoteCreateGrant: (params: {
    name: string;
    role: 'viewer' | 'contributor' | 'lead' | 'owner';
    allowedDepartmentIds?: string[];
    allowedProjectIds?: string[];
    dailyTokenLimit?: number | null;
  }) => ipcRenderer.invoke('org:remote:createGrant', params),
  orgRemoteUpdateGrant: (params: { grantId: string; patch: Record<string, unknown> }) =>
    ipcRenderer.invoke('org:remote:updateGrant', params),
  orgRemoteRevokeGrant: (params: { grantId: string }) => ipcRenderer.invoke('org:remote:revokeGrant', params),
  orgRemoteCreatePairingCode: (params: { grantId: string }) =>
    ipcRenderer.invoke('org:remote:createPairingCode', params),
  orgRemoteListDailyUsage: () => ipcRenderer.invoke('org:remote:listDailyUsage'),
  orgGetSessionMcpServer: (params?: {
    role?: 'ceo' | 'department_head' | 'team_lead' | 'project_head';
    deptId?: string;
    teamId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
    approvalPolicy?: string;
  }) => ipcRenderer.invoke('org:getSessionMcpServer', params),
  orgExecuteTool: (params: {
    tool: string;
    args: Record<string, unknown>;
    role?: string;
    deptId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
  }) => ipcRenderer.invoke('org:executeTool', params),
  orgSendToolResponse: (payload: { callId: string; success: boolean; result?: unknown; error?: string }) => {
    ipcRenderer.send('org:execute-tool-response', payload);
  },
  onOrgExecuteToolCall: (
    callback: (payload: { callId: string; tool: string; args: Record<string, unknown>; meta: unknown }) => void
  ) => {
    const subscription = (_event: unknown, payload: unknown) =>
      callback(payload as { callId: string; tool: string; args: Record<string, unknown>; meta: unknown });
    ipcRenderer.on('org:execute-tool-call', subscription);
    return () => {
      ipcRenderer.removeListener('org:execute-tool-call', subscription);
    };
  },
  onOrgLiveStep: (callback: (payload: { step: string; tool?: string; args?: unknown }) => void) => {
    const subscription = (_event: unknown, payload: unknown) =>
      callback(payload as { step: string; tool?: string; args?: unknown });
    ipcRenderer.on('org:live-step', subscription);
    return () => {
      ipcRenderer.removeListener('org:live-step', subscription);
    };
  },
  onOrgApprovalRequest: (
    callback: (payload: {
      requestId: string;
      expiresAt?: number;
      kind: 'shell' | 'file_write' | 'file_read';
      projectId: string;
      reason: string;
      command?: string;
      cwd?: string;
      filePath?: string;
    }) => void
  ) => {
    const subscription = (_event: unknown, payload: unknown) =>
      callback(
        payload as {
          requestId: string;
          expiresAt?: number;
          kind: 'shell' | 'file_write' | 'file_read';
          projectId: string;
          reason: string;
          command?: string;
          cwd?: string;
          filePath?: string;
        }
      );
    ipcRenderer.on('org:approval-request', subscription);
    return () => {
      ipcRenderer.removeListener('org:approval-request', subscription);
    };
  },
  orgApprovalDecision: (params: { requestId: string; decision: 'allow' | 'allow_always' | 'deny' }) =>
    ipcRenderer.send('org:approval-decision', params),
  onOrgEvent: (callback: (payload: { type: string; payload?: unknown }) => void) => {
    orgEventSubscribers.add(callback);
    if (!orgEventAttached) {
      orgEventAttached = true;
      ipcRenderer.on('org:event', dispatchPreloadOrgEvent);
    }
    return () => {
      orgEventSubscribers.delete(callback);
      if (orgEventSubscribers.size === 0 && orgEventAttached) {
        orgEventAttached = false;
        ipcRenderer.removeListener('org:event', dispatchPreloadOrgEvent);
      }
    };
  },
  orgReadTurn: (runId: string) => ipcRenderer.invoke('org:readTurn', runId),
  orgRunDirective: (params: {
    directive: string;
    fromNodeId: string;
    toNodeId: string;
    projectId?: string;
    departmentId?: string;
    teamId?: string;
    targetType?: 'ceo' | 'department_head' | 'project_head' | 'team_lead' | 'member';
    targetId?: string;
    backendConversationId?: string;
    assistantId?: string;
    assistantModel?: { modelId: string; providerId?: string };
    assistantThoughtLevel?: string;
    files?: ChatFileRef[];
    systemPrompt?: string;
    sessionContext?: string;
    historyFallback?: string;
    idempotencyKey?: string;
    depth?: number;
  }) => ipcRenderer.invoke('org:runDirective', params),
  orgExecuteStateTool: (params: {
    tool: string;
    args: Record<string, unknown>;
    agentId?: string;
    deptId?: string;
    projectId?: string;
  }) => ipcRenderer.invoke('org:executeStateTool', params),
  orgDecideDirectivePermission: (params: {
    requestId: string;
    allowed: boolean;
    optionId?: string;
    channel?: string;
  }) => ipcRenderer.invoke('org:decideDirectivePermission', params),
  orgTriggerReadyDependentTasks: (params: { completedTaskId: string }) =>
    ipcRenderer.invoke('org:triggerReadyDependentTasks', params),
  orgApprove: (params: { requestId: string; decision: 'allow' | 'allow_always' | 'deny'; alwaysAllow?: boolean }) =>
    ipcRenderer.invoke('org:approve', params),
  orgCancel: (params: { runId: string }) => ipcRenderer.invoke('org:cancel', params),
  orgResumeRun: (params: { runId: string }) => ipcRenderer.invoke('org:resumeRun', params),
  orgResume: async (params: { runId: string }): Promise<void> => {
    const result: { ok: boolean; error?: string } = await ipcRenderer.invoke('org:resumeRun', params);
    if (!result.ok) throw new Error(result.error);
  },
  orgOnRunProgress: (
    callback: (event: {
      type: 'progress' | 'completed' | 'failed' | 'cancelled';
      runId: string;
      progress?: number;
      message?: string;
      error?: string;
    }) => void
  ) => {
    const subscription = (_event: unknown, payload: unknown) =>
      callback(
        payload as {
          type: 'progress' | 'completed' | 'failed' | 'cancelled';
          runId: string;
          progress?: number;
          message?: string;
          error?: string;
        }
      );
    ipcRenderer.on('org:run-progress', subscription);
    return () => {
      ipcRenderer.removeListener('org:run-progress', subscription);
    };
  },
  orgOnApprovalRequested: (
    callback: (event: {
      requestId: string;
      runId: string;
      tool: string;
      params: Record<string, unknown>;
      message: string;
    }) => void
  ) => {
    const subscription = (_event: unknown, payload: unknown) =>
      callback(
        payload as {
          requestId: string;
          runId: string;
          tool: string;
          params: Record<string, unknown>;
          message: string;
        }
      );
    ipcRenderer.on('org:approval-requested', subscription);
    return () => {
      ipcRenderer.removeListener('org:approval-requested', subscription);
    };
  },
  orgCreateCheckpoint: (params: { projectId: string; projectFolder: string }) =>
    ipcRenderer.invoke('org:createCheckpoint', params),
  orgUndoCheckpoint: (params: { projectId: string; projectFolder: string }) =>
    ipcRenderer.invoke('org:undoCheckpoint', params),
  orgListCheckpoints: (params: { projectId: string; projectFolder: string }) =>
    ipcRenderer.invoke('org:listCheckpoints', params),
  orgClearCheckpoints: (params: { projectId: string; projectFolder: string }) =>
    ipcRenderer.invoke('org:clearCheckpoints', params),
  orgKillCommand: (params: { commandId: string }) => ipcRenderer.invoke('org:killCommand', params),
  orgListRunningCommands: (params?: { projectId?: string }) => ipcRenderer.invoke('org:listRunningCommands', params),
  orgGetRunningCommand: (params: { commandId: string }) => ipcRenderer.invoke('org:getRunningCommand', params),
  orgMapAutoApprove: (params: { level: 'none' | 'read_only' | 'auto_edit' | 'full_auto' }) =>
    ipcRenderer.invoke('org:mapAutoApprove', params),
  orgGetDirectoryPath: () => ipcRenderer.invoke('org:getDirectoryPath'),
  orgReadDirectory: () => ipcRenderer.invoke('org:readDirectory'),
  orgWriteDirectory: (params: { content: string }) => ipcRenderer.invoke('org:writeDirectory', params),
  orgGenerateFinalReport: (params: {
    memberId: string;
    memberName: string;
    role: string;
    projectId: string;
    projectName: string;
    projectFolder: string;
    taskDescription: string;
    startedAt: number;
    toolExecutions: Array<{
      tool: string;
      args: Record<string, unknown>;
      success: boolean;
      error?: string;
      durationMs?: number;
      timestamp: number;
    }>;
  }) => ipcRenderer.invoke('org:generateFinalReport', params),
  // Organization Command Center Tasks & Goals APIs
  orgTasksList: (filter?: unknown) => ipcRenderer.invoke('orgTasks:list', filter),
  orgTasksGet: (id: string) => ipcRenderer.invoke('orgTasks:get', id),
  orgTasksGetEvents: (taskId: string) => ipcRenderer.invoke('orgTasks:getEvents', taskId),
  orgTasksCreate: (input: unknown) => ipcRenderer.invoke('orgTasks:create', input),
  orgTasksUpdate: (input: unknown) => ipcRenderer.invoke('orgTasks:update', input),
  orgTasksDelete: (id: string) => ipcRenderer.invoke('orgTasks:delete', id),
  orgTasksSyncBackend: (input: unknown) => ipcRenderer.invoke('orgTasks:syncBackend', input),
  orgTasksValidateDeliverables: (params: unknown) => ipcRenderer.invoke('orgTasks:validateDeliverables', params),
  orgTasksGetReport: (params: unknown) => ipcRenderer.invoke('orgTasks:getReport', params),
  // Task Execution APIs (Phase 3)
  orgTasksExecutePrepare: (params: {
    taskId: string;
    teamId: string;
    folderPath?: string;
    routingContract?: unknown;
    actorId?: string;
  }) => ipcRenderer.invoke('orgTasks:execute:prepare', params),
  orgTasksExecuteComplete: (params: { taskId: string; teamId: string; actorId?: string }) =>
    ipcRenderer.invoke('orgTasks:execute:complete', params),
  orgTasksExecuteFail: (params: { taskId: string; teamId: string; error: string; actorId?: string }) =>
    ipcRenderer.invoke('orgTasks:execute:fail', params),
  orgTasksExecuteCancel: (params: { taskId: string; teamId: string; reason: string; actorId?: string }) =>
    ipcRenderer.invoke('orgTasks:execute:cancel', params),
  orgTasksExecuteBlock: (params: { taskId: string; teamId: string; reason: string; actorId?: string }) =>
    ipcRenderer.invoke('orgTasks:execute:block', params),
  orgTasksExecuteUnblock: (params: { taskId: string; teamId: string; actorId?: string }) =>
    ipcRenderer.invoke('orgTasks:execute:unblock', params),
  orgTasksExecuteStatus: (taskId: string) => ipcRenderer.invoke('orgTasks:execute:status', taskId),
  orgTasksExecuteBoundaryStatus: (params: { teamId: string; backendId: string }) =>
    ipcRenderer.invoke('orgTasks:execute:boundaryStatus', params),
  orgTasksExecuteSetBoundary: (params: { teamId: string; path: string; allowed: boolean }) =>
    ipcRenderer.invoke('orgTasks:execute:setBoundary', params),
  orgTasksExecuteSetConcurrency: (params: { teamId: string; maxConcurrency: number }) =>
    ipcRenderer.invoke('orgTasks:execute:setConcurrency', params),
  orgTasksExecuteConcurrencyStatus: (teamId: string) =>
    ipcRenderer.invoke('orgTasks:execute:concurrencyStatus', teamId),
  orgTasksExecuteCancellationHistory: (taskId: string) =>
    ipcRenderer.invoke('orgTasks:execute:cancellationHistory', taskId),
  orgGoalsList: () => ipcRenderer.invoke('orgGoals:list'),
  orgGoalsCreate: (input: unknown) => ipcRenderer.invoke('orgGoals:create', input),
  orgGoalsUpdate: (input: unknown) => ipcRenderer.invoke('orgGoals:update', input),
  orgGoalsDelete: (id: string) => ipcRenderer.invoke('orgGoals:delete', id),
  orgMilestonesCreate: (input: unknown) => ipcRenderer.invoke('orgMilestones:create', input),
  orgMilestonesUpdate: (input: unknown) => ipcRenderer.invoke('orgMilestones:update', input),
  orgMilestonesDelete: (id: string) => ipcRenderer.invoke('orgMilestones:delete', id),
  // Pipeline & Resumable Publishing APIs
  pipelineGetRun: (runId: string) => ipcRenderer.invoke('pipeline:getRun', runId),
  pipelineListRuns: (projectId?: string) => ipcRenderer.invoke('pipeline:listRuns', projectId),
  pipelineResume: (runId: string, baseDir?: string) => ipcRenderer.invoke('pipeline:resume', { runId, baseDir }),
  pipelineRerun: (runId: string, stepIndex: number) => ipcRenderer.invoke('pipeline:rerun', { runId, stepIndex }),
  publishApprove: (idempotencyKey: string, previewPayload?: unknown) =>
    ipcRenderer.invoke('publish:approve', { idempotencyKey, previewPayload }),
  publishReject: (idempotencyKey: string, reason?: string) =>
    ipcRenderer.invoke('publish:reject', { idempotencyKey, reason }),
  publishListRecords: (projectId?: string) => ipcRenderer.invoke('publish:listRecords', projectId),
  publishGetRecord: (idempotencyKey: string) => ipcRenderer.invoke('publish:getRecord', idempotencyKey),
  // OS-level Desktop Control APIs
  desktopControlGetStatus: () => ipcRenderer.invoke('desktopControl:getStatus'),
  desktopControlUpdateConfig: (patch: unknown) => ipcRenderer.invoke('desktopControl:updateConfig', patch),
  desktopControlEmergencyStop: () => ipcRenderer.invoke('desktopControl:emergencyStop'),
  desktopControlResume: () => ipcRenderer.invoke('desktopControl:resume'),
  desktopControlGetAuditLogs: (limit?: number) => ipcRenderer.invoke('desktopControl:getAuditLogs', limit),
  desktopControlClearAuditLogs: () => ipcRenderer.invoke('desktopControl:clearAuditLogs'),
  desktopControlCapturePreview: (displayIndex?: number) =>
    ipcRenderer.invoke('desktopControl:capturePreview', displayIndex),
  desktopControlRespondApproval: (payload: { id: string; approved: boolean; alwaysAllow?: boolean }) =>
    ipcRenderer.invoke('desktopControl:respondApproval', payload),
  onDesktopControlStatusChanged: (callback: (status: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('desktopControl:statusChanged', handler);
    return () => {
      ipcRenderer.off('desktopControl:statusChanged', handler);
    };
  },
  onDesktopControlEmergencyStopped: (callback: (event: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('desktopControl:emergencyStopped', handler);
    return () => {
      ipcRenderer.off('desktopControl:emergencyStopped', handler);
    };
  },
  onDesktopControlApprovalRequested: (callback: (request: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('desktopControl:approvalRequested', handler);
    return () => {
      ipcRenderer.off('desktopControl:approvalRequested', handler);
    };
  },
  onDesktopControlApprovalResolved: (callback: (payload: { id: string }) => void) => {
    const handler = (_event: unknown, data: { id: string }) => callback(data);
    ipcRenderer.on('desktopControl:approvalResolved', handler);
    return () => {
      ipcRenderer.off('desktopControl:approvalResolved', handler);
    };
  },
  // Sky Dive Voice-Driven Computer-Control APIs
  skyDiveStart: (request: unknown) => ipcRenderer.invoke('skyDive:start', request),
  skyDiveStop: (request?: unknown) => ipcRenderer.invoke('skyDive:stop', request),
  skyDivePause: (request?: unknown) => ipcRenderer.invoke('skyDive:pause', request),
  skyDiveResume: (request?: unknown) => ipcRenderer.invoke('skyDive:resume', request),
  skyDiveRespondApproval: (decision: unknown) => ipcRenderer.invoke('skyDive:respondApproval', decision),
  skyDiveGetSession: () => ipcRenderer.invoke('skyDive:getSession'),
  skyDiveGetCapabilities: () => ipcRenderer.invoke('skyDive:getCapabilities'),
  skyDiveGetSettings: () => ipcRenderer.invoke('skyDive:getSettings'),
  skyDiveUpdateSettings: (patch: unknown) => ipcRenderer.invoke('skyDive:updateSettings', patch),
  skyDiveListVisionModels: () => ipcRenderer.invoke('skyDive:listVisionModels'),
  onSkyDiveEvent: (callback: (event: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('skyDive:event', handler);
    return () => {
      ipcRenderer.off('skyDive:event', handler);
    };
  },
  onSkyDiveHotkeyTriggered: (callback: (event: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('skyDive:hotkeyTriggered', handler);
    return () => {
      ipcRenderer.off('skyDive:hotkeyTriggered', handler);
    };
  },
  // Live Interactive Excel Workspace APIs
  excelWorkspaceLoad: (payload: { filePath: string; workspace?: string }) =>
    ipcRenderer.invoke('excelWorkspace:load', payload),
  excelWorkspaceSave: (payload: { workbook: unknown }) => ipcRenderer.invoke('excelWorkspace:save', payload),
  excelWorkspaceSendCommandResult: (result: unknown) => ipcRenderer.invoke('excelWorkspace:commandResult', result),
  onExcelWorkspaceCommand: (callback: (cmd: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('excelWorkspace:command', handler);
    return () => {
      ipcRenderer.off('excelWorkspace:command', handler);
    };
  },
  onExcelWorkspaceOpenFile: (callback: (evt: unknown) => void) => {
    const handler = (_event: unknown, data: unknown) => callback(data);
    ipcRenderer.on('excelWorkspace:openFile', handler);
    return () => {
      ipcRenderer.off('excelWorkspace:openFile', handler);
    };
  },
  workProject: {
    list: () => ipcRenderer.invoke('work-project:list'),
    get: (id: string) => ipcRenderer.invoke('work-project:get', id),
    create: (input: import('@/common/types/workProject/workProject').WorkProjectInput) =>
      ipcRenderer.invoke('work-project:create', input),
    update: (id: string, input: Partial<import('@/common/types/workProject/workProject').WorkProjectInput>) =>
      ipcRenderer.invoke('work-project:update', id, input),
    delete: (id: string) => ipcRenderer.invoke('work-project:delete', id),
    composeInstructions: (
      id: string,
      layers?: import('@/common/types/workProject/workProject').WorkProjectInstructionLayers
    ) => ipcRenderer.invoke('work-project:compose', id, layers),
  },
  orgRecovery: {
    list: (input: import('@/common/types/run/recovery').OrgRecoveryScope) =>
      ipcRenderer.invoke('org:listRecovery', input),
    create: (input: import('@/common/types/run/recovery').OrgRecoveryCreate) =>
      ipcRenderer.invoke('org:createRecovery', input),
    restore: (input: import('@/common/types/run/recovery').OrgRecoveryRestore) =>
      ipcRenderer.invoke('org:restoreRecovery', input),
    planRestore: (input: import('@/common/types/run/recovery').OrgRecoveryRestore) =>
      ipcRenderer.invoke('org:planRecoveryRestore', input),
    createWorktree: (input: import('@/common/types/run/recovery').OrgWorktreeCreate) =>
      ipcRenderer.invoke('org:createWorktree', input),
    removeWorktree: (input: import('@/common/types/run/recovery').OrgWorktreeRemove) =>
      ipcRenderer.invoke('org:removeWorktree', input),
  },
  orgArtifacts: {
    listArtifacts: (scope: { projectId: string; runId: string }) => ipcRenderer.invoke('org:listArtifacts', scope),
    registerArtifact: (input: { projectId: string; runId: string; kind: 'file'; path: string }) =>
      ipcRenderer.invoke('org:registerArtifact', input),
    readArtifactPreview: (input: { projectId: string; runId: string; artifactId: string }) =>
      ipcRenderer.invoke('org:readArtifactPreview', input),
  },
  orgListRuns: () => ipcRenderer.invoke('org:listRuns'),
  orgFolderGrants: {
    list: (projectId: string) => ipcRenderer.invoke('org:listFolderGrants', projectId),
    create: (input: import('@/common/types/run/folderGrant').FolderGrantInput) =>
      ipcRenderer.invoke('org:createFolderGrant', input),
    revoke: (id: string) => ipcRenderer.invoke('org:revokeFolderGrant', id),
  },
  orgExportLocalStorage: (params: { bundle: unknown }) => ipcRenderer.invoke('org:exportLocalStorage', params),
  // Local Jarvis Voice & Adaptive Memory APIs
  voiceGetStatus: () => ipcRenderer.invoke('voice:getStatus'),
  voiceGetSettings: () => ipcRenderer.invoke('voice:getSettings'),
  voiceUpdateSettings: (patch: unknown) => ipcRenderer.invoke('voice:updateSettings', patch),
  voiceWarmup: (model?: string) => ipcRenderer.invoke('voice:warmup', model),
  voiceTranscribe: (request: unknown) => ipcRenderer.invoke('voice:transcribe', request),
  voiceStreamStart: (request?: unknown) => ipcRenderer.invoke('voice:streamStart', request),
  voiceStreamChunk: (request: unknown) => ipcRenderer.invoke('voice:streamChunk', request),
  voiceStreamStop: (request: unknown) => ipcRenderer.invoke('voice:streamStop', request),
  voiceStreamAbort: (request: unknown) => ipcRenderer.invoke('voice:streamAbort', request),
  voiceSynthesizeEdge: (request: unknown) => ipcRenderer.invoke('voice:synthesizeEdge', request),
  voiceListMemories: (limit?: number) => ipcRenderer.invoke('voice:listMemories', limit),
  voiceAddMemory: (input: unknown) => ipcRenderer.invoke('voice:addMemory', input),
  voiceDeleteMemory: (id: string) => ipcRenderer.invoke('voice:deleteMemory', id),
  voiceClearMemories: () => ipcRenderer.invoke('voice:clearMemories'),
  voiceLearnFromTurn: (request: unknown) => ipcRenderer.invoke('voice:learnFromTurn', request),
  voiceBuildPromptContext: (query: string) => ipcRenderer.invoke('voice:buildPromptContext', query),
  voiceGetHandyStatus: () => ipcRenderer.invoke('voice:getHandyStatus'),
  voiceGetSuggestedModels: () => ipcRenderer.invoke('voice:getSuggestedModels'),
  voiceDownloadModel: (modelId: string) => ipcRenderer.invoke('voice:downloadModel', modelId),
  voiceCancelModelDownload: (modelId: string) => ipcRenderer.invoke('voice:cancelModelDownload', modelId),
  onVoiceModelDownloadProgress: (callback: (progress: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: unknown) => callback(progress);
    ipcRenderer.on('voice:modelDownloadProgress', handler);
    return () => {
      ipcRenderer.removeListener('voice:modelDownloadProgress', handler);
    };
  },
  voiceHandyToggleTranscription: () => ipcRenderer.invoke('voice:handyToggleTranscription'),
  voiceHandyCancelTranscription: () => ipcRenderer.invoke('voice:handyCancelTranscription'),
  voiceHandyReadTranscripts: (sinceId?: number) => ipcRenderer.invoke('voice:handyReadTranscripts', sinceId),
  // 2027 LifeOS Sync, Routines, App Registry & Mentor APIs
  lifeOsGetState: () => ipcRenderer.invoke('lifeos:getState'),
  lifeOsGetSyncState: () => ipcRenderer.invoke('lifeos:getSyncState'),
  lifeOsSetDriveConfig: (params: { folderId?: string; accessToken?: string }) =>
    ipcRenderer.invoke('lifeos:setDriveConfig', params),
  lifeOsSyncNow: () => ipcRenderer.invoke('lifeos:syncNow'),
  lifeOsResolveConflict: (params: { syncId: string; resolution: 'keep_local' | 'keep_remote' }) =>
    ipcRenderer.invoke('lifeos:resolveConflict', params),
  lifeOsListApps: () => ipcRenderer.invoke('lifeos:listApps'),
  lifeOsRegisterApp: (entry: unknown) => ipcRenderer.invoke('lifeos:registerApp', entry),
  lifeOsLaunchApp: (request: unknown) => ipcRenderer.invoke('lifeos:launchApp', request),
  lifeOsUpsertHabit: (habit: unknown) => ipcRenderer.invoke('lifeos:upsertHabit', habit),
  lifeOsLogHabit: (input: unknown) => ipcRenderer.invoke('lifeos:logHabit', input),
  lifeOsRecordMetric: (snapshot: unknown) => ipcRenderer.invoke('lifeos:recordMetric', snapshot),
  lifeOsGetMorningBriefing: (date?: string) => ipcRenderer.invoke('lifeos:getMorningBriefing', date),
  lifeOsGetGoodNightRoutine: (date?: string) => ipcRenderer.invoke('lifeos:getGoodNightRoutine', date),
  lifeOsSetDepartments: (departments: unknown) => ipcRenderer.invoke('lifeos:setDepartments', departments),
  lifeOsGetMentorSnapshot: (date?: string) => ipcRenderer.invoke('lifeos:getMentorSnapshot', date),
  lifeOsUpsertOkr: (okr: unknown) => ipcRenderer.invoke('lifeos:upsertOkr', okr),
  lifeOsUpsertContentItem: (item: unknown) => ipcRenderer.invoke('lifeos:upsertContentItem', item),
  lifeOsAddRoiEntry: (entry: unknown) => ipcRenderer.invoke('lifeos:addRoiEntry', entry),
  lifeOsGetRoiSummary: () => ipcRenderer.invoke('lifeos:getRoiSummary'),
  // 2027 Ecosystem SQLite Unified APIs
  ecosystemGetOverview: (dateKey?: string) => ipcRenderer.invoke('ecosystem:getOverview', dateKey),
  ecosystemListHabits: (includeInactive?: boolean) => ipcRenderer.invoke('ecosystem:listHabits', includeInactive),
  ecosystemUpsertHabit: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertHabit', input),
  ecosystemDeleteHabit: (id: string) => ipcRenderer.invoke('ecosystem:deleteHabit', id),
  ecosystemListHabitLogs: (filter?: unknown) => ipcRenderer.invoke('ecosystem:listHabitLogs', filter),
  ecosystemUpsertHabitLog: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertHabitLog', input),
  ecosystemGetHealthDailyLog: (dateKey: string) => ipcRenderer.invoke('ecosystem:getHealthDailyLog', dateKey),
  ecosystemListHealthDailyLogs: (params?: unknown) => ipcRenderer.invoke('ecosystem:listHealthDailyLogs', params),
  ecosystemUpsertHealthDailyLog: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertHealthDailyLog', input),
  ecosystemListWorkouts: (params?: unknown) => ipcRenderer.invoke('ecosystem:listWorkouts', params),
  ecosystemUpsertWorkout: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertWorkout', input),
  ecosystemGetStepsDaily: (dateKey: string) => ipcRenderer.invoke('ecosystem:getStepsDaily', dateKey),
  ecosystemListStepsDaily: (params?: unknown) => ipcRenderer.invoke('ecosystem:listStepsDaily', params),
  ecosystemUpsertStepsDaily: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertStepsDaily', input),
  ecosystemListSocialChannels: () => ipcRenderer.invoke('ecosystem:listSocialChannels'),
  ecosystemUpsertSocialChannel: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertSocialChannel', input),
  ecosystemListSocialMetrics: (params?: unknown) => ipcRenderer.invoke('ecosystem:listSocialMetrics', params),
  ecosystemUpsertSocialMetric: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertSocialMetric', input),
  ecosystemListContentItems: (stage?: string) => ipcRenderer.invoke('ecosystem:listContentItems', stage),
  ecosystemUpsertContentItem: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertContentItem', input),
  ecosystemListAppProducts: () => ipcRenderer.invoke('ecosystem:listAppProducts'),
  ecosystemUpsertAppProduct: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertAppProduct', input),
  ecosystemDeleteAppProduct: (appIdOrId: string) => ipcRenderer.invoke('ecosystem:deleteAppProduct', appIdOrId),
  ecosystemListAppMetrics: (productId: string) => ipcRenderer.invoke('ecosystem:listAppMetrics', productId),
  ecosystemUpsertAppMetric: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertAppMetric', input),
  ecosystemListAppLaunchChecks: (productId: string) => ipcRenderer.invoke('ecosystem:listAppLaunchChecks', productId),
  ecosystemUpsertAppLaunchCheck: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertAppLaunchCheck', input),
  ecosystemListFreelanceContacts: () => ipcRenderer.invoke('ecosystem:listFreelanceContacts'),
  ecosystemUpsertFreelanceContact: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertFreelanceContact', input),
  ecosystemListFreelanceLeads: (stage?: string) => ipcRenderer.invoke('ecosystem:listFreelanceLeads', stage),
  ecosystemUpsertFreelanceLead: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertFreelanceLead', input),
  ecosystemListFreelanceProposals: (leadId?: string) => ipcRenderer.invoke('ecosystem:listFreelanceProposals', leadId),
  ecosystemUpsertFreelanceProposal: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertFreelanceProposal', input),
  ecosystemListRoiEntries: () => ipcRenderer.invoke('ecosystem:listRoiEntries'),
  ecosystemAddRoiEntry: (input: unknown) => ipcRenderer.invoke('ecosystem:addRoiEntry', input),
  ecosystemGetBudgets: () => ipcRenderer.invoke('ecosystem:getBudgets'),
  ecosystemUpsertBudget: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertBudget', input),
  ecosystemGetDailySpendUsd: () => ipcRenderer.invoke('ecosystem:getDailySpendUsd'),
  ecosystemListSheetBindings: () => ipcRenderer.invoke('ecosystem:listSheetBindings'),
  ecosystemUpsertSheetBinding: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertSheetBinding', input),
  ecosystemDeleteSheetBinding: (id: string) => ipcRenderer.invoke('ecosystem:deleteSheetBinding', id),
  ecosystemListCompanionDevices: (includeRevoked?: boolean) =>
    ipcRenderer.invoke('ecosystem:listCompanionDevices', includeRevoked),
  ecosystemUpsertCompanionDevice: (input: unknown) => ipcRenderer.invoke('ecosystem:upsertCompanionDevice', input),
  ecosystemRevokeCompanionDevice: (deviceId: string) => ipcRenderer.invoke('ecosystem:revokeCompanionDevice', deviceId),
  ecosystemListCompanionEvents: (limit?: number) => ipcRenderer.invoke('ecosystem:listCompanionEvents', limit),
  ecosystemListConnectorStates: () => ipcRenderer.invoke('ecosystem:listConnectorStates'),
  ecosystemListJobQueue: (params?: unknown) => ipcRenderer.invoke('ecosystem:listJobQueue', params),
  ecosystemRunJobNow: (params: unknown) => ipcRenderer.invoke('ecosystem:runJobNow', params),
  ecosystemGetPauseAll: () => ipcRenderer.invoke('ecosystem:getPauseAll'),
  ecosystemSetPauseAll: (paused: boolean) => ipcRenderer.invoke('ecosystem:setPauseAll', paused),
  ecosystemGetMorningBriefing: (params?: unknown) => ipcRenderer.invoke('ecosystem:getMorningBriefing', params),
  ecosystemRefreshMorningBriefing: (params?: unknown) => ipcRenderer.invoke('ecosystem:refreshMorningBriefing', params),
  ecosystemBuildMorningBriefing: (params?: unknown) => ipcRenderer.invoke('ecosystem:buildMorningBriefing', params),
  ecosystemSetMorningEnergy: (params: unknown) => ipcRenderer.invoke('ecosystem:setMorningEnergy', params),
  ecosystemCloseTheDay: (input?: unknown) => ipcRenderer.invoke('ecosystem:closeTheDay', input),
  ecosystemListMountainHabits: (referenceDateKey?: string) =>
    ipcRenderer.invoke('ecosystem:listMountainHabits', referenceDateKey),
  ecosystemLogHabitCompletion: (input: unknown) => ipcRenderer.invoke('ecosystem:logHabitCompletion', input),
  ecosystemRecordDailyCheckin: (input: unknown) => ipcRenderer.invoke('ecosystem:recordDailyCheckin', input),
  ecosystemGetLifeHealthDashboard: (referenceDateKey?: string) =>
    ipcRenderer.invoke('ecosystem:getLifeHealthDashboard', referenceDateKey),
  ecosystemGetWeeklyMentorLetter: (referenceDateKey?: string) =>
    ipcRenderer.invoke('ecosystem:getWeeklyMentorLetter', referenceDateKey),
  ecosystemGetSocialGrowthSummary: (params?: unknown) => ipcRenderer.invoke('ecosystem:getSocialGrowthSummary', params),
  ecosystemSetChannelAutonomyPolicy: (params: unknown) =>
    ipcRenderer.invoke('ecosystem:setChannelAutonomyPolicy', params),
  ecosystemSyncLifeMetricsFiles: () => ipcRenderer.invoke('ecosystem:syncLifeMetricsFiles'),
  ecosystemGetAppDevSummaries: (productId?: string) => ipcRenderer.invoke('ecosystem:getAppDevSummaries', productId),
  ecosystemRecordLaunchCheck: (input: unknown) => ipcRenderer.invoke('ecosystem:recordLaunchCheck', input),
  ecosystemReadLocalGitRepoSummary: (params: unknown) =>
    ipcRenderer.invoke('ecosystem:readLocalGitRepoSummary', params),
  ecosystemGetRoiAnalytics: (params?: unknown) => ipcRenderer.invoke('ecosystem:getRoiAnalytics', params),
  ecosystemGetFreelancePipelineSummary: () => ipcRenderer.invoke('ecosystem:getFreelancePipelineSummary'),
  ecosystemDraftFreelanceProposal: (input: unknown) => ipcRenderer.invoke('ecosystem:draftFreelanceProposal', input),
  ecosystemMarkProposalCopied: (proposalId: string) => ipcRenderer.invoke('ecosystem:markProposalCopied', proposalId),
  ecosystemMarkProposalSubmittedByHuman: (params: unknown) =>
    ipcRenderer.invoke('ecosystem:markProposalSubmittedByHuman', params),
  ecosystemListConnectorStatuses: () => ipcRenderer.invoke('ecosystem:listConnectorStatuses'),
  ecosystemSyncGoogleSheetBinding: (bindingId: string) =>
    ipcRenderer.invoke('ecosystem:syncGoogleSheetBinding', bindingId),
  ecosystemPreviewSheetRows: (params: unknown) => ipcRenderer.invoke('ecosystem:previewSheetRows', params),
  ecosystemCreateSheetTemplate: (params: unknown) => ipcRenderer.invoke('ecosystem:createSheetTemplate', params),
  ecosystemGetTailscaleHttpsStatus: () => ipcRenderer.invoke('ecosystem:getTailscaleHttpsStatus'),
  ecosystemEnableTailscaleHttps: (localPort?: number) =>
    ipcRenderer.invoke('ecosystem:enableTailscaleHttps', localPort),
  ecosystemDisableTailscaleHttps: () => ipcRenderer.invoke('ecosystem:disableTailscaleHttps'),
  ecosystemCreateQrPairingCode: (params?: unknown) => ipcRenderer.invoke('ecosystem:createQrPairingCode', params),
  ecosystemGetLiveSubsystemHealth: () => ipcRenderer.invoke('ecosystem:getLiveSubsystemHealth'),
  ecosystemListCostLedgerEntries: (limit?: number) => ipcRenderer.invoke('ecosystem:listCostLedgerEntries', limit),
  ecosystemListCostRuns: (limit?: number) => ipcRenderer.invoke('ecosystem:listCostRuns', limit),
  costQuerySummary: (query?: unknown) => ipcRenderer.invoke('costs:querySummary', query),
  costRecordUsage: (payload: unknown) => ipcRenderer.invoke('costs:recordUsage', payload),
  ecosystemListOrgTasks: (params?: unknown) => ipcRenderer.invoke('ecosystem:listOrgTasks', params),
  ecosystemGetEntityNameMaps: () => ipcRenderer.invoke('ecosystem:getEntityNameMaps'),
  // First-Launch Onboarding v2 & Write-Only Connector Credentials
  ecosystemGetOnboardingState: (legacyHint?: unknown) => ipcRenderer.invoke('ecosystem:getOnboardingState', legacyHint),
  ecosystemSaveOnboardingState: (patch: unknown) => ipcRenderer.invoke('ecosystem:saveOnboardingState', patch),
  ecosystemResetOnboardingState: (options?: unknown) => ipcRenderer.invoke('ecosystem:resetOnboardingState', options),
  ecosystemSaveConnectorCredential: (input: unknown) => ipcRenderer.invoke('ecosystem:saveConnectorCredential', input),
  ecosystemDeleteConnectorCredential: (id: string) => ipcRenderer.invoke('ecosystem:deleteConnectorCredential', id),
  ecosystemConnectGoogleWorkspace: (input: unknown) => ipcRenderer.invoke('ecosystem:connectGoogleWorkspace', input),
  ecosystemGetDailyPersonalDigest: (dateKey?: string) =>
    ipcRenderer.invoke('ecosystem:getDailyPersonalDigest', dateKey),
  ecosystemRefreshDailyPersonalDigest: (dateKey?: string) =>
    ipcRenderer.invoke('ecosystem:refreshDailyPersonalDigest', dateKey),
  ecosystemListConnectedAccounts: (filter?: unknown) => ipcRenderer.invoke('ecosystem:listConnectedAccounts', filter),
  ecosystemListInboxEvents: (filter?: unknown) => ipcRenderer.invoke('ecosystem:listInboxEvents', filter),
  ecosystemRecordInboxFeedback: (params: unknown) => ipcRenderer.invoke('ecosystem:recordInboxFeedback', params),
  ecosystemSyncConnectedAccount: (accountId: string) => ipcRenderer.invoke('ecosystem:syncConnectedAccount', accountId),
  ecosystemSetConnectedAccountEnabled: (params: { accountId: string; enabled: boolean }) =>
    ipcRenderer.invoke('ecosystem:setConnectedAccountEnabled', params),
  ecosystemRemoveConnectedAccount: (accountId: string) =>
    ipcRenderer.invoke('ecosystem:removeConnectedAccount', accountId),
  ecosystemConnectImapAccount: (input: unknown) => ipcRenderer.invoke('ecosystem:connectImapAccount', input),
  ecosystemConnectOutlookAccount: (input?: unknown) => ipcRenderer.invoke('ecosystem:connectOutlookAccount', input),
  ecosystemConnectFacebookPageAccount: (input: unknown) =>
    ipcRenderer.invoke('ecosystem:connectFacebookPageAccount', input),
  ecosystemConnectInstagramAccount: (input: unknown) => ipcRenderer.invoke('ecosystem:connectInstagramAccount', input),
  ecosystemConnectHealthAccount: (input: unknown) => ipcRenderer.invoke('ecosystem:connectHealthAccount', input),
  onVoiceDictateTrigger: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('voice:dictateTrigger', handler);
    return () => {
      ipcRenderer.off('voice:dictateTrigger', handler);
    };
  },
  onVoiceStreamEvent: (callback: (event: unknown) => void) => {
    const handler = (_ipcEvent: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('voice:streamEvent', handler);
    return () => {
      ipcRenderer.off('voice:streamEvent', handler);
    };
  },
  // In-app Social Browser hub (WhatsApp Web, Instagram, Facebook, Messenger)
  socialBrowserGetState: () => ipcRenderer.invoke('socialBrowser:getState'),
  socialBrowserAddAccount: (input: unknown) => ipcRenderer.invoke('socialBrowser:addAccount', input),
  socialBrowserRemoveAccount: (payload: { accountId: string; clearSessionData?: boolean }) =>
    ipcRenderer.invoke('socialBrowser:removeAccount', payload),
  socialBrowserRenameAccount: (input: unknown) => ipcRenderer.invoke('socialBrowser:renameAccount', input),
  socialBrowserSetAccountMuted: (input: unknown) => ipcRenderer.invoke('socialBrowser:setAccountMuted', input),
  socialBrowserUpdateSettings: (patch: unknown) => ipcRenderer.invoke('socialBrowser:updateSettings', patch),
  socialBrowserSelectAccount: (accountId: string) => ipcRenderer.invoke('socialBrowser:selectAccount', accountId),
  socialBrowserReloadAccount: (accountId: string) => ipcRenderer.invoke('socialBrowser:reloadAccount', accountId),
  socialBrowserNavigateAccount: (input: unknown) => ipcRenderer.invoke('socialBrowser:navigateAccount', input),
  socialBrowserSetBounds: (bounds: unknown) => ipcRenderer.invoke('socialBrowser:setBounds', bounds),
  socialBrowserSetVisible: (visible: boolean) => ipcRenderer.invoke('socialBrowser:setVisible', visible),
  socialBrowserPrefillDraft: (request: unknown) => ipcRenderer.invoke('socialBrowser:prefillDraft', request),
  socialBrowserRecordConsent: (input: unknown) => ipcRenderer.invoke('socialBrowser:recordConsent', input),
  socialBrowserUpdateSendPolicy: (input: unknown) => ipcRenderer.invoke('socialBrowser:updateSendPolicy', input),
  socialBrowserSetSendKillSwitch: (input: unknown) => ipcRenderer.invoke('socialBrowser:setSendKillSwitch', input),
  socialBrowserExecuteApprovedSend: (request: unknown) =>
    ipcRenderer.invoke('socialBrowser:executeApprovedSend', request),
  socialBrowserTryAutoStockReply: (input: unknown) => ipcRenderer.invoke('socialBrowser:tryAutoStockReply', input),
  socialBrowserGetAuditLog: (limit?: number) => ipcRenderer.invoke('socialBrowser:getAuditLog', limit),
  onSocialBrowserStateChanged: (callback: (snapshot: unknown) => void) => {
    const handler = (_ipcEvent: unknown, snapshot: unknown) => callback(snapshot);
    ipcRenderer.on('socialBrowser:stateChanged', handler);
    return () => {
      ipcRenderer.off('socialBrowser:stateChanged', handler);
    };
  },
  onSocialBrowserNotificationCaptured: (callback: (event: unknown) => void) => {
    const handler = (_ipcEvent: unknown, event: unknown) => callback(event);
    ipcRenderer.on('socialBrowser:notificationCaptured', handler);
    return () => {
      ipcRenderer.off('socialBrowser:notificationCaptured', handler);
    };
  },
  onSocialBrowserChallengeDetected: (callback: (payload: unknown) => void) => {
    const handler = (_ipcEvent: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('socialBrowser:challengeDetected', handler);
    return () => {
      ipcRenderer.off('socialBrowser:challengeDetected', handler);
    };
  },
  // Phase 4: Triage approval queue, reply drafting, kill switches & audit log
  triageListOutbox: (filter?: unknown) => ipcRenderer.invoke('triage:listOutbox', filter),
  triageDraftReply: (req: unknown) => ipcRenderer.invoke('triage:draftReply', req),
  triageApproveOutbox: (req: unknown) => ipcRenderer.invoke('triage:approveOutbox', req),
  triageEditAndApproveOutbox: (req: unknown) => ipcRenderer.invoke('triage:editAndApproveOutbox', req),
  triageRejectOutbox: (req: unknown) => ipcRenderer.invoke('triage:rejectOutbox', req),
  triageCancelOutboxInGrace: (outboxId: string) => ipcRenderer.invoke('triage:cancelOutboxInGrace', outboxId),
  triageDispatchOutbox: (outboxId: string) => ipcRenderer.invoke('triage:dispatchOutbox', outboxId),
  triageGetKillSwitchState: () => ipcRenderer.invoke('triage:getKillSwitchState'),
  triageSetAutoReplyKillSwitch: (input: unknown) => ipcRenderer.invoke('triage:setAutoReplyKillSwitch', input),
  triageSetAccountAutonomy: (input: unknown) => ipcRenderer.invoke('triage:setAccountAutonomy', input),
  triageListPolicyRules: (filter?: unknown) => ipcRenderer.invoke('triage:listPolicyRules', filter),
  triageUpsertPolicyRule: (input: unknown) => ipcRenderer.invoke('triage:upsertPolicyRule', input),
  triageListAuditLog: (filter?: unknown) => ipcRenderer.invoke('triage:listAuditLog', filter),
  triageCreateBrowserApproval: (req: unknown) => ipcRenderer.invoke('triage:createBrowserApproval', req),
  onTriageOutboxChanged: (callback: (payload: unknown) => void) => {
    const handler = (_ipcEvent: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('triage:outboxChanged', handler);
    return () => {
      ipcRenderer.off('triage:outboxChanged', handler);
    };
  },
  // Pop-out Organization Card Windows
  orgCardWindowOpen: (input: unknown) => ipcRenderer.invoke('orgCardWindow:open', input),
  orgCardWindowAction: (params: { cardKey: string; action: string }) =>
    ipcRenderer.invoke('orgCardWindow:action', params),
  orgCardWindowList: () => ipcRenderer.invoke('orgCardWindow:list'),
  orgCardWindowGet: (cardKey: string) => ipcRenderer.invoke('orgCardWindow:get', cardKey),
  onOrgCardWindowStateChanged: (callback: (payload: unknown) => void) => {
    const handler = (_ipcEvent: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('orgCardWindow:stateChanged', handler);
    return () => {
      ipcRenderer.off('orgCardWindow:stateChanged', handler);
    };
  },
  onOrgCardWindowDockNavigate: (callback: (payload: unknown) => void) => {
    const handler = (_ipcEvent: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('orgCardWindow:dockNavigate', handler);
    return () => {
      ipcRenderer.off('orgCardWindow:dockNavigate', handler);
    };
  },
  // Email Routing Card (MailCraft <-> Organization Departments & Projects)
  emailRoutingGetState: (params?: { refresh?: boolean }) => ipcRenderer.invoke('emailRouting:getState', params),
  emailRoutingSaveRule: (input: unknown) => ipcRenderer.invoke('emailRouting:saveRule', input),
  emailRoutingDeleteRule: (ruleId: string) => ipcRenderer.invoke('emailRouting:deleteRule', ruleId),
  emailRoutingLaunchMailCraft: () => ipcRenderer.invoke('emailRouting:launchMailCraft'),
});

// Synchronously fetch aioncore port and expose to renderer via
// contextBridge (direct window assignment is invisible under contextIsolation).
const backendPort = ipcRenderer.sendSync('get-backend-port') as number;
const initialLanguage = ipcRenderer.sendSync('get-initial-language') as string | null;
const backendStartupFailed = ipcRenderer.sendSync('get-backend-startup-failed') as boolean;
const backendStartupFailure = ipcRenderer.sendSync('get-backend-startup-failure') as unknown;
contextBridge.exposeInMainWorld('__backendPort', backendPort > 0 ? backendPort : 0);
contextBridge.exposeInMainWorld('__initialLanguage', initialLanguage || null);
contextBridge.exposeInMainWorld('__aionuiE2ETest', process.env.AIONUI_E2E_TEST === '1');
contextBridge.exposeInMainWorld('__backendStartupFailed', backendStartupFailed === true);
contextBridge.exposeInMainWorld('__backendStartupFailure', backendStartupFailure || null);

// Backend startup state bridge: `getState` re-reads current failure info on
// mount (resolves the "READY arrived before the renderer subscribed" race),
// `subscribe` receives subsequent ready/exit pushes on backend-startup-state
// channel. All communication stays behind preload contextBridge.
contextBridge.exposeInMainWorld('__backendStartupBridge', {
  getState: () => ipcRenderer.sendSync('get-backend-startup-failure'),
  subscribe: (callback: (state: unknown) => void) => {
    const handler = (_event: unknown, value: unknown) => callback(value);
    ipcRenderer.on('backend-startup-state', handler);
    return () => {
      ipcRenderer.off('backend-startup-state', handler);
    };
  },
});

// 托盘事件监听 IPC 事件转换为 DOM 事件
// Tray event listeners convert IPC events to DOM events
const trayEvents = [
  'tray:navigate-to-guid',
  'tray:navigate-to-conversation',
  'tray:open-about',
  'tray:pause-all-tasks',
  'tray:check-update',
] as const;

for (const channel of trayEvents) {
  ipcRenderer.on(channel, (_event, ...args) => {
    window.dispatchEvent(new CustomEvent(channel, { detail: args[0] }));
  });
}
