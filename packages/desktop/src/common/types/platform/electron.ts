import type {
  OrgTelegramConfigSnapshot,
  OrgTelegramTarget,
  OrgTelegramTurnRequest,
  OrgTelegramTurnResult,
} from '@/common/types/orgTelegram';

// WebUI 状态接口 / WebUI status interface
export interface WebUIStatus {
  running: boolean;
  port: number;
  allowRemote: boolean;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  adminUsername: string;
  initialPassword?: string;
}

export interface ElectronBridgeAPI {
  // Email Routing Card (MailCraft <-> Organization Departments & Projects)
  emailRoutingGetState?: (params?: {
    refresh?: boolean;
  }) => Promise<
    import('../../emailRouting/types').EmailRoutingIpcResult<import('../../emailRouting/types').EmailRoutingState>
  >;
  emailRoutingSaveRule?: (
    input: import('../../emailRouting/types').SaveEmailRoutingRuleInput
  ) => Promise<
    import('../../emailRouting/types').EmailRoutingIpcResult<import('../../emailRouting/types').EmailRoutingRule>
  >;
  emailRoutingDeleteRule?: (
    ruleId: string
  ) => Promise<import('../../emailRouting/types').EmailRoutingIpcResult<{ deleted: string }>>;
  emailRoutingLaunchMailCraft?: () => Promise<
    import('../../emailRouting/types').EmailRoutingIpcResult<{ launched: boolean }>
  >;
  listCompanionApps?: () => Promise<import('../companionApps').CompanionAppStatus[]>;
  installCompanionApp?: (id: import('../companionApps').CompanionAppId) => Promise<void>;
  runCompanionApp?: (id: import('../companionApps').CompanionAppId) => Promise<void>;
  emit: (name: string, data: unknown) => Promise<unknown> | void;
  on: (callback: (event: { value: string }) => void) => void;
  // 获取拖拽文件/目录的绝对路径 / Get absolute path for dragged file/directory
  getPathForFile?: (file: File) => string;
  // Native folder picker / 原生文件夹选择器
  selectDirectory?: (options?: { defaultPath?: string }) => Promise<string[] | undefined>;
  // Feedback log collection / 收集反馈日志
  collectFeedbackLogs?: () => Promise<{ filename: string; data: number[] } | null>;
  // Feedback screenshot capture / 反馈截图
  captureFeedbackScreenshot?: () => Promise<{ filename: string; data: number[] } | null>;
  // Forward feedback diagnostics logs to the main process console / 转发反馈诊断日志到主进程控制台
  logFeedbackEvent?: (payload: { details?: unknown; level: 'info' | 'warn' | 'error'; message: string }) => void;
  recoverCorruptedDatabase?: () => Promise<void>;
  // Browser automation commands
  browserNavigate?: (url: string) => Promise<{ error?: string; success: boolean; url?: string }>;
  browserClick?: (selector: string) => Promise<{ error?: string; success: boolean }>;
  browserType?: (selector: string, text: string) => Promise<{ error?: string; success: boolean }>;
  browserScroll?: (
    x: number,
    y: number
  ) => Promise<{ error?: string; scrollX?: number; scrollY?: number; success: boolean }>;
  browserScreenshot?: () => Promise<{ data?: string; error?: string; success: boolean }>;
  browserGetProfiles?: () => Promise<{
    error?: string;
    success: boolean;
    data?: import('../../browser').BrowserProfile[];
  }>;
  browserGetActiveProfile?: () => Promise<{
    error?: string;
    success: boolean;
    data?: import('../../browser').BrowserProfile;
  }>;
  browserSetActiveProfile?: (
    id: string
  ) => Promise<{ error?: string; success: boolean; data?: import('../../browser').BrowserProfile }>;
  browserCreateProfile?: (
    input: import('../../browser').CreateProfileInput
  ) => Promise<{ error?: string; success: boolean; data?: import('../../browser').BrowserProfile }>;
  browserUpdateProfile?: (
    input: import('../../browser').UpdateProfileInput
  ) => Promise<{ error?: string; success: boolean; data?: import('../../browser').BrowserProfile }>;
  browserDeleteProfile?: (id: string) => Promise<{ error?: string; success: boolean; data?: boolean }>;
  browserClearProfileData?: (id: string) => Promise<import('../../browser').ClearProfileDataResult>;
  browserProbeExternalChrome?: (
    port?: number
  ) => Promise<{ error?: string; success: boolean; data?: import('../../browser').ExternalChromeStatus }>;
  browserLaunchExternalChrome?: (
    config: import('../../browser').ExternalChromeConfig
  ) => Promise<{ error?: string; success: boolean; data?: import('../../browser').ExternalChromeStatus }>;
  browserExecuteAction?: (
    request: import('../../browser').BrowserActionRequest
  ) => Promise<import('../../browser').ActionResult>;
  browserGetSnapshot?: (options?: import('../../browser').SnapshotOptions) => Promise<{
    error?: string;
    success: boolean;
    data?: { url: string; title: string; tree: import('../../browser').AccessibilitySnapshotNode[] };
  }>;
  browserTakeScreenshot?: (
    options?: import('../../browser').ScreenshotOptions
  ) => Promise<{ error?: string; success: boolean; data?: string }>;
  browserWaitForDownload?: (
    options?: import('../../browser').DownloadOptions
  ) => Promise<{ error?: string; success: boolean; data?: import('../../browser').DownloadRecord }>;
  browserGetDownloads?: () => Promise<{
    error?: string;
    success: boolean;
    data?: import('../../browser').DownloadRecord[];
  }>;
  browserGetToolDefinitions?: () => Promise<{
    error?: string;
    success: boolean;
    data?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
  }>;
  browserCallTool?: (payload: { tool: string; args?: Record<string, unknown>; taskId?: string }) => Promise<{
    success: boolean;
    tool: string;
    data?: unknown;
    error?: string;
    failureScreenshot?: string;
    durationMs: number;
  }>;
  browserCancelToolTask?: (taskId: string) => Promise<{ error?: string; success: boolean; data?: boolean }>;
  browserGetWorkflows?: () => Promise<{
    error?: string;
    success: boolean;
    data?: import('../../browser/workflowTypes').BrowserWorkflowDefinition[];
  }>;
  browserExecuteWorkflow?: (payload: {
    workflowId: string;
    params?: Record<string, unknown>;
    profileId?: string;
  }) => Promise<import('../../browser/workflowTypes').BrowserWorkflowExecutionResult>;
  browserPostSocial?: (
    options: import('../../browser/safetyTypes').SocialPostOptions
  ) => Promise<import('../../browser/safetyTypes').SocialPostResult>;
  browserRespondSafetyApproval?: (payload: {
    requestId: string;
    approved: boolean;
    rememberChoice?: boolean;
  }) => Promise<{ error?: string; success: boolean; data?: boolean }>;
  browserSetSafetyAutoApprove?: (payload: {
    actionType: import('../../browser/safetyTypes').SafetyActionType;
    enabled: boolean;
  }) => Promise<{ error?: string; success: boolean }>;
  browserGetSafetyAutoApprove?: (
    actionType: import('../../browser/safetyTypes').SafetyActionType
  ) => Promise<{ error?: string; success: boolean; data?: boolean }>;
  browserSetSocialDailyCap?: (cap: number) => Promise<{ error?: string; success: boolean }>;
  browserGetSocialDailyCap?: () => Promise<{ error?: string; success: boolean; data?: number }>;
  browserGetSocialDailyCount?: (platform: string) => Promise<{ error?: string; success: boolean; data?: number }>;
  browserRecordHistory?: (entry: { url: string; title?: string; favicon?: string }) => Promise<{
    error?: string;
    success: boolean;
    data?: unknown;
  }>;
  browserGetHistory?: (limit?: number) => Promise<{
    error?: string;
    success: boolean;
    data?: Array<{ id: string; url: string; title: string; favicon?: string; timestamp: number }>;
  }>;
  browserClearHistory?: () => Promise<{ error?: string; success: boolean }>;
  browserDeleteHistoryEntry?: (id: string) => Promise<{ error?: string; success: boolean; data?: boolean }>;
  browserGetAuditLogs?: (filter?: import('../../browser').BrowserAuditFilter) => Promise<{
    error?: string;
    success: boolean;
    data?: import('../../browser').BrowserAuditEntry[];
  }>;
  browserGetAuditRetentionDays?: () => Promise<{ error?: string; success: boolean; data?: number }>;
  browserSetAuditRetentionDays?: (days: number) => Promise<{ error?: string; success: boolean; data?: number }>;
  browserClearAuditLogs?: () => Promise<{ error?: string; success: boolean }>;
  browserRespondSensitiveApproval?: (payload: { id: string; approved: boolean; alwaysAllow?: boolean }) => Promise<{
    error?: string;
    success: boolean;
    data?: boolean;
  }>;
  browserMarkSessionHealthy?: (profileId: string) => Promise<{ error?: string; success: boolean }>;
  browserAssignProfileScope?: (payload: {
    profileId: string;
    scopeType: 'project' | 'team';
    scopeId: string;
  }) => Promise<{ error?: string; success: boolean; data?: import('../../browser').BrowserProfileAssignment }>;
  browserUnassignProfileScope?: (payload: {
    profileId: string;
    scopeType: 'project' | 'team';
    scopeId: string;
  }) => Promise<{ error?: string; success: boolean; data?: boolean }>;
  browserGetAssignedProfiles?: (payload: {
    scopeType: 'project' | 'team';
    scopeId: string;
  }) => Promise<{ error?: string; success: boolean; data?: string[] }>;
  onBrowserToolProgress?: (callback: (event: unknown) => void) => () => void;
  onBrowserSafetyApprovalRequest?: (
    callback: (request: import('../../browser/safetyTypes').SafetyGateRequest) => void
  ) => () => void;
  onBrowserSensitiveApprovalRequest?: (callback: (request: unknown) => void) => () => void;
  onBrowserReloginNeeded?: (callback: (event: import('../../browser').BrowserSessionHealthEvent) => void) => () => void;
  // Teamwork Multi-Agent Orchestration APIs
  teamworkInitiate?: (
    params: import('../teamwork').InitiateTeamworkRequest
  ) => Promise<import('../teamwork').InitiateTeamworkResponse>;
  teamworkSubmitInterview?: (
    params: import('../teamwork').SubmitInterviewRequest
  ) => Promise<import('../teamwork').SubmitInterviewResponse>;
  teamworkConfirmPlan?: (
    params: import('../teamwork').ConfirmPlanRequest
  ) => Promise<import('../teamwork').ConfirmPlanResponse>;
  teamworkAbort?: (
    params: import('../teamwork').AbortTeamworkRequest
  ) => Promise<import('../teamwork').AbortTeamworkResponse>;
  teamworkGetState?: (
    params: import('../teamwork').GetTeamworkStateRequest
  ) => Promise<import('../teamwork').GetTeamworkStateResponse>;
  onTeamworkStatusUpdate?: (callback: (state: import('../teamwork').TeamworkSessionState) => void) => () => void;
  // Team Scoping & Verification APIs
  teamInitiateScoping?: (
    params: import('../teamwork').InitiateTeamScopingParams
  ) => Promise<import('../teamwork').InitiateTeamScopingResponse>;
  teamSubmitInterviewAnswers?: (
    params: import('../teamwork').SubmitTeamInterviewAnswersParams
  ) => Promise<import('../teamwork').SubmitTeamInterviewAnswersResponse>;
  teamApprovePlan?: (
    params: import('../teamwork').ApproveTeamPlanParams
  ) => Promise<import('../teamwork').ApproveTeamPlanResponse>;
  teamRejectPlan?: (
    params: import('../teamwork').RejectTeamPlanParams
  ) => Promise<import('../teamwork').RejectTeamPlanResponse>;
  teamCancelScoping?: (
    params: import('../teamwork').CancelTeamScopingParams
  ) => Promise<import('../teamwork').CancelTeamScopingResponse>;
  teamGetScopingState?: (
    params: import('../teamwork').GetTeamScopingStateParams
  ) => Promise<import('../teamwork').GetTeamScopingStateResponse>;
  onTeamScopingStatusChanged?: (
    callback: (event: import('../teamwork').ITeamScopingStatusChangedEvent) => void
  ) => () => void;
  // Knowledge Repos APIs
  knowledgeRepoList?: () => Promise<import('../knowledgeRepo').KnowledgeRepo[]>;
  knowledgeRepoGet?: (id: string) => Promise<import('../knowledgeRepo').KnowledgeRepo | undefined>;
  knowledgeRepoAdd?: (params: {
    name: string;
    gitUrl: string;
    ref?: string;
    subpath?: string;
    authToken?: string;
    workspacePath?: string;
  }) => Promise<import('../knowledgeRepo').KnowledgeRepo>;
  knowledgeRepoUpdate?: (id: string) => Promise<import('../knowledgeRepo').KnowledgeRepo>;
  knowledgeRepoSyncRepo?: (id: string) => Promise<import('../knowledgeRepo').KnowledgeRepo>;
  knowledgeRepoSyncWorkspace?: (params: {
    workspacePath: string;
    teammateKey?: string;
  }) => Promise<import('../knowledgeRepo').KnowledgeRepo[]>;
  knowledgeRepoSyncTeammate?: (params: {
    memberKey: string;
    workspacePath?: string;
  }) => Promise<import('../knowledgeRepo').KnowledgeRepo[]>;
  knowledgeRepoGetCacheDir?: () => Promise<string>;
  knowledgeRepoSetCacheDir?: (dir: string) => Promise<string>;
  knowledgeRepoOpenFolder?: () => Promise<boolean>;
  knowledgeRepoIsCloudSyncPath?: (
    targetPath?: string
  ) => Promise<import('@/common/utils/cloudSyncDetector').CloudSyncDetection>;
  knowledgeRepoRollback?: (id: string) => Promise<import('../knowledgeRepo').KnowledgeRepo>;
  knowledgeRepoPin?: (params: { id: string; pin: boolean }) => Promise<import('../knowledgeRepo').KnowledgeRepo>;
  knowledgeRepoSetTrust?: (params: {
    id: string;
    trustStatus: import('../knowledgeRepo').KnowledgeRepoTrustStatus;
  }) => Promise<import('../knowledgeRepo').KnowledgeRepo>;
  knowledgeRepoRemove?: (params: string | { id: string; workspacePath?: string }) => Promise<void>;
  knowledgeRepoBuildInstructions?: (params: {
    memberName: string;
    rolePrompt?: string;
    repoIds: string[];
    whenToUseHint?: string;
    tokenBudget?: number;
    conversationId?: string;
    memberKey?: string;
    forceFullPlaybook?: boolean;
  }) => Promise<import('../knowledgeRepo').EffectiveInstructionResult>;
  knowledgeRepoBuildTeamCapabilityCards?: (
    members: Array<{
      slot_id: string;
      assistant_name: string;
      knowledgeRepoIds?: string[];
      whenToUseHint?: string;
    }>
  ) => Promise<import('../knowledgeRepo').TeammateCapabilityCard[]>;
  knowledgeRepoSetTaskRunning?: (params: { repoIds: string[]; isRunning: boolean }) => Promise<void>;
  knowledgeRepoRunSetup?: (params: {
    repoId: string;
    projectId?: string;
    command: string;
  }) => Promise<{ success: boolean; output: string }>;
  knowledgeRepoCheckEnvironment?: (repoId: string) => Promise<Array<{ binary: string; present: boolean }>>;
  knowledgeRepoProvisionWorkingCopy?: (params: { repoId: string; projectId: string }) => Promise<string>;
  knowledgeRepoSetEnvVars?: (params: { id: string; envVars: Record<string, string> }) => Promise<void>;
  knowledgeRepoGetAssignment?: (
    memberKey: string
  ) => Promise<import('../knowledgeRepo').KnowledgeAssignment | undefined>;
  knowledgeRepoSetAssignment?: (params: {
    memberKey: string;
    assignment: import('../knowledgeRepo').KnowledgeAssignment;
    workspacePath?: string;
  }) => Promise<void>;
  knowledgeRepoListAssignments?: () => Promise<Record<string, import('../knowledgeRepo').KnowledgeAssignment>>;
  // Member Handbook APIs
  memberHandbookGetHandbookDir?: () => Promise<string>;
  memberHandbookSetHandbookDir?: (dir: string) => Promise<boolean>;
  memberHandbookOpenFolder?: () => Promise<boolean>;
  memberHandbookCreate?: (
    options: import('../team/handbookTypes').HandbookCreateOptions
  ) => Promise<import('../team/handbookTypes').HandbookDetail>;
  memberHandbookRead?: (
    memberKey: string,
    model?: string
  ) => Promise<import('../team/handbookTypes').HandbookDetail | null>;
  memberHandbookUpdate?: (params: {
    memberKey: string;
    content: string;
  }) => Promise<{ success: boolean; fileHash: string }>;
  memberHandbookRename?: (params: {
    memberKey: string;
    newMemberName: string;
  }) => Promise<{ success: boolean; newFileName: string; newFilePath: string }>;
  memberHandbookDelete?: (params: { memberKey: string; archive?: boolean }) => Promise<{ success: boolean }>;
  memberHandbookList?: () => Promise<import('../team/handbookTypes').HandbookDetail[]>;
  memberHandbookGetStatus?: (params: {
    memberKey: string;
    memberName?: string;
  }) => Promise<import('../team/handbookTypes').HandbookStatus>;
  memberHandbookRevert?: (params: {
    memberKey: string;
    historyId: string;
  }) => Promise<import('../team/handbookTypes').HandbookDetail>;
  memberHandbookListHistory?: (memberKey: string) => Promise<import('../team/handbookTypes').HandbookHistoryItem[]>;
  memberHandbookSetKnowledgeSection?: (params: {
    memberKey: string;
    repos: import('../team/handbookTypes').HandbookAssignedRepo[];
    digest?: string;
  }) => Promise<{ success: boolean }>;
  memberHandbookGetInjectedBlock?: (params: {
    memberKey: string;
    conversationId?: string;
    isFirstMessage?: boolean;
    model?: string;
  }) => Promise<import('../team/handbookTypes').HandbookInjectionResult | null>;
  // Gateway & Combos APIs
  gatewayGetStatus?: () => Promise<{
    success: boolean;
    data?: import('../gateway/gatewayTypes').GatewayStatus;
    error?: string;
  }>;
  gatewayGetAccounts?: () => Promise<{
    success: boolean;
    data?: import('../gateway/gatewayTypes').GatewayAccount[];
    error?: string;
  }>;
  gatewaySaveAccount?: (
    account: import('../gateway/gatewayTypes').GatewayAccount
  ) => Promise<{ success: boolean; error?: string }>;
  gatewayDeleteAccount?: (id: string) => Promise<{ success: boolean; error?: string }>;
  gatewayGetCombos?: () => Promise<{
    success: boolean;
    data?: import('../gateway/gatewayTypes').GatewayCombo[];
    error?: string;
  }>;
  gatewaySaveCombo?: (
    combo: import('../gateway/gatewayTypes').GatewayCombo
  ) => Promise<{ success: boolean; error?: string }>;
  gatewayDeleteCombo?: (id: string) => Promise<{ success: boolean; error?: string }>;
  gatewayGetLogs?: (params?: { limit?: number; offset?: number }) => Promise<{
    success: boolean;
    data?: { logs: import('../gateway/gatewayTypes').GatewayTelemetryLog[]; total: number };
    error?: string;
  }>;
  gatewayClearLogs?: () => Promise<{ success: boolean; error?: string }>;
  gatewayResetCooldown?: (accountId: string) => Promise<{ success: boolean; error?: string }>;
  gatewaySyncBackend?: () => Promise<{ success: boolean; error?: string }>;
  gatewayFetchModels?: (params: {
    baseUrl: string;
    apiKey?: string;
    platform?: string;
    isOAuth?: boolean;
  }) => Promise<{ success: boolean; models?: string[]; error?: string }>;
  gatewayGoogleOAuthLogin?: () => Promise<{
    success: boolean;
    email?: string;
    name?: string;
    accessToken?: string;
    refreshToken?: string;
    error?: string;
  }>;
  gatewayOpenAIOAuthLogin?: () => Promise<{
    success: boolean;
    email?: string;
    name?: string;
    accountId?: string;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    error?: string;
  }>;
  gatewayClaudeOAuthLogin?: () => Promise<{
    success: boolean;
    email?: string;
    name?: string;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    error?: string;
  }>;
  gatewayKiloOAuthLogin?: () => Promise<{
    success: boolean;
    email?: string;
    name?: string;
    accessToken?: string;
    models?: string[];
    error?: string;
  }>;
  gatewayCopilotOAuthLogin?: () => Promise<{
    success: boolean;
    email?: string;
    name?: string;
    userCode?: string;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    models?: string[];
    error?: string;
  }>;
  onGatewayLogAdded?: (callback: (log: import('../gateway/gatewayTypes').GatewayTelemetryLog) => void) => () => void;
  onGatewayQuotaUpdated?: (callback: (account: import('../gateway/gatewayTypes').GatewayAccount) => void) => () => void;
  getAionrsSessionUsage?: (conversationId: string) => Promise<{
    success: boolean;
    data?: {
      conversationId: string;
      provider?: string;
      model?: string;
      resolvedModel?: string;
      usage: import('../../config/storage').TokenUsageData;
      contextSource?: string;
    } | null;
    error?: string;
  }>;
  // Org Mode APIs
  orgPickMasterRoot?: (params?: {
    defaultPath?: string;
  }) => Promise<{ success: boolean; masterRoot?: string; error?: string; cancelled?: boolean }>;
  orgSetMasterRoot?: (params: {
    masterRoot: string;
  }) => Promise<{ success: boolean; error?: string; masterRoot?: string }>;
  orgDepartmentFolder?: (params: OrgDepartmentFolderRequest) => Promise<OrgDepartmentFolderResult>;
  orgGetMasterRoot?: () => Promise<string | null>;
  orgGrantWorkspaceFolder?: (params: {
    folderPath: string;
  }) => Promise<{ valid: boolean; resolved?: string; error?: string }>;
  orgRevokeFolderGrant?: (params: { folderPath: string }) => Promise<{ revoked: boolean }>;
  orgAssertWithinScope?: (params: {
    targetPath: string;
    allowedRoot?: string;
  }) => Promise<{ allowed: boolean; reason?: string; resolved: string }>;
  orgDiscoverProjects?: (params: {
    folderPath: string;
    allowedRoot?: string;
  }) => Promise<Array<{ name: string; path: string; projectType?: string; description?: string }>>;
  orgSaveData?: (params: {
    key: string;
    value: string;
    deletedIds?: string[];
    replaceAll?: boolean;
  }) => Promise<boolean>;
  orgSetWorkingState?: (params: { conversationId: string; working: boolean }) => Promise<boolean>;
  orgGetActiveWorking?: () => Promise<{ conversationIds: string[]; runIds: string[] }>;
  orgLoadData?: (params: { key: string }) => Promise<string | null>;
  orgGetFullBundle?: () => Promise<unknown>;
  orgSaveFullBundle?: (bundle: unknown) => Promise<boolean>;
  orgGetMembers?: () => Promise<unknown[]>;
  orgSaveMembers?: (members: unknown[]) => Promise<boolean>;
  orgGetProjects?: (params?: { mode?: 'workplace' | 'organization' }) => Promise<unknown[]>;
  orgSaveProjects?: (params: {
    projects: unknown[];
    mode?: 'workplace' | 'organization';
    deletedProjectId?: string;
  }) => Promise<boolean>;
  orgScanFolder?: (params: {
    targetDir: string;
    allowedWorkspace: string;
    options?: { depth?: number; maxEntries?: number };
  }) => Promise<unknown>;
  orgAnalyzeDepartmentFolder?: (params: {
    departmentId: string;
    options?: { depth?: number; maxEntries?: number };
  }) => Promise<unknown>;
  orgReadFile?: (params: {
    targetFilePath: string;
    allowedWorkspace: string;
    maxBytes?: number;
    options?: { approvalToken?: string };
  }) => Promise<unknown>;
  orgWriteFile?: (params: { targetFilePath: string; content: string; allowedWorkspace: string }) => Promise<boolean>;
  orgListDir?: (params: { targetDir: string; allowedWorkspace: string }) => Promise<unknown[]>;
  orgRunShell?: (params: {
    command: string;
    cwd: string;
    allowedWorkspace: string;
    options?: { timeoutMs?: number; requiresApproval?: boolean; approvalToken?: string };
  }) => Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    needsApproval?: boolean;
    command?: string;
    reason?: string;
  }>;
  orgTeamMigrationPreview?: (params: { projectId: string; teamId: string }) => Promise<{
    conversationsToMigrate: number;
    directivesToMigrate: number;
    folderConflict: string | null;
    projectFolderPath: string | null;
    existingTeamRootPath: string | null;
  }>;
  orgTeamMigrationMigrate?: (params: {
    projectId: string;
    teamId: string;
    options?: {
      preserveFolder?: boolean;
      preserveChats?: boolean;
      preserveTasks?: boolean;
      preserveBackendLinks?: boolean;
      folderReview?: { useProjectFolder?: boolean; acceptExistingTeamRoot?: boolean };
    };
  }) => Promise<{
    success: boolean;
    migrationId: string;
    error?: string;
    migratedConversations?: number;
    migratedDirectives?: number;
  }>;
  orgTeamMigrationVerify?: (params: { migrationId: string }) => Promise<{ verified: boolean; issues: string[] }>;
  orgTeamMigrationList?: () => Promise<
    Array<{
      id: string;
      projectId: string;
      teamId: string;
      status: string;
      createdAt: number;
      migratedConversations?: number;
      migratedDirectives?: number;
    }>
  >;
  orgRunDirective?: (params: {
    directive: string;
    fromNodeId: string;
    toNodeId: string;
    projectId: string;
    departmentId: string;
    teamId: string;
    assistantId?: string;
    assistantModel?: { modelId: string; providerId?: string };
    assistantThoughtLevel?: string;
    idempotencyKey?: string;
    depth?: number;
  }) => Promise<{ runId: string; directiveId: string }>;
  orgApprove?: (params: {
    requestId: string;
    decision: 'allow' | 'allow_always' | 'deny';
    alwaysAllow?: boolean;
  }) => Promise<void>;
  workProject?: {
    list(): Promise<import('@/common/types/workProject/workProject').WorkProject[]>;
    get(id: string): Promise<import('@/common/types/workProject/workProject').WorkProject | null>;
    create(
      input: import('@/common/types/workProject/workProject').WorkProjectInput
    ): Promise<import('@/common/types/workProject/workProject').WorkProject>;
    update(
      id: string,
      input: Partial<import('@/common/types/workProject/workProject').WorkProjectInput>
    ): Promise<import('@/common/types/workProject/workProject').WorkProject>;
    delete(id: string): Promise<boolean>;
    composeInstructions(
      id: string,
      layers?: import('@/common/types/workProject/workProject').WorkProjectInstructionLayers
    ): Promise<string>;
  };
  orgRecovery?: {
    list(
      scope: import('@/common/types/run/recovery').OrgRecoveryScope
    ): Promise<import('@/common/types/run/recovery').OrgRecoveryInfo>;
    create(input: import('@/common/types/run/recovery').OrgRecoveryCreate): Promise<{ success: boolean }>;
    restore(input: import('@/common/types/run/recovery').OrgRecoveryRestore): Promise<{ success: boolean }>;
    planRestore(
      input: import('@/common/types/run/recovery').OrgRecoveryRestore
    ): Promise<import('@/common/types/run/recovery').OrgRecoveryRestorePlanEntry[]>;
    createWorktree(
      input: import('@/common/types/run/recovery').OrgWorktreeCreate
    ): Promise<import('@/common/types/run/recovery').OrgWorktreeInfo>;
    removeWorktree(input: import('@/common/types/run/recovery').OrgWorktreeRemove): Promise<{ success: boolean }>;
  };
  orgArtifacts?: {
    listArtifacts(scope: {
      projectId: string;
      runId: string;
    }): Promise<import('@/common/types/run/artifact').WorkArtifact[]>;
    registerArtifact(input: {
      projectId: string;
      runId: string;
      kind: 'file';
      path: string;
    }): Promise<import('@/common/types/run/artifact').WorkArtifact>;
    readArtifactPreview(input: { projectId: string; runId: string; artifactId: string }): Promise<string>;
  };
  orgListRuns?: () => Promise<import('@/common/types/run/durableRun').DurableRun[]>;
  orgFolderGrants?: import('@/common/types/run/folderGrant').FolderGrantBridgeAPI;
  orgCancel?: (params: { runId: string }) => Promise<void>;
  orgResume?: (params: { runId: string }) => Promise<void>;
  orgOnRunProgress?: (
    callback: (event: {
      type: 'progress' | 'completed' | 'failed' | 'cancelled';
      runId: string;
      progress?: number;
      message?: string;
      error?: string;
    }) => void
  ) => () => void;
  orgOnApprovalRequested?: (
    callback: (event: {
      requestId: string;
      runId: string;
      tool: string;
      params: Record<string, unknown>;
      message: string;
    }) => void
  ) => () => void;
  orgApproveCommand?: (params: {
    command: string;
    cwd: string;
  }) => Promise<{ token: string; command: string; cwd: string; expiresInMs: number }>;
  orgApproveFileRead?: (params: {
    targetFilePath: string;
  }) => Promise<{ token: string; targetFilePath: string; expiresInMs: number }>;
  orgCheckRiskyCommand?: (params: { command: string }) => Promise<{ isRisky: boolean; reason?: string }>;
  orgTelegramGetConfig?: () => Promise<OrgTelegramConfigSnapshot>;
  orgTelegramTestToken?: (params: { token: string }) => Promise<{
    success: boolean;
    botUsername?: string;
    error?: string;
  }>;
  orgTelegramSaveConfig?: (params: {
    botToken?: string;
    enabled?: boolean;
    autoRunTasks?: boolean;
    defaultTarget?: OrgTelegramTarget;
  }) => Promise<OrgTelegramConfigSnapshot>;
  orgTelegramApprovePairing?: (params: { code: string }) => Promise<OrgTelegramConfigSnapshot>;
  orgTelegramRejectPairing?: (params: { code: string }) => Promise<OrgTelegramConfigSnapshot>;
  orgTelegramRevokeUser?: (params: { chatId: string }) => Promise<OrgTelegramConfigSnapshot>;
  orgTelegramSendTurnResult?: (result: OrgTelegramTurnResult) => void;
  onOrgTelegramTurnRequest?: (callback: (req: OrgTelegramTurnRequest) => void) => () => void;
  onOrgTelegramStateChanged?: (callback: (snapshot: OrgTelegramConfigSnapshot) => void) => () => void;
  orgRemoteListGrants?: () => Promise<
    Array<{
      id: string;
      name: string;
      role: 'viewer' | 'contributor' | 'lead' | 'owner';
      allowedDepartmentIds: string[];
      allowedProjectIds: string[];
      dailyTokenLimit?: number | null;
      createdAt: number;
      revokedAt?: number | null;
      lastSeenAt?: number | null;
    }>
  >;
  orgRemoteCreateGrant?: (params: {
    name: string;
    role: 'viewer' | 'contributor' | 'lead' | 'owner';
    allowedDepartmentIds?: string[];
    allowedProjectIds?: string[];
    dailyTokenLimit?: number | null;
  }) => Promise<{
    id: string;
    name: string;
    role: 'viewer' | 'contributor' | 'lead' | 'owner';
    allowedDepartmentIds: string[];
    allowedProjectIds: string[];
    dailyTokenLimit?: number | null;
    createdAt: number;
    revokedAt?: number | null;
    lastSeenAt?: number | null;
  }>;
  orgRemoteUpdateGrant?: (params: { grantId: string; patch: Record<string, unknown> }) => Promise<unknown>;
  orgRemoteRevokeGrant?: (params: { grantId: string }) => Promise<boolean>;
  orgRemoteCreatePairingCode?: (params: { grantId: string }) => Promise<{ code: string; expiresAt: number }>;
  orgRemoteListDailyUsage?: () => Promise<
    Array<{ dateKey: string; grantId: string; tokensUsed: number; requestsCount: number }>
  >;
  orgGetSessionMcpServer?: (params?: {
    role?: 'ceo' | 'department_head' | 'team_lead' | 'project_head';
    deptId?: string;
    teamId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
    approvalPolicy?: string;
  }) => Promise<unknown>;
  orgExecuteTool?: (params: {
    tool: string;
    args: Record<string, unknown>;
    role?: string;
    deptId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
  }) => Promise<{ success: boolean; result?: unknown; error?: string }>;
  orgSendToolResponse?: (payload: { callId: string; success: boolean; result?: unknown; error?: string }) => void;
  onOrgExecuteToolCall?: (
    callback: (payload: { callId: string; tool: string; args: Record<string, unknown>; meta: unknown }) => void
  ) => () => void;
  orgTasksList?: (filter?: unknown) => Promise<unknown>;
  minimizePet?: () => void;
  onPetMinimized?: (callback: () => void) => () => void;
  orgTasksGet?: (id: string) => Promise<unknown>;
  orgTasksGetEvents?: (taskId: string) => Promise<unknown[]>;
  orgTasksCreate?: (input: unknown) => Promise<unknown>;
  orgTasksUpdate?: (input: unknown) => Promise<unknown>;
  orgTasksDelete?: (id: string) => Promise<boolean>;
  orgTasksSyncBackend?: (input: unknown) => Promise<unknown[]>;
  orgTasksValidateDeliverables?: (params: unknown) => Promise<unknown[]>;
  orgTasksGetReport?: (params: unknown) => Promise<unknown>;
  orgGoalsList?: () => Promise<unknown[]>;
  orgGoalsCreate?: (input: unknown) => Promise<unknown>;
  orgGoalsUpdate?: (input: unknown) => Promise<unknown>;
  orgGoalsDelete?: (id: string) => Promise<boolean>;
  orgMilestonesCreate?: (input: unknown) => Promise<unknown>;
  orgMilestonesUpdate?: (input: unknown) => Promise<unknown>;
  orgMilestonesDelete?: (id: string) => Promise<boolean>;
  // Task Execution APIs (Phase 3)
  orgTasksExecutePrepare?: (params: {
    taskId: string;
    teamId: string;
    folderPath?: string;
    routingContract?: unknown;
    actorId?: string;
  }) => Promise<unknown>;
  orgTasksExecuteComplete?: (params: { taskId: string; teamId: string; actorId?: string }) => Promise<unknown>;
  orgTasksExecuteFail?: (params: {
    taskId: string;
    teamId: string;
    error: string;
    actorId?: string;
  }) => Promise<unknown>;
  orgTasksExecuteCancel?: (params: {
    taskId: string;
    teamId: string;
    reason: string;
    actorId?: string;
  }) => Promise<unknown>;
  orgTasksExecuteBlock?: (params: {
    taskId: string;
    teamId: string;
    reason: string;
    actorId?: string;
  }) => Promise<unknown>;
  orgTasksExecuteUnblock?: (params: { taskId: string; teamId: string; actorId?: string }) => Promise<unknown>;
  orgTasksExecuteStatus?: (taskId: string) => Promise<unknown>;
  orgTasksExecuteBoundaryStatus?: (params: { teamId: string; backendId: string }) => Promise<unknown>;
  orgTasksExecuteSetBoundary?: (params: { teamId: string; path: string; allowed: boolean }) => Promise<unknown>;
  orgTasksExecuteSetConcurrency?: (params: { teamId: string; maxConcurrency: number }) => Promise<unknown>;
  orgTasksExecuteConcurrencyStatus?: (teamId: string) => Promise<unknown>;
  orgTasksExecuteCancellationHistory?: (taskId: string) => Promise<unknown[]>;
  onOrgLiveStep?: (callback: (payload: { step: string; tool?: string; args?: unknown }) => void) => () => void;
  onOrgApprovalRequest?: (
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
  ) => () => void;
  orgApprovalDecision?: (params: { requestId: string; decision: 'allow' | 'allow_always' | 'deny' }) => void;
  orgCreateCheckpoint?: (params: {
    projectId: string;
    projectFolder: string;
  }) => Promise<{ success: boolean; checkpointId?: string; error?: string }>;
  orgUndoCheckpoint?: (params: {
    projectId: string;
    projectFolder: string;
  }) => Promise<{ success: boolean; message?: string; error?: string }>;
  orgListCheckpoints?: (params: { projectId: string; projectFolder: string }) => Promise<string[]>;
  orgClearCheckpoints?: (params: { projectId: string; projectFolder: string }) => Promise<number>;
  orgKillCommand?: (params: { commandId: string }) => Promise<{ success: boolean; error?: string }>;
  orgListRunningCommands?: (params?: { projectId?: string }) => Promise<
    Array<{
      id: string;
      projectId: string;
      command: string;
      cwd: string;
      startTime: number;
      pid: number;
    }>
  >;
  orgGetRunningCommand?: (params: { commandId: string }) => Promise<
    | undefined
    | {
        id: string;
        projectId: string;
        command: string;
        cwd: string;
        startTime: number;
        pid: number;
      }
  >;
  orgMapAutoApprove?: (params: {
    level: 'none' | 'read_only' | 'auto_edit' | 'full_auto';
  }) => Promise<'read_only' | 'auto_edit' | 'full_auto'>;
  orgGetDirectoryPath?: () => Promise<string>;
  orgReadDirectory?: () => Promise<{ content: string; path: string } | null>;
  orgWriteDirectory?: (params: { content: string }) => Promise<{ success: boolean; path?: string; error?: string }>;
  orgGenerateFinalReport?: (params: {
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
  }) => Promise<{
    report: import('@/process/services/org/orgReporting').MemberFinalReport | null;
    markdown: string;
  }>;
  // Pipeline & Resumable Publishing APIs
  pipelineGetRun?: (runId: string) => Promise<import('../pipeline/pipelineTypes').IPipelineRun | null>;
  pipelineListRuns?: (projectId?: string) => Promise<import('../pipeline/pipelineTypes').IPipelineRun[]>;
  pipelineResume?: (runId: string, baseDir?: string) => Promise<import('@/process/services/pipeline').ResumeResult>;
  pipelineRerun?: (runId: string, stepIndex: number) => Promise<import('../pipeline/pipelineTypes').IPipelineRun>;
  publishApprove?: (
    idempotencyKey: string,
    previewPayload?: unknown
  ) => Promise<import('../pipeline/pipelineTypes').PublishResult>;
  publishReject?: (
    idempotencyKey: string,
    reason?: string
  ) => Promise<import('../pipeline/pipelineTypes').IPublishRecord>;
  publishListRecords?: (projectId?: string) => Promise<import('../pipeline/pipelineTypes').IPublishRecord[]>;
  publishGetRecord?: (idempotencyKey: string) => Promise<import('../pipeline/pipelineTypes').IPublishRecord | null>;
  // OS-level Desktop Control APIs
  desktopControlGetStatus?: () => Promise<{
    success: boolean;
    data?: import('../../desktopControl').DesktopControlStatus;
    error?: string;
  }>;
  desktopControlUpdateConfig?: (patch: Partial<import('../../desktopControl').DesktopControlConfig>) => Promise<{
    success: boolean;
    data?: import('../../desktopControl').DesktopControlStatus;
    error?: string;
  }>;
  desktopControlEmergencyStop?: () => Promise<{
    success: boolean;
    data?: import('../../desktopControl').DesktopControlStatus;
    error?: string;
  }>;
  desktopControlResume?: () => Promise<{
    success: boolean;
    data?: import('../../desktopControl').DesktopControlStatus;
    error?: string;
  }>;
  desktopControlGetAuditLogs?: (limit?: number) => Promise<{
    success: boolean;
    data?: import('../../desktopControl').DesktopAuditEntry[];
    error?: string;
  }>;
  desktopControlClearAuditLogs?: () => Promise<{ success: boolean; error?: string }>;
  desktopControlCapturePreview?: (displayIndex?: number) => Promise<{
    success: boolean;
    data?: import('../../desktopControl').DesktopScreenshotResult;
    error?: string;
  }>;
  desktopControlRespondApproval?: (payload: {
    id: string;
    approved: boolean;
    alwaysAllow?: boolean;
  }) => Promise<{ success: boolean; data?: boolean; error?: string }>;
  onDesktopControlStatusChanged?: (
    callback: (status: import('../../desktopControl').DesktopControlStatus) => void
  ) => () => void;
  onDesktopControlEmergencyStopped?: (
    callback: (event: { source: string; status: import('../../desktopControl').DesktopControlStatus }) => void
  ) => () => void;
  onDesktopControlApprovalRequested?: (
    callback: (request: import('../../desktopControl').DesktopApprovalRequest) => void
  ) => () => void;
  onDesktopControlApprovalResolved?: (callback: (payload: { id: string }) => void) => () => void;
  // Pet mini-bot assistant window controls
  setPetAssistantCompact?: (compact: boolean) => void;
  setPetState?: (state: string) => void;
  onPetOpenMode?: (callback: (payload: import('../../desktopControl').PetOpenModePayload) => void) => () => void;
  // Sky Dive Voice-Driven Computer-Control APIs
  skyDiveStart?: (
    request: import('../../desktopControl').SkyDiveStartRequest
  ) => Promise<import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSessionSnapshot>>;
  skyDiveStop?: (request?: {
    sessionId?: string;
    reason?: import('../../desktopControl').SkyDiveStopReason;
  }) => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSessionSnapshot | null>
  >;
  skyDivePause?: (request?: {
    sessionId?: string;
  }) => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSessionSnapshot | null>
  >;
  skyDiveResume?: (request?: {
    sessionId?: string;
    userGuidance?: string;
  }) => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSessionSnapshot | null>
  >;
  skyDiveRespondApproval?: (
    decision: import('../../desktopControl').SkyDiveApprovalDecision
  ) => Promise<import('../../desktopControl').SkyDiveIpcResult<boolean>>;
  skyDiveGetSession?: () => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSessionSnapshot | null>
  >;
  skyDiveGetCapabilities?: () => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveCapabilities>
  >;
  skyDiveGetSettings?: () => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSettings>
  >;
  skyDiveUpdateSettings?: (
    patch: Partial<import('../../desktopControl').SkyDiveSettings>
  ) => Promise<import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveSettings>>;
  skyDiveListVisionModels?: () => Promise<
    import('../../desktopControl').SkyDiveIpcResult<import('../../desktopControl').SkyDiveVisionModelOption[]>
  >;
  onSkyDiveEvent?: (callback: (event: import('../../desktopControl').SkyDiveStreamEvent) => void) => () => void;
  onSkyDiveHotkeyTriggered?: (
    callback: (event: import('../../desktopControl').SkyDiveHotkeyEvent) => void
  ) => () => void;
  // Live Interactive Excel Workspace APIs
  excelWorkspaceLoad?: (payload: { filePath: string; workspace?: string }) => Promise<{
    success: boolean;
    data?: import('../../excelWorkspace').ExcelWorkbookData;
    error?: string;
  }>;
  excelWorkspaceSave?: (payload: { workbook: import('../../excelWorkspace').ExcelWorkbookData }) => Promise<{
    success: boolean;
    data?: { filePath: string };
    error?: string;
  }>;
  excelWorkspaceSendCommandResult?: (
    result: import('../../excelWorkspace').ExcelAutomationResult
  ) => Promise<{ success: boolean; error?: string }>;
  onExcelWorkspaceCommand?: (
    callback: (cmd: import('../../excelWorkspace').ExcelAutomationCommand) => void
  ) => () => void;
  onExcelWorkspaceOpenFile?: (callback: (evt: import('../../excelWorkspace').ExcelOpenFileEvent) => void) => () => void;
  // Local Jarvis Voice & Adaptive Memory APIs
  voiceGetStatus?: () => Promise<
    import('../../voice/types').VoiceIpcResult<{
      whisper: import('../../voice/types').VoiceWhisperStatus;
      settings: import('../../voice/types').VoiceSettings;
    }>
  >;
  voiceGetSettings?: () => Promise<
    import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceSettings>
  >;
  voiceUpdateSettings?: (
    patch: Partial<import('../../voice/types').VoiceSettings>
  ) => Promise<import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceSettings>>;
  voiceWarmup?: (
    model?: string
  ) => Promise<import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceWhisperStatus>>;
  voiceSynthesizeEdge?: (
    request: import('../../voice/types').VoiceSynthesizeRequest
  ) => Promise<import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceSynthesizeResult>>;
  handyStreamStart?: (request: { sessionId: string }) => Promise<
    import('../../voice/types').VoiceIpcResult<{
      sessionId: string;
      model: string;
      modelPath: string;
      language: string;
      backend?: string;
    }>
  >;
  handyStreamChunk?: (request: {
    sessionId: string;
    seq: number;
    pcm: Float32Array | ArrayBuffer | number[];
  }) => Promise<import('../../voice/types').VoiceIpcResult<boolean>>;
  handyStreamFinalize?: (request: { sessionId: string }) => Promise<
    import('../../voice/types').VoiceIpcResult<{
      sessionId: string;
      text: string;
      model: string;
      backend?: string;
      durationMs: number;
    }>
  >;
  handyStreamCancel?: (request: { sessionId: string }) => Promise<import('../../voice/types').VoiceIpcResult<boolean>>;
  onHandyStreamEvent?: (
    callback: (event: {
      sessionId: string;
      type: 'ready' | 'partial' | 'final' | 'done' | 'error';
      text?: string;
      model?: string;
      code?: string;
      message?: string;
    }) => void
  ) => () => void;
  voiceListMemories?: (
    limit?: number
  ) => Promise<import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceMemoryEntry[]>>;
  voiceAddMemory?: (input: {
    category: import('../../voice/types').VoiceMemoryCategory;
    key?: string;
    content: string;
    confidence?: number;
  }) => Promise<import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceMemoryEntry>>;
  voiceDeleteMemory?: (id: string) => Promise<import('../../voice/types').VoiceIpcResult<boolean>>;
  voiceClearMemories?: () => Promise<import('../../voice/types').VoiceIpcResult<boolean>>;
  voiceLearnFromTurn?: (
    request: import('../../voice/types').VoiceLearnRequest
  ) => Promise<import('../../voice/types').VoiceIpcResult<import('../../voice/types').VoiceMemoryEntry[]>>;
  voiceBuildPromptContext?: (query: string) => Promise<import('../../voice/types').VoiceIpcResult<string>>;
  // 2027 LifeOS Sync, Routines, App Registry & Mentor APIs
  lifeOsGetState?: () => Promise<
    import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsStoreData>
  >;
  lifeOsGetSyncState?: () => Promise<
    import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsSyncState>
  >;
  lifeOsSetDriveConfig?: (params: {
    folderId?: string;
    accessToken?: string;
  }) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsSyncState>>;
  lifeOsSyncNow?: () => Promise<
    import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsSyncResult>
  >;
  lifeOsResolveConflict?: (params: {
    syncId: string;
    resolution: 'keep_local' | 'keep_remote';
  }) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsSyncConflict>>;
  lifeOsListApps?: () => Promise<
    import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsAppEntry[]>
  >;
  lifeOsRegisterApp?: (
    entry: import('../../lifeos/types').LifeOsAppEntry
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsAppEntry>>;
  lifeOsLaunchApp?: (
    request: import('../../lifeos/types').LifeOsAppLaunchRequest
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsAppLaunchResult>>;
  lifeOsUpsertHabit?: (
    habit: import('../../lifeos/types').LifeOsHabitDefinition
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsHabitDefinition>>;
  lifeOsLogHabit?: (input: {
    habitId: string;
    date?: string;
    completed: boolean;
    value?: number;
    unit?: string;
    notes?: string;
  }) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsHabitLog>>;
  lifeOsRecordMetric?: (
    snapshot: import('../../lifeos/types').LifeOsMetricSnapshot
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsMetricSnapshot>>;
  lifeOsGetMorningBriefing?: (
    date?: string
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsBriefing>>;
  lifeOsGetGoodNightRoutine?: (date?: string) => Promise<
    import('../../lifeos/types').LifeOsIpcResult<{
      briefing: import('../../lifeos/types').LifeOsBriefing;
      checkIns: import('../../lifeos/types').LifeOsRoutineCheckIn[];
    }>
  >;
  lifeOsSetDepartments?: (
    departments: import('../../lifeos/types').LifeOsDepartmentSummary[]
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsDepartmentSummary[]>>;
  lifeOsGetMentorSnapshot?: (
    date?: string
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsMentorSnapshot>>;
  lifeOsUpsertOkr?: (
    okr: import('../../lifeos/types').LifeOsOkr
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsOkr>>;
  lifeOsUpsertContentItem?: (
    item: import('../../lifeos/types').LifeOsContentItem
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsContentItem>>;
  lifeOsAddRoiEntry?: (
    entry: import('../../lifeos/types').LifeOsRoiEntry
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsRoiEntry>>;
  lifeOsGetRoiSummary?: () => Promise<
    import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/types').LifeOsRoiSummary>
  >;
  lifeOsGetCockpitState?: () => Promise<
    import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/lifeCockpitTypes').LifeCockpitState | null>
  >;
  lifeOsSaveCockpitState?: (
    state: import('../../lifeos/lifeCockpitTypes').LifeCockpitState
  ) => Promise<import('../../lifeos/types').LifeOsIpcResult<import('../../lifeos/lifeCockpitTypes').LifeCockpitState>>;
  assistantResolveForRuntime?: (
    input: import('../../team/assistantRuntimeResolver').ResolveRuntimeInput
  ) => Promise<
    | { success: true; data: import('../../team/assistantRuntimeResolver').ResolveRuntimeResult }
    | { success: false; error: string }
  >;
  assistantApplyDefaultCliToBuiltins?: (
    input: import('../../team/assistantRuntimeResolver').ApplyDefaultCliInput
  ) => Promise<
    | { success: true; data: import('../../team/assistantRuntimeResolver').ApplyDefaultCliResult }
    | { success: false; error: string }
  >;
  // 2027 Ecosystem SQLite Unified APIs
  ecosystemGetOverview?: (
    dateKey?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoOverviewSnapshot>>;
  ecosystemListHabits?: (
    includeInactive?: boolean
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHabit[]>>;
  ecosystemUpsertHabit?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHabit>>;
  ecosystemDeleteHabit?: (id: string) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemListHabitLogs?: (filter?: {
    habitId?: string;
    fromDate?: string;
    toDate?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHabitLog[]>>;
  ecosystemUpsertHabitLog?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHabitLog>>;
  ecosystemGetHealthDailyLog?: (
    dateKey: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHealthDailyLog | null>>;
  ecosystemListHealthDailyLogs?: (params?: {
    fromDate?: string;
    toDate?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHealthDailyLog[]>>;
  ecosystemUpsertHealthDailyLog?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoHealthDailyLog>>;
  ecosystemListWorkouts?: (params?: {
    fromDate?: string;
    toDate?: string;
    limit?: number;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoWorkout[]>>;
  ecosystemUpsertWorkout?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoWorkout>>;
  ecosystemGetStepsDaily?: (
    dateKey: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoStepsDaily | null>>;
  ecosystemListStepsDaily?: (params?: {
    fromDate?: string;
    toDate?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoStepsDaily[]>>;
  ecosystemUpsertStepsDaily?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoStepsDaily>>;
  ecosystemListSocialChannels?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSocialChannel[]>
  >;
  ecosystemUpsertSocialChannel?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSocialChannel>>;
  ecosystemListSocialMetrics?: (params?: {
    channelId?: string;
    windowDays?: number;
  }) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSocialMetricSnapshot[]>
  >;
  ecosystemUpsertSocialMetric?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSocialMetricSnapshot>>;
  ecosystemListContentItems?: (
    stage?: import('../../ecosystem/types').EcoContentStage
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoContentItem[]>>;
  ecosystemUpsertContentItem?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoContentItem>>;
  ecosystemListAppProducts?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoAppProduct[]>
  >;
  ecosystemUpsertAppProduct?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoAppProduct>>;
  ecosystemDeleteAppProduct?: (appIdOrId: string) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemListAppMetrics?: (
    productId: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoAppMetricSnapshot[]>>;
  ecosystemUpsertAppMetric?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoAppMetricSnapshot>>;
  ecosystemListAppLaunchChecks?: (
    productId: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoAppLaunchCheck[]>>;
  ecosystemUpsertAppLaunchCheck?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoAppLaunchCheck>>;
  ecosystemListFreelanceContacts?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoFreelanceContact[]>
  >;
  ecosystemUpsertFreelanceContact?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoFreelanceContact>>;
  ecosystemListFreelanceLeads?: (
    stage?: import('../../ecosystem/types').EcoFreelanceLeadStage
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoFreelanceLead[]>>;
  ecosystemUpsertFreelanceLead?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoFreelanceLead>>;
  ecosystemListFreelanceProposals?: (
    leadId?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoFreelanceProposal[]>>;
  ecosystemUpsertFreelanceProposal?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoFreelanceProposal>>;
  ecosystemListRoiEntries?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoRoiEntry[]>
  >;
  ecosystemAddRoiEntry?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoRoiEntry>>;
  ecosystemGetBudgets?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').OrgCostBudget[]>
  >;
  ecosystemUpsertBudget?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').OrgCostBudget>>;
  ecosystemGetDailySpendUsd?: () => Promise<import('../../ecosystem/types').EcoIpcResult<number>>;
  ecosystemListSheetBindings?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSheetSyncBinding[]>
  >;
  ecosystemUpsertSheetBinding?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSheetSyncBinding>>;
  ecosystemDeleteSheetBinding?: (id: string) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemListCompanionDevices?: (
    includeRevoked?: boolean
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoCompanionDevice[]>>;
  ecosystemUpsertCompanionDevice?: (
    input: unknown
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoCompanionDevice>>;
  ecosystemRevokeCompanionDevice?: (deviceId: string) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemListCompanionEvents?: (
    limit?: number
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoCompanionEvent[]>>;
  ecosystemListConnectorStates?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').ConnectorStatusSummary[]>
  >;
  ecosystemListJobQueue?: (params?: {
    status?: import('../../ecosystem/types').OrgJobQueueStatus;
    limit?: number;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').OrgJobQueueItem[]>>;
  ecosystemRunJobNow?: (params: {
    jobId?: string;
    sourceId?: string;
    name: string;
    directive: string;
    departmentId?: string | null;
    projectId?: string | null;
    teamId?: string | null;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').OrgJobQueueItem>>;
  ecosystemGetPauseAll?: () => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemSetPauseAll?: (paused: boolean) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemGetMorningBriefing?: (params?: {
    dateKey?: string;
    kind?: 'morning' | 'night';
  }) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').MorningBriefingSnapshot | null>
  >;
  ecosystemRefreshMorningBriefing?: (params?: {
    dateKey?: string;
    kind?: 'morning' | 'night';
    energyPct?: number | null;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').MorningBriefingSnapshot>>;
  ecosystemBuildMorningBriefing?: (params?: {
    dateKey?: string;
    kind?: 'morning' | 'night';
    energyPct?: number | null;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemSetMorningEnergy?: (params: {
    energyPercent: number;
    dateKey?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemCloseTheDay?: (
    input?: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemListMountainHabits?: (
    referenceDateKey?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem').MountainClimbHabitStatus[]>>;
  ecosystemLogHabitCompletion?: (
    input: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemRecordDailyCheckin?: (
    input: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetLifeHealthDashboard?: (
    referenceDateKey?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetWeeklyMentorLetter?: (
    referenceDateKey?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetSocialGrowthSummary?: (
    params?: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemSetChannelAutonomyPolicy?: (params: {
    channelId: string;
    policy: import('../../ecosystem/types').AutonomyPolicy;
    verifiedAccount?: boolean;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/types').EcoSocialChannel>>;
  ecosystemSyncLifeMetricsFiles?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<{
      scannedDirs: number;
      filesFound: number;
      channelsSynced: number;
      snapshotsUpserted: number;
      contentItemsUpserted: number;
      healthDaysSynced: number;
      workoutsUpserted: number;
      skipped: number;
      errors: Array<{ filePath: string; error: string }>;
      syncedAt: number;
    }>
  >;
  ecosystemGetAppDevSummaries?: (
    productId?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>[]>>;
  ecosystemRecordLaunchCheck?: (
    input: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemReadLocalGitRepoSummary?: (params: {
    repoPath: string;
    limit?: number;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetRoiAnalytics?: (
    params?: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetFreelancePipelineSummary?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>
  >;
  ecosystemDraftFreelanceProposal?: (
    input: Record<string, unknown>
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemMarkProposalCopied?: (
    proposalId: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemMarkProposalSubmittedByHuman?: (params: {
    proposalId: string;
    confirmedByHuman: boolean;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemListConnectorStatuses?: () => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemSyncGoogleSheetBinding?: (
    bindingId: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemPreviewSheetRows?: (params: {
    spreadsheetId: string;
    range?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemCreateSheetTemplate?: (params: {
    templateKind: 'workouts_v2' | 'habits_v1' | 'daily_activity_v1' | 'mobile_tasks_v1';
    folderId?: string | null;
    title?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetTailscaleHttpsStatus?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>
  >;
  ecosystemEnableTailscaleHttps?: (
    localPort?: number
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemDisableTailscaleHttps?: () => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemCreateQrPairingCode?: (params?: {
    scopes?: string[];
    deviceName?: string;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>>;
  ecosystemGetLiveSubsystemHealth?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<Record<string, unknown>>
  >;
  ecosystemListCostLedgerEntries?: (
    limit?: number
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Array<Record<string, unknown>>>>;
  ecosystemListCostRuns?: (
    limit?: number
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<Array<Record<string, unknown>>>>;
  costQuerySummary?: (
    query?: import('../../costs/types').CostSummaryQuery
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../costs/types').CostSummaryResult>>;
  costRecordUsage?: (payload: {
    entry: import('../../costs/types').UsageLedgerEntry;
    run?: Partial<import('../../costs/types').RunRecord>;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../costs/types').UsageLedgerEntry>>;
  ecosystemListOrgTasks?: (params?: {
    horizon?: 'today' | 'week' | 'month' | 'year_2027' | 'all';
    limit?: number;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<Array<Record<string, unknown>>>>;
  ecosystemGetEntityNameMaps?: () => Promise<
    import('../../ecosystem/types').EcoIpcResult<{
      departments: Record<string, string>;
      goals: Record<string, string>;
    }>
  >;
  ecosystemGetOnboardingState?: (
    legacyHint?: import('../../ecosystem/onboardingTypes').LegacyOnboardingHint | null
  ) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/onboardingTypes').OnboardingSnapshot>
  >;
  ecosystemSaveOnboardingState?: (
    patch: import('../../ecosystem/onboardingTypes').OnboardingStatePatch
  ) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/onboardingTypes').OnboardingSnapshot>
  >;
  ecosystemResetOnboardingState?: (
    options?: import('../../ecosystem/onboardingTypes').OnboardingResetOptions
  ) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/onboardingTypes').OnboardingSnapshot>
  >;
  ecosystemSaveConnectorCredential?: (
    input: import('../../ecosystem/onboardingTypes').SaveConnectorCredentialInput
  ) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/onboardingTypes').ConnectorCredentialSummary>
  >;
  ecosystemDeleteConnectorCredential?: (id: string) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemConnectGoogleWorkspace?: (
    input: import('../../ecosystem/onboardingTypes').ConnectGoogleWorkspaceInput
  ) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../ecosystem/onboardingTypes').ConnectGoogleWorkspaceResult>
  >;
  ecosystemGetDailyPersonalDigest?: (
    dateKey?: string
  ) => Promise<
    import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoDailyPersonalDigest | null>
  >;
  ecosystemRefreshDailyPersonalDigest?: (
    dateKey?: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoDailyPersonalDigest>>;
  ecosystemListConnectedAccounts?: (filter?: {
    domain?: import('../../triage/types').PersonalAccountDomain;
    channel?: import('../../triage/types').PersonalAccountChannel;
    enabledOnly?: boolean;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount[]>>;
  ecosystemListInboxEvents?: (filter?: {
    accountId?: string;
    channel?: import('../../triage/types').TriageChannel;
    dateKey?: string;
    category?: import('../../triage/types').TriageCategory;
    unreadOnly?: boolean;
    limit?: number;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoInboxEvent[]>>;
  ecosystemRecordInboxFeedback?: (params: {
    eventId: string;
    category: Exclude<import('../../triage/types').TriageCategory, 'pending'>;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<boolean>>;
  ecosystemSyncConnectedAccount?: (accountId: string) => Promise<
    import('../../ecosystem/types').EcoIpcResult<{
      accountId: string;
      ingestedCount: number;
      dedupedCount: number;
      sourceStatus: string;
      lastError: string | null;
    }>
  >;
  ecosystemSetConnectedAccountEnabled?: (params: {
    accountId: string;
    enabled: boolean;
  }) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount | null>>;
  ecosystemRemoveConnectedAccount?: (
    accountId: string
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<{ removed: boolean }>>;
  ecosystemConnectImapAccount?: (
    input: import('../../triage/types').ConnectImapAccountInput
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount>>;
  ecosystemConnectOutlookAccount?: (
    input?: import('../../triage/types').ConnectOutlookAccountInput
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount>>;
  ecosystemConnectFacebookPageAccount?: (
    input: import('../../triage/types').ConnectFacebookPageInput
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount>>;
  ecosystemConnectInstagramAccount?: (
    input: import('../../triage/types').ConnectInstagramAccountInput
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount>>;
  ecosystemConnectHealthAccount?: (
    input: import('../../triage/types').ConnectHealthAccountInput
  ) => Promise<import('../../ecosystem/types').EcoIpcResult<import('../../triage/types').EcoConnectedAccount>>;
  // In-app Social Browser hub (WhatsApp Web, Instagram, Facebook, Messenger)
  socialBrowserGetState?: () => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<
      import('../../socialBrowser/types').SocialBrowserStateSnapshot
    >
  >;
  socialBrowserAddAccount?: (
    input: import('../../socialBrowser/types').AddSocialAccountInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserRemoveAccount?: (payload: {
    accountId: string;
    clearSessionData?: boolean;
  }) => Promise<import('../../socialBrowser/types').SocialBrowserIpcResult<boolean>>;
  socialBrowserRenameAccount?: (
    input: import('../../socialBrowser/types').RenameSocialAccountInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserSetAccountMuted?: (
    input: import('../../socialBrowser/types').SetSocialAccountMutedInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserUpdateSettings?: (
    patch: Partial<import('../../socialBrowser/types').SocialBrowserSettings>
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<
      import('../../socialBrowser/types').SocialBrowserSettings
    >
  >;
  socialBrowserSelectAccount?: (
    accountId: string
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserReloadAccount?: (
    accountId: string
  ) => Promise<import('../../socialBrowser/types').SocialBrowserIpcResult<boolean>>;
  socialBrowserNavigateAccount?: (
    input: import('../../socialBrowser/types').NavigateSocialAccountInput
  ) => Promise<import('../../socialBrowser/types').SocialBrowserIpcResult<boolean>>;
  socialBrowserSetBounds?: (
    bounds: import('../../socialBrowser/types').SocialBrowserBounds
  ) => Promise<import('../../socialBrowser/types').SocialBrowserIpcResult<boolean>>;
  socialBrowserSetVisible?: (
    visible: boolean
  ) => Promise<import('../../socialBrowser/types').SocialBrowserIpcResult<boolean>>;
  socialBrowserPrefillDraft?: (
    request: import('../../socialBrowser/types').SocialDraftPrefillRequest
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<
      import('../../socialBrowser/types').SocialDraftPrefillResult
    >
  >;
  socialBrowserRecordConsent?: (
    input: import('../../socialBrowser/types').RecordBanRiskConsentInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserUpdateSendPolicy?: (
    input: import('../../socialBrowser/types').UpdateSocialSendPolicyInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserSetSendKillSwitch?: (
    input: import('../../socialBrowser/types').SetSocialSendKillSwitchInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<import('../../socialBrowser/types').SocialAccount>
  >;
  socialBrowserExecuteApprovedSend?: (
    request: import('../../socialBrowser/types').SocialApprovedSendRequest
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<
      import('../../socialBrowser/types').SocialApprovedSendResult
    >
  >;
  socialBrowserTryAutoStockReply?: (
    input: import('../../socialBrowser/types').SocialAutoStockReplyInput
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<
      import('../../socialBrowser/types').SocialApprovedSendResult
    >
  >;
  socialBrowserGetAuditLog?: (
    limit?: number
  ) => Promise<
    import('../../socialBrowser/types').SocialBrowserIpcResult<
      import('../../socialBrowser/types').SocialTriageAuditEntry[]
    >
  >;
  onSocialBrowserStateChanged?: (
    callback: (snapshot: import('../../socialBrowser/types').SocialBrowserStateSnapshot) => void
  ) => () => void;
  onSocialBrowserNotificationCaptured?: (
    callback: (event: import('../../socialBrowser/types').CapturedSocialNotification) => void
  ) => () => void;
  onSocialBrowserChallengeDetected?: (
    callback: (payload: {
      accountId: string;
      label: string;
      challenge: import('../../socialBrowser/types').SocialChallengeDetection;
    }) => void
  ) => () => void;
  // Phase 4: Triage approval queue, reply drafting, kill switches & audit log
  triageListOutbox?: (
    filter?: import('../../triage/ipcContract').TriageListOutboxFilter
  ) => Promise<
    import('../../triage/ipcContract').TriageIpcResult<import('../../triage/ipcContract').TriageApprovalQueueItem[]>
  >;
  triageDraftReply?: (
    req: import('../../triage/ipcContract').TriageDraftRequest
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<Record<string, unknown>>>;
  triageApproveOutbox?: (
    req: import('../../triage/ipcContract').TriageApproveRequest
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<Record<string, unknown>>>;
  triageEditAndApproveOutbox?: (
    req: import('../../triage/ipcContract').TriageEditAndApproveRequest
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<Record<string, unknown>>>;
  triageRejectOutbox?: (
    req: import('../../triage/ipcContract').TriageRejectRequest
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<Record<string, unknown>>>;
  triageCancelOutboxInGrace?: (
    outboxId: string
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<Record<string, unknown>>>;
  triageDispatchOutbox?: (
    outboxId: string
  ) => Promise<
    import('../../triage/ipcContract').TriageIpcResult<import('../../triage/ipcContract').TriageDispatchResult>
  >;
  triageGetKillSwitchState?: () => Promise<
    import('../../triage/ipcContract').TriageIpcResult<import('../../triage/ipcContract').TriageKillSwitchSnapshot>
  >;
  triageSetAutoReplyKillSwitch?: (
    input: import('../../triage/ipcContract').TriageSetAutoReplyKillSwitchInput
  ) => Promise<
    import('../../triage/ipcContract').TriageIpcResult<import('../../triage/ipcContract').TriageKillSwitchSnapshot>
  >;
  triageSetAccountAutonomy?: (
    input: import('../../triage/ipcContract').TriageSetAccountAutonomyInput
  ) => Promise<
    import('../../triage/ipcContract').TriageIpcResult<import('../../triage/ipcContract').TriageKillSwitchSnapshot>
  >;
  triageListPolicyRules?: (
    filter?: import('../../triage/ipcContract').TriagePolicyRuleFilter
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<import('../../triage/types').TriagePolicyRule[]>>;
  triageUpsertPolicyRule?: (
    input: import('../../triage/ipcContract').TriageUpsertPolicyRuleInput
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<import('../../triage/types').TriagePolicyRule>>;
  triageListAuditLog?: (
    filter?: import('../../triage/ipcContract').TriageListAuditFilter
  ) => Promise<import('../../triage/ipcContract').TriageIpcResult<import('../../triage/types').TriageAuditRecord[]>>;
  triageCreateBrowserApproval?: (
    req: import('../../triage/ipcContract').TriageCreateBrowserApprovalRequest
  ) => Promise<
    import('../../triage/ipcContract').TriageIpcResult<
      import('../../triage/ipcContract').TriageCreateBrowserApprovalResult
    >
  >;
  onTriageOutboxChanged?: (
    callback: (payload: import('../../triage/ipcContract').TriageOutboxChangedPayload) => void
  ) => () => void;
  // Pop-out Organization Card Windows
  orgCardWindowOpen?: (
    input: import('../../lifeos/orgCardWindowTypes').OpenOrgCardWindowInput
  ) => Promise<
    import('../../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../../lifeos/orgCardWindowTypes').OrgCardWindowInfo
    >
  >;
  orgCardWindowAction?: (params: {
    cardKey: string;
    action: import('../../lifeos/orgCardWindowTypes').OrgCardWindowAction;
  }) => Promise<
    import('../../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../../lifeos/orgCardWindowTypes').OrgCardWindowInfo | null
    >
  >;
  orgCardWindowList?: () => Promise<
    import('../../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../../lifeos/orgCardWindowTypes').OrgCardWindowInfo[]
    >
  >;
  orgCardWindowGet?: (
    cardKey: string
  ) => Promise<
    import('../../lifeos/orgCardWindowTypes').OrgCardWindowIpcResult<
      import('../../lifeos/orgCardWindowTypes').OrgCardWindowInfo | null
    >
  >;
  onOrgCardWindowStateChanged?: (
    callback: (payload: import('../../lifeos/orgCardWindowTypes').OrgCardWindowStateEvent) => void
  ) => () => void;
  onOrgCardWindowDockNavigate?: (
    callback: (payload: import('../../lifeos/orgCardWindowTypes').OrgCardWindowDockNavigatePayload) => void
  ) => () => void;
}

export type BackendStartupFailureReason =
  | 'backend_incompatible_runtime'
  | 'backend_incomplete_installation'
  | 'backend_package_architecture_mismatch'
  | 'backend_data_migration_failed'
  // The local database was created by a newer AionUi version (downgrade).
  // The data is intact; the fix is updating AionUi, not reinstalling or
  // inspecting migrations (Sentry ELECTRON-31Z).
  | 'backend_database_newer_than_app'
  | 'backend_local_data_repair_failed'
  | 'backend_recoverable_database_corruption'
  | 'backend_transient_concurrent_startup'
  | 'backend_startup_directory_unavailable'
  // Backend process spawned and was observed listening but /health did not pass
  // within the timeout, while the process stayed alive (kept pending). Recoverable
  // "slow startup" — must NOT be surfaced as an "incomplete installation".
  | 'backend_startup_pending_slow'
  // Backend process spawned and was observed listening but then exited before
  // becoming ready (either within the health window or after the pending timeout).
  // Honest startup failure — surfaced without reinstall/antivirus guidance.
  | 'backend_startup_exited'
  // Backend process spawned but never reported its listening port within the
  // port-report window (stage `listen_timeout`). The process has been killed,
  // so this is a fatal-but-honest "startup timed out" — never an "incomplete
  // installation" (Sentry 136646113).
  | 'backend_startup_port_report_timeout'
  | 'backend_startup_failed';

export type BackendIncompleteInstallationKind = 'missing_backend_binary' | 'missing_directory_resources';
export type BackendLocalDataIssueKind = 'agent_metadata_invalid_utf8' | 'assistant_storage_bootstrap_failed';
export type BackendStartupDirectoryIssueKind = 'missing_or_unavailable_directory' | 'permission_denied';

export interface BackendStartupFailureInfo {
  incompleteInstallationKind?: BackendIncompleteInstallationKind;
  localDataIssueKind?: BackendLocalDataIssueKind;
  startupDirectoryIssueKind?: BackendStartupDirectoryIssueKind;
  missingBackendBinary?: boolean;
  missingBundledAioncoreDir?: boolean;
  missingHubDir?: boolean;
  missingPetStatesDir?: boolean;
  missingPwaDir?: boolean;
  reason: BackendStartupFailureReason;
  backendBoundaryCode?: string;
  backendBoundaryStage?: string;
  runtime?: 'glibc';
  requiredVersions?: string[];
  missingResources?: string[];
  missingRuntimeDir?: boolean;
  packageArch?: string;
  deviceArch?: string;
  expectedDownloadArch?: string;
  isRosettaTranslated?: boolean;
  /** Currently installed AionUi version, stamped by the main process when a
   * startup failure is recorded. Lets dialogs reference the user's version
   * (e.g. the downgrade dialog: "data needs something newer than vX.Y.Z"). */
  appVersion?: string;
  orgRunDirective?: (params: {
    fromNodeId: string;
    toNodeId: string;
    directive: string;
    depth: number;
    projectId?: string;
    departmentId?: string;
    teamId?: string;
    priority?: 'low' | 'normal' | 'high' | 'urgent';
    assistantId?: string;
    assistantModel?: { modelId: string; providerId?: string };
    assistantThoughtLevel?: string;
    idempotencyKey: string;
  }) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  orgResumeRun?: (params: { runId: string }) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  orgRecoverRuns?: () => Promise<{ ok: boolean; data?: { interrupted: number; resumed: number }; error?: string }>;
  orgGetRunState?: (params?: { runId?: string }) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  orgExportLocalStorage?: (params: { bundle: unknown }) => Promise<{ ok: boolean; error?: string }>;
  onOrgEvent?: (callback: (event: unknown) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridgeAPI;
    __initialLanguage?: string | null;
    __aionuiE2ETest?: boolean;
    __backendStartupFailed?: boolean;
    __backendStartupFailure?: BackendStartupFailureInfo | null;
    __backendStartupBridge?: {
      getState: () => BackendStartupFailureInfo | null;
      subscribe: (callback: (state: BackendStartupFailureInfo | null) => void) => () => void;
    };
    __installationIntegrityReportCount?: number;
    __lastInstallationIntegrityReportMessage?: string;
  }
}

export type OrgDepartmentFolderRequest = {
  folder: string;
  source?: string;
  sharedFolders?: string[];
  moveId?: string;
};

export type OrgDepartmentFolderResult =
  | { success: true; folder: string; moved: boolean; recoveryFolder?: string }
  | { success: false; error?: string; cancelled?: boolean };
