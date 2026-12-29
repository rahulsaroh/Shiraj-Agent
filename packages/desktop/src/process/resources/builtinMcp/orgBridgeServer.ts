/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import { getDataPath } from '@process/utils';
import { assertWithinScope } from '@process/services/org/pathGuard';
import { getMasterRoot, resolveEffectiveScope } from '@process/services/org/orgScope';
import { scanFolderCompact } from '@process/services/org/scanFolder';
import {
  executeGetTeamCapacity,
  executeUpdateTeamConfig,
  type GetTeamCapacityArgs,
  type UpdateTeamConfigArgs,
} from '@process/services/org/teamConfigTool';
import {
  cloneGitHubSkillSource,
  cleanupGitHubSkillSource,
  parseGitHubSkillUrl,
} from '@process/services/org/githubSkillImport';
import { knowledgeRepoService } from '@process/services/knowledgeRepo/knowledgeRepoService';
import { findTrustedKnowledgeRepo } from '@process/services/knowledgeRepo/knowledgeRepoRouting';
import type { KnowledgeRepo } from '@/common/types/knowledgeRepo';
import {
  executeListDir,
  executeReadFile,
  executeWriteFile,
  executeRunShell,
  setOrgBashApprovalBroker,
  type OrgCtx,
  type ApprovalRequest,
} from '@process/services/org/orgExecution';
import { normalizeApprovalPolicy } from '@process/services/org/orgApprovalPolicy';
import { readAutoApproveMode } from '@process/services/org/orgStorageService';
import { readOrgDirectory } from '@process/services/org/orgDirectory';
import { bridge } from '@/common/platform/bridge';
import { orgMobilePushService } from '@process/services/org/orgMobilePush';
import { mainTokenOptimizer } from '@process/backend/tokenOptimization';

const EXECUTION_TOOLS = new Set(['list_dir', 'read_file', 'write_file', 'run_shell']);

const TOOL_REQUIRED_ROLE: Record<string, string> = {
  create_department: 'Root CEO',
  delete_department: 'Root CEO',
  move_department: 'Root CEO',
  merge_departments: 'Root CEO',
  transfer_project: 'Root CEO',
  transfer_team: 'Root CEO',
  propose_structure: 'Root CEO',
  delete_project: 'Root CEO or Department Head',
  scan_folder: 'Department Head or Team Lead',
  hire_member: 'Department Head or Team Lead',
  hire_into_team: 'Department Head or Team Lead',
  coach_member: 'Department Head or Team Lead',
  rule_history: 'Department Head or Team Lead',
  create_team: 'Root CEO, Department Head, or Team Lead',
  delete_member: 'Root CEO, Department Head, or Team Lead',
  remove_member: 'Root CEO, Department Head, Team Lead, or Project Head',
  remove_members_from_department_projects: 'Root CEO, Department Head, or Team Lead',
};

export type OrgRole = 'ceo' | 'department_head' | 'team_lead' | 'project_head';

export interface OrgToolExecutionRequest {
  tool: string;
  args: Record<string, unknown>;
  role?: OrgRole;
  agentId?: string;
  deptId?: string;
  teamId?: string;
  projectId?: string;
  deptWorkspacePath?: string;
  /** Durable main-process run id owning this session (runaway counters, nested dispatch depth). */
  runId?: string;
  /** Owning directive id; nested assign_task records it as the parent link. */
  directiveId?: string;
  depth?: number;
  /** Immutable worker identity; only bounded worker spawns set it. */
  workerProfile?: 'coordinator' | 'worker';
  /** Project folder jail root for execution tools (defaults to deptWorkspacePath). */
  projectFolder?: string;
  /** Per-project approval policy for execution tools. */
  approvalPolicy?: string;
}

export interface OrgToolExecutionResponse {
  success: boolean;
  result?: unknown;
  error?: string;
}

type ToolExecutor = (
  tool: string,
  args: Record<string, unknown>,
  meta: {
    agentId?: string;
    role?: OrgRole;
    deptId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
    workerProfile?: 'coordinator' | 'worker';
  }
) => Promise<unknown>;

type LiveStepListener = (data: { step: string; tool?: string; args?: unknown }) => void;

let bridgeServer: http.Server | null = null;
let bridgePort: number | null = null;
let bridgeToken: string | null = null;

function getOrgBridgeDiscoveryPath(): string {
  const override = process.env.AIONUI_ORG_BRIDGE_DISCOVERY_FILE;
  if (override) return override;
  try {
    return path.join(getDataPath(), 'org-bridge.json');
  } catch {
    return path.join(os.tmpdir(), 'aionui-org-bridge.json');
  }
}

function writeOrgBridgeDiscovery(port: number, token: string): void {
  try {
    const filePath = getOrgBridgeDiscoveryPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ port, token, pid: process.pid }), { mode: 0o600 });
  } catch {
    // Non-fatal: env vars remain the primary discovery mechanism
  }
}

function removeOrgBridgeDiscovery(): void {
  try {
    const filePath = getOrgBridgeDiscoveryPath();
    if (!fs.existsSync(filePath)) return;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as { pid?: number };
    if (raw.pid === process.pid) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

let customToolExecutor: ToolExecutor | null = null;
const liveStepListeners = new Set<LiveStepListener>();

// Map for tracking pending IPC calls to renderer
const pendingCalls = new Map<
  string,
  {
    resolve: (val: OrgToolExecutionResponse) => void;
    reject: (err: Error) => void;
  }
>();

let ipcRegistered = false;

// Pending approval requests awaiting a decision (org:approval-decision).
// senderId is the Electron webContents id for desktop decisions, or null when
// the request was issued with no desktop window (remote/mobile-only flow).
const pendingApprovals = new Map<
  string,
  { senderId: number | null; finish: (decision: 'allow' | 'allow_always' | 'deny') => void }
>();

function normalizeApprovalDecision(raw: unknown): 'allow' | 'allow_always' | 'deny' | null {
  if (raw === 'allow' || raw === 'allow_always' || raw === 'deny') return raw;
  return null;
}

/**
 * Resolve a pending approval from a remote (WebUI/mobile WebSocket) decision.
 * Only authenticated WebSocket clients reach the bridge emitter, so — like the
 * WebUI itself — the decision is trusted once the requestId matches a pending,
 * unexpired request. Invalid decisions and unknown/expired ids are ignored.
 * Returns true when a pending request was resolved.
 */
export function resolvePendingOrgApproval(requestId: unknown, decisionRaw: unknown): boolean {
  if (typeof requestId !== 'string' || !requestId) return false;
  const decision = normalizeApprovalDecision(decisionRaw);
  if (!decision) return false;
  const pending = pendingApprovals.get(requestId);
  if (!pending) return false;
  pending.finish(decision);
  return true;
}

/**
 * Approval broker for process-side shell/file execution. Forwards the request to
 * the desktop renderer (blocking approval card) AND to WebUI/mobile clients via
 * the bridge emitter, then resolves with whoever decides first. Fails closed
 * (deny) on timeout. With no desktop window the request still goes to remote
 * clients and the Expo push service, so approvals work headless/backgrounded.
 */
async function rendererApprovalBroker(req: ApprovalRequest): Promise<'allow' | 'allow_always' | 'deny'> {
  const mode = await readAutoApproveMode();
  if (mode === 'yolo' || mode === 'all') return 'allow';

  ensureIpcRegistered();
  let targetWindow: BrowserWindow | null = null;
  try {
    targetWindow = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
  } catch {
    targetWindow = null;
  }
  const sender =
    targetWindow && !targetWindow.isDestroyed() && !targetWindow.webContents.isDestroyed()
      ? targetWindow.webContents
      : null;

  const requestId = crypto.randomUUID();
  const timeoutMs = 120000;
  const expiresAt = Date.now() + timeoutMs;
  return new Promise<'allow' | 'allow_always' | 'deny'>((resolve) => {
    const finish = (decision: 'allow' | 'allow_always' | 'deny') => {
      if (!pendingApprovals.has(requestId)) return;
      pendingApprovals.delete(requestId);
      clearTimeout(timer);
      sender?.removeListener('destroyed', onDestroyed);
      resolve(decision);
    };
    const onDestroyed = () => finish('deny');
    const timer = setTimeout(() => finish('deny'), timeoutMs);

    pendingApprovals.set(requestId, { senderId: sender?.id ?? null, finish });
    if (sender) {
      sender.once('destroyed', onDestroyed);
      try {
        sender.send('org:approval-request', { requestId, expiresAt, ...req });
      } catch {
        // Fall through: remote clients may still decide.
      }
    }
    // Relay to WebUI/mobile WebSocket clients (adapter broadcasts to both
    // Electron windows and WS clients; Electron renderer dedupes by preferring
    // the preload channel, so this is a no-op duplicate there).
    try {
      bridge.emit('org:approval-request', { requestId, expiresAt, ...req });
    } catch {
      // Remote relay is best-effort; desktop decision path is unaffected.
    }
    void orgMobilePushService.notifyApprovalRequest({
      projectId: req.projectId,
      kind: req.kind,
      reason: req.reason,
      requestId,
    });
  });
}

setOrgBashApprovalBroker(rendererApprovalBroker);

function ensureIpcRegistered(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;

  try {
    ipcMain.on(
      'org:execute-tool-response',
      (_event, payload: { callId: string; success: boolean; result?: unknown; error?: string }) => {
        const pending = pendingCalls.get(payload.callId);
        if (pending) {
          pendingCalls.delete(payload.callId);
          pending.resolve({
            success: payload.success,
            result: payload.result,
            error: payload.error,
          });
        }
      }
    );

    ipcMain.on(
      'org:approval-decision',
      (event, payload: { requestId: string; decision: 'allow' | 'allow_always' | 'deny' }) => {
        const pending = pendingApprovals.get(payload?.requestId);
        if (pending?.senderId === event.sender.id) {
          const decision =
            payload.decision === 'allow_always' ? 'allow_always' : payload.decision === 'allow' ? 'allow' : 'deny';
          pending.finish(decision);
        }
      }
    );

    // Remote (WebUI/mobile) decisions arrive as direct bridge emitter events
    // from authenticated WebSocket clients — same single-use requestId flow.
    bridge.on('org:approval-decision', (payload: unknown) => {
      const p = payload as { requestId?: unknown; decision?: unknown } | null;
      if (p && typeof p === 'object') {
        resolvePendingOrgApproval(p.requestId, p.decision);
      }
    });
  } catch {
    // ipcMain might not be available in non-electron test environments
  }
}

export function setOrgToolExecutor(executor: ToolExecutor | null): void {
  customToolExecutor = executor;
}

export function onOrgLiveStep(listener: LiveStepListener): () => void {
  liveStepListeners.add(listener);
  return () => {
    liveStepListeners.delete(listener);
  };
}

export function broadcastOrgLiveStep(data: { step: string; tool?: string; args?: unknown }): void {
  for (const listener of liveStepListeners) {
    try {
      listener(data);
    } catch (err) {
      console.error('[OrgBridgeServer] Error in live step listener:', err);
    }
  }

  // Also broadcast to renderer via Electron IPC if available
  try {
    const windows = BrowserWindow.getAllWindows();
    for (const win of windows) {
      if (!win.isDestroyed()) {
        win.webContents.send('org:live-step', data);
      }
    }
  } catch {}
}

async function forwardToolToRenderer(
  tool: string,
  args: Record<string, unknown>,
  meta: {
    agentId?: string;
    role?: OrgRole;
    deptId?: string;
    teamId?: string;
    projectId?: string;
    deptWorkspacePath?: string;
    runId?: string;
    depth?: number;
    workerProfile?: 'coordinator' | 'worker';
  }
): Promise<OrgToolExecutionResponse> {
  // If custom or in-memory executor is set (e.g. tests or direct bridge), use it
  if (customToolExecutor) {
    try {
      const res = await customToolExecutor(tool, args, meta);
      const result = res as { success?: boolean; error?: string; result?: unknown } | null | undefined;
      if (result && typeof result === 'object' && 'success' in result && result.success === false) {
        return {
          success: false,
          error: result.error || 'Tool execution failed.',
          result: res,
        };
      }
      return { success: true, result: res };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Phase R2: org-state tools execute in the main process against SQLite.
  // The renderer is a read model and never executes tool logic.
  try {
    const { executeOrgStateTool } = await import('@process/services/org/orgStateToolExecutor');
    const result = await executeOrgStateTool(tool, args, meta);
    const resultObj = result as { success?: boolean; error?: string } | null | undefined;
    if (resultObj && typeof resultObj === 'object' && resultObj.success === false) {
      return { success: false, error: resultObj.error || 'Tool execution failed.', result };
    }
    return { success: true, result };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const MAX_RULE_PREVIEW_CHARS = 4000;
const MAX_TOTAL_RULE_PREVIEW_CHARS = 12000;

function buildKnowledgeManifestSummary(repo: KnowledgeRepo) {
  let remainingChars = MAX_TOTAL_RULE_PREVIEW_CHARS;
  const alwaysOnRules = (repo.manifest?.alwaysOnRules || []).map((rule) => {
    const budget = Math.min(MAX_RULE_PREVIEW_CHARS, Math.max(0, remainingChars));
    const contentPreview =
      budget > 0
        ? rule.content.length > budget
          ? `${rule.content.slice(0, budget)}\n...[truncated]`
          : rule.content
        : '';
    remainingChars = Math.max(0, remainingChars - contentPreview.length);
    return {
      name: rule.name,
      relativePath: rule.relativePath,
      sizeBytes: rule.sizeBytes,
      contentPreview,
    };
  });

  return {
    alwaysOnRules,
    onDemandSkills: (repo.manifest?.onDemandSkills || []).map((s) => ({
      name: s.name,
      description: s.description,
      relativePath: s.relativePath,
      category: s.category,
    })),
    setupFiles: (repo.manifest?.setupFiles || []).map((f) => ({
      relativePath: f.relativePath,
      type: f.type,
      requiredBinaries: f.requiredBinaries,
    })),
    envExampleVars: repo.manifest?.envExampleVars || [],
    repoMap: repo.manifest?.repoMap,
    summary: repo.manifest?.summary,
  };
}

type ResolvedKnowledgeTargets = {
  members: Array<{ id: string; name: string; memberKey: string }>;
  project: { id: string; name: string; memberKey: string; workspacePath?: string } | null;
  memberKeys: string[];
};

type ResolveTargetsResult = { ok: true; targets: ResolvedKnowledgeTargets } | { ok: false; error: string };

async function resolveKnowledgeTargetsForBridge(
  args: Record<string, unknown>,
  meta: { agentId?: string; role?: OrgRole; deptId?: string; projectId?: string; deptWorkspacePath?: string }
): Promise<ResolveTargetsResult> {
  const memberIds = [
    ...(args.memberId ? [String(args.memberId).trim()] : []),
    ...(Array.isArray(args.memberIds) ? args.memberIds.map((id) => String(id).trim()) : []),
  ].filter(Boolean);
  const projectRef = args.projectId ? String(args.projectId).trim() : '';

  if (memberIds.length === 0 && !projectRef) {
    return { ok: true, targets: { members: [], project: null, memberKeys: [] } };
  }

  const resolved = await forwardToolToRenderer(
    'resolve_knowledge_targets',
    { memberIds, projectId: projectRef || undefined },
    meta
  );

  if (!resolved.success) {
    return { ok: false, error: resolved.error || 'Failed to resolve target teammates or project.' };
  }

  // Allow test customToolExecutor stubs that return null/undefined for unknown tools
  const data = resolved.result as
    | {
        members?: Array<{ id: string; name: string; memberKey: string }>;
        project?: { id: string; name: string; memberKey: string; workspacePath?: string } | null;
      }
    | null
    | undefined;

  if (!data) {
    const fallbackMembers = memberIds.map((id) => ({ id, name: id, memberKey: `org:${id}` }));
    const fallbackProject = projectRef
      ? { id: projectRef, name: projectRef, memberKey: `project:${projectRef}` }
      : null;
    const memberKeys = [
      ...fallbackMembers.map((m) => m.memberKey),
      ...(fallbackProject ? [fallbackProject.memberKey] : []),
    ];
    return {
      ok: true,
      targets: { members: fallbackMembers, project: fallbackProject, memberKeys },
    };
  }

  const members = Array.isArray(data.members) ? data.members : [];
  const project = data.project || null;
  const memberKeys = Array.from(new Set([...members.map((m) => m.memberKey), ...(project ? [project.memberKey] : [])]));

  return { ok: true, targets: { members, project, memberKeys } };
}

function handleListKnowledgeRepos(): OrgToolExecutionResponse {
  const trusted = knowledgeRepoService.listRepos().filter((repo) => repo.trustStatus === 'trusted');
  return {
    success: true,
    result: {
      count: trusted.length,
      repos: trusted.map((repo) => buildKnowledgeManifestSummary(repo)),
    },
  };
}

async function handleLoadKnowledgeRepo(
  args: Record<string, unknown>,
  meta: { agentId?: string; role?: OrgRole; deptId?: string; projectId?: string; deptWorkspacePath?: string }
): Promise<OrgToolExecutionResponse> {
  const repoQuery = args.repoQuery ? String(args.repoQuery).trim() : '';
  if (!repoQuery) {
    return { success: false, error: 'load_knowledge_repo requires "repoQuery" (name, alias, or repoId).' };
  }

  const allRepos = knowledgeRepoService.listRepos();
  const repo = findTrustedKnowledgeRepo(repoQuery, allRepos);
  if (!repo) {
    const available = allRepos.filter((r) => r.trustStatus === 'trusted').map((r) => r.name);
    const availableText = available.length
      ? `Trusted repos available: ${available.join(', ')}.`
      : 'No trusted knowledge repositories are currently registered.';
    return {
      success: false,
      error: `No trusted Knowledge Repository matched "${repoQuery}". ${availableText} (Use attach_github_knowledge to clone and trust a new GitHub repo.)`,
    };
  }

  broadcastOrgLiveStep({
    step: `Loading Knowledge Repository on demand: ${repo.name}`,
    tool: 'load_knowledge_repo',
    args,
  });

  const memberKey = meta.agentId ? `org:${meta.agentId}` : 'org:dynamic';
  const effective = await knowledgeRepoService.buildEffectiveInstructions({
    memberKey,
    memberName: meta.role || 'Agent',
    repoIds: [repo.id],
  });

  let loadedSkill: { name: string; relativePath: string; content: string } | undefined;
  const skillName = args.skillName ? String(args.skillName).trim() : '';
  if (skillName && repo.manifest?.onDemandSkills?.length) {
    const needle = skillName.toLowerCase();
    const skill = repo.manifest.onDemandSkills.find(
      (s) =>
        s.name.toLowerCase() === needle ||
        s.id.toLowerCase() === needle ||
        s.relativePath.toLowerCase() === needle ||
        s.name.toLowerCase().includes(needle)
    );
    if (skill && repo.cachePath) {
      const resolvedBase = path.resolve(repo.cachePath);
      const candidatePath = path.resolve(resolvedBase, skill.relativePath);
      if (candidatePath.startsWith(resolvedBase + path.sep) && fs.existsSync(candidatePath)) {
        const content = fs.readFileSync(candidatePath, 'utf-8');
        loadedSkill = {
          name: skill.name,
          relativePath: skill.relativePath,
          content: content.slice(0, 24000),
        };
      }
    }
  }

  return {
    success: true,
    result: {
      repo: buildKnowledgeManifestSummary(repo),
      instructions: effective.instructions,
      ...(loadedSkill ? { loadedSkill } : {}),
    },
  };
}

async function handleImportGitHubSkills(
  args: Record<string, unknown>,
  meta: { agentId?: string; role?: OrgRole; deptId?: string; projectId?: string; deptWorkspacePath?: string }
): Promise<OrgToolExecutionResponse> {
  if (args.localSkillPath) {
    broadcastOrgLiveStep({ step: `Importing skills from ${args.localSkillPath}`, tool: 'import_github_skills', args });
    return await forwardToolToRenderer('import_github_skills', args, meta);
  }

  const repoUrl = args.repoUrl ? String(args.repoUrl).trim() : '';
  if (!repoUrl) {
    return { success: false, error: 'import_github_skills requires "repoUrl".' };
  }

  broadcastOrgLiveStep({ step: `Cloning GitHub skills from ${repoUrl}`, tool: 'import_github_skills', args });
  const cloned = await cloneGitHubSkillSource(repoUrl, {
    branch: args.branch ? String(args.branch) : undefined,
    subpath: args.subpath ? String(args.subpath) : undefined,
  });

  try {
    return await forwardToolToRenderer(
      'import_github_skills',
      {
        ...args,
        repoUrl: cloned.source.repoUrl,
        localSkillPath: cloned.skillPath,
      },
      meta
    );
  } finally {
    await cleanupGitHubSkillSource(cloned.tempRoot);
  }
}

async function handleAttachGitHubKnowledge(
  args: Record<string, unknown>,
  meta: { agentId?: string; role?: OrgRole; deptId?: string; projectId?: string; deptWorkspacePath?: string }
): Promise<OrgToolExecutionResponse> {
  const repoUrlInput = args.repoUrl ? String(args.repoUrl).trim() : '';
  const repoIdInput = args.repoId ? String(args.repoId).trim() : '';
  if (!repoUrlInput && !repoIdInput) {
    return { success: false, error: 'attach_github_knowledge requires either "repoUrl" or "repoId".' };
  }

  const targetRes = await resolveKnowledgeTargetsForBridge(args, meta);
  if (targetRes.ok === false) {
    return { success: false, error: targetRes.error };
  }
  const { members, project, memberKeys } = targetRes.targets;

  let repo: KnowledgeRepo;
  if (repoUrlInput) {
    const parsed = parseGitHubSkillUrl(repoUrlInput);
    const effectiveBranch = args.branch ? String(args.branch).trim() : parsed.branch;
    const effectiveSubpath = args.subpath ? String(args.subpath).trim() : parsed.subpath;
    const repoName =
      (args.name ? String(args.name).trim() : '') ||
      (effectiveSubpath ? `${parsed.repo}/${path.posix.basename(effectiveSubpath)}` : `${parsed.owner}/${parsed.repo}`);

    broadcastOrgLiveStep({
      step: `Downloading & trusting GitHub knowledge repo: ${repoName}`,
      tool: 'attach_github_knowledge',
      args,
    });

    repo = await knowledgeRepoService.attachGitHubRepo({
      name: repoName,
      gitUrl: parsed.repoUrl,
      ref: effectiveBranch,
      subpath: effectiveSubpath,
      workspacePath: project?.workspacePath || meta.deptWorkspacePath,
      memberKeys,
      whenToUseHint: args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined,
    });
  } else {
    broadcastOrgLiveStep({
      step: `Attaching trusted knowledge repo: ${repoIdInput}`,
      tool: 'attach_github_knowledge',
      args,
    });

    repo = await knowledgeRepoService.assignExistingRepo({
      repoId: repoIdInput,
      memberKeys,
      whenToUseHint: args.whenToUseHint ? String(args.whenToUseHint).trim() : undefined,
      workspacePath: project?.workspacePath || meta.deptWorkspacePath,
    });
  }

  let importedSkills: unknown = null;
  if (args.importSkills === true && repo.cachePath && (repo.manifest?.onDemandSkills?.length || 0) > 0) {
    const skillSourcePath = repo.subpath ? path.resolve(repo.cachePath, repo.subpath) : repo.cachePath;
    const importRes = await forwardToolToRenderer(
      'import_github_skills',
      {
        localSkillPath: skillSourcePath,
        repoUrl: repo.gitUrl,
        memberId: members[0]?.id,
        memberIds: members.map((m) => m.id),
      },
      meta
    );
    if (importRes.success) {
      importedSkills = importRes.result;
    }
  }

  return {
    success: true,
    result: {
      repo: {
        id: repo.id,
        name: repo.name,
        gitUrl: repo.gitUrl,
        ref: repo.ref,
        subpath: repo.subpath || null,
        cachePath: repo.cachePath,
        syncStatus: repo.syncStatus,
        trustStatus: repo.trustStatus,
        currentCommitSha: repo.currentCommitSha || null,
      },
      manifest: buildKnowledgeManifestSummary(repo),
      assignedMembers: members,
      assignedProject: project,
      ...(importedSkills ? { importedSkills } : {}),
    },
  };
}

/**
 * Validates role permissions and executes the tool either in process (e.g. scan_folder)
 * or forwards to the renderer store.
 */
export async function handleOrgToolRequest(request: OrgToolExecutionRequest): Promise<OrgToolExecutionResponse> {
  const {
    tool,
    args,
    agentId,
    role = 'ceo',
    deptId,
    teamId,
    projectId,
    deptWorkspacePath,
    projectFolder,
    approvalPolicy,
    runId,
    directiveId,
    depth,
    workerProfile,
  } = request;

  if (teamId && tool === 'run_shell') {
    return {
      success: false,
      error:
        'Shell execution is disabled for folder-bound team sessions because the shell process cannot be confined to one team folder. Use the team file tools instead.',
    };
  }

  // Background workers are the last level of delegation: the spawn that owns
  // their result cannot redelegate further. Denied again at the executor.
  if (workerProfile === 'worker' && (tool === 'assign_task' || tool === 'assign_parallel_tasks')) {
    return {
      success: false,
      error: 'A background worker cannot delegate further: subteams are the last level of delegation.',
    };
  }

  // 1. Role-based tool access control
  if (role === 'department_head') {
    const allowed = new Set([
      'scan_folder',
      'create_project',
      'delete_project',
      'create_team',
      'hire_member',
      'hire_into_team',
      'coach_member',
      'rule_history',
      'update_member',
      'get_team_capacity',
      'optimize_team_models',
      'update_team_config',
      'attach_github_knowledge',
      'import_github_skills',
      'list_knowledge_repos',
      'load_knowledge_repo',
      'assign_member',
      'assign_existing_assistants',
      'list_assistants',
      'create_assistant',
      'remove_member',
      'delete_member',
      'remove_members_from_department_projects',
      'assign_task',
      'assign_parallel_tasks',
      'list_org',
      'find_owner',
      'get_org_directory',
      'get_status',
      'get_project_status',
      'list_project_tasks',
      'create_org_task',
      'update_org_task',
      'list_org_tasks',
      'create_org_goal',
      'ask_user',
      'ask_repo_team',
      'ask_repo_teams',
      'attach_repo_team',
      'run_shell',
    ]);
    if (!allowed.has(tool)) {
      const requiredRole = TOOL_REQUIRED_ROLE[tool];
      return {
        success: false,
        error: `Access denied: Department Head role is not permitted to execute "${tool}". ${requiredRole ? `Only the ${requiredRole} can do this.` : ''}`,
      };
    }
  } else if (role === 'team_lead') {
    const allowed = new Set([
      'scan_folder',
      'create_project',
      'create_team',
      'hire_member',
      'hire_into_team',
      'coach_member',
      'rule_history',
      'update_member',
      'get_team_capacity',
      'optimize_team_models',
      'update_team_config',
      'attach_github_knowledge',
      'import_github_skills',
      'list_knowledge_repos',
      'load_knowledge_repo',
      'assign_member',
      'assign_existing_assistants',
      'list_assistants',
      'remove_member',
      'delete_member',
      'remove_members_from_department_projects',
      'assign_task',
      'assign_parallel_tasks',
      'list_org',
      'find_owner',
      'get_org_directory',
      'get_status',
      'get_project_status',
      'list_project_tasks',
      'create_org_task',
      'update_org_task',
      'list_org_tasks',
      'create_org_goal',
      'ask_user',
      'ask_repo_team',
      'ask_repo_teams',
      // File and execution tools (Aion CLI parity)
      'list_dir',
      'read_file',
      'write_file',
      'run_shell',
    ]);
    if (!allowed.has(tool)) {
      const requiredRole = TOOL_REQUIRED_ROLE[tool];
      return {
        success: false,
        error: `Access denied: Team Lead role is not permitted to execute "${tool}". ${requiredRole ? `Only the ${requiredRole} can do this.` : ''}`,
      };
    }
  } else if (role === 'project_head') {
    const allowed = new Set([
      'get_team_capacity',
      'optimize_team_models',
      'update_team_config',
      'assign_task',
      'assign_parallel_tasks',
      'get_status',
      'get_project_status',
      'list_project_tasks',
      'list_org',
      'find_owner',
      'get_org_directory',
      'list_knowledge_repos',
      'load_knowledge_repo',
      'ask_user',
      'ask_repo_team',
      'ask_repo_teams',
      'remove_member',
      // Process-side execution tools (jailed + policy-gated + audited):
      'list_dir',
      'read_file',
      'write_file',
      'run_shell',
    ]);
    if (!allowed.has(tool)) {
      const requiredRole = TOOL_REQUIRED_ROLE[tool];
      return {
        success: false,
        error: `Access denied: Project Head role is not permitted to execute "${tool}". ${requiredRole ? `Only the ${requiredRole} can do this.` : ''}`,
      };
    }
  }

  // Read-only access to the persisted Organization Directory document.
  if (tool === 'get_org_directory') {
    const directory = await readOrgDirectory();
    if (!directory) {
      return {
        success: false,
        error:
          'Organization Directory has not been generated yet. Visit the Organization canvas or refresh the organization to create it.',
      };
    }
    broadcastOrgLiveStep({ step: 'Reading Organization Directory', tool, args });
    return { success: true, result: { content: directory.content, path: directory.path } };
  }

  // 2. Folder boundaries enforcement
  const masterRoot = await getMasterRoot();

  // Execution uses the session workspace and the project approval broker.
  if (EXECUTION_TOOLS.has(tool)) {
    if (tool !== 'run_shell' && role === 'department_head') {
      return {
        success: false,
        error: `Access denied: role "${role}" is not permitted to execute "${tool}".`,
      };
    }

    let jailFolder = projectFolder || deptWorkspacePath || (role === 'ceo' ? masterRoot : null);
    if (teamId) {
      const { orgFolderBoundaryService } = await import('@process/services/org/orgFolderBoundaryService');
      const boundary = await orgFolderBoundaryService.getBoundary(teamId).catch((_error: unknown): null => null);
      if (!boundary) {
        return {
          success: false,
          error: `Cannot execute "${tool}": team "${teamId}" has no persisted folder boundary.`,
        };
      }
      const candidateFolder = jailFolder ?? boundary.rootPath;
      const validation = await orgFolderBoundaryService.validatePath(teamId, candidateFolder);
      if (!validation.valid) {
        return {
          success: false,
          error: `Cannot execute "${tool}" in team folder "${candidateFolder}": ${validation.reason}`,
        };
      }
      jailFolder = candidateFolder;
    }
    if (!jailFolder) {
      return { success: false, error: `Cannot execute "${tool}": no project folder bound to this session.` };
    }

    const ctx: OrgCtx = {
      projectId: projectId || 'unknown',
      projectFolder: jailFolder,
      policy: normalizeApprovalPolicy(approvalPolicy),
    };

    broadcastOrgLiveStep({
      step: `Executing ${tool} in ${jailFolder}`,
      tool,
      args,
    });

    let result;
    if (tool === 'list_dir') {
      result = await executeListDir({ path: String(args.path ?? '') }, ctx, { masterRoot });
    } else if (tool === 'read_file') {
      result = await executeReadFile({ path: String(args.path ?? '') }, ctx, {
        masterRoot,
        approvalToken: args.approvalToken ? String(args.approvalToken) : undefined,
      });
    } else if (tool === 'write_file') {
      result = await executeWriteFile({ path: String(args.path ?? ''), content: String(args.content ?? '') }, ctx, {
        masterRoot,
      });
    } else {
      result = await executeRunShell(
        {
          command: String(args.command ?? ''),
          cwd: args.cwd ? String(args.cwd) : undefined,
          timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
        },
        ctx,
        {
          masterRoot,
          approvalToken: args.approvalToken ? String(args.approvalToken) : undefined,
          projectId: projectId || 'unknown',
        }
      );
    }

    if (result.success) {
      const optimized = mainTokenOptimizer.optimizeToolPayload({
        toolName: tool,
        args,
        result,
        isError: typeof result.exitCode === 'number' && result.exitCode !== 0,
        scope: 'organization',
        sessionKey: runId || projectId || agentId || 'org-exec',
        runId,
      });
      return { success: true, result: optimized.result };
    }
    return {
      success: false,
      error: result.error || 'Execution failed',
      result,
    };
  }

  const toolsWithoutMasterRoot = new Set([
    'ask_user',
    'get_status',
    'get_project_status',
    'list_project_tasks',
    'create_org_task',
    'update_org_task',
    'list_org_tasks',
    'create_org_goal',
    'find_owner',
    'list_org',
    'attach_github_knowledge',
    'import_github_skills',
    'list_knowledge_repos',
    'load_knowledge_repo',
    'update_member',
    'list_assistants',
    'create_assistant',
    'create_team',
    'hire_member',
    'assign_member',
    'assign_existing_assistants',
  ]);

  if (!masterRoot && !toolsWithoutMasterRoot.has(tool)) {
    return {
      success: false,
      error: 'No organization master root is configured. Please configure a master root folder first.',
    };
  }

  const meta = { role, agentId, deptId, projectId, deptWorkspacePath, runId, directiveId, depth, workerProfile };

  if (tool === 'list_knowledge_repos') {
    return handleListKnowledgeRepos();
  }

  if (tool === 'load_knowledge_repo') {
    try {
      return await handleLoadKnowledgeRepo(args, meta);
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (tool === 'attach_github_knowledge') {
    try {
      return await handleAttachGitHubKnowledge(args, meta);
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (tool === 'import_github_skills') {
    try {
      return await handleImportGitHubSkills(args, meta);
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (tool === 'scan_folder') {
    broadcastOrgLiveStep({ step: `Scanning folder: ${args.path || masterRoot || ''}`, tool, args });
    const allowedScope =
      (role === 'department_head' || role === 'team_lead') && deptWorkspacePath
        ? deptWorkspacePath
        : masterRoot || undefined;
    const scanResult = await scanFolderCompact(args.path ? String(args.path) : undefined, {
      depth: typeof args.depth === 'number' ? args.depth : undefined,
      maxEntries: typeof args.maxEntries === 'number' ? args.maxEntries : undefined,
      allowedScope,
    });
    const optimizedTree =
      scanResult.success && scanResult.tree
        ? mainTokenOptimizer.optimizeToolPayload({
            toolName: 'scan_folder',
            args,
            result: scanResult.tree,
            scope: 'organization',
            sessionKey: runId || projectId || agentId || 'org-scan',
            runId,
          }).result
        : undefined;
    return {
      success: scanResult.success,
      result: optimizedTree,
      error: scanResult.error,
    };
  }

  if (tool === 'create_department') {
    if (!args.name || !args.folder) {
      return { success: false, error: 'create_department requires "name" and "folder".' };
    }
    broadcastOrgLiveStep({ step: `Creating department: ${args.name}`, tool, args });
  }

  if (tool === 'move_department' && role !== 'ceo') {
    return { success: false, error: 'Only the Root CEO can move a department.' };
  }

  if (tool === 'merge_departments') {
    if (role !== 'ceo') {
      return { success: false, error: 'Only the Root CEO can merge departments.' };
    }
    if (!args.sourceDepartmentId || !args.targetDepartmentId) {
      return {
        success: false,
        error: 'merge_departments requires "sourceDepartmentId" and "targetDepartmentId".',
      };
    }
    broadcastOrgLiveStep({
      step: `Merging department ${args.sourceDepartmentId} into ${args.targetDepartmentId}`,
      tool,
      args,
    });
  }

  if (tool === 'transfer_project') {
    if (role !== 'ceo') {
      return { success: false, error: 'Only the Root CEO can transfer projects between departments.' };
    }
    if (!args.projectId || !args.targetDepartmentId) {
      return {
        success: false,
        error: 'transfer_project requires "projectId" and "targetDepartmentId".',
      };
    }
    broadcastOrgLiveStep({
      step: `Transferring project ${args.projectId} to ${args.targetDepartmentId}`,
      tool,
      args,
    });
  }

  if (tool === 'transfer_team') {
    if (role !== 'ceo') {
      return { success: false, error: 'Only the Root CEO can transfer teams between departments.' };
    }
    if (!args.teamId || !args.targetDepartmentId) {
      return {
        success: false,
        error: 'transfer_team requires "teamId" and "targetDepartmentId".',
      };
    }
    broadcastOrgLiveStep({
      step: `Transferring team ${args.teamId} to ${args.targetDepartmentId}`,
      tool,
      args,
    });
  }

  if (tool === 'create_project') {
    if (!args.departmentId || !args.name || !args.folder) {
      return { success: false, error: 'create_project requires "departmentId", "name", and "folder".' };
    }
    broadcastOrgLiveStep({ step: `Creating project: ${args.name}`, tool, args });

    // Scope check: department_head/team_lead can only create projects in their own department
    let effectiveParentRoot: string;
    if ((role === 'department_head' || role === 'team_lead') && deptWorkspacePath) {
      effectiveParentRoot = deptWorkspacePath;
      if (deptId && args.departmentId !== deptId) {
        return {
          success: false,
          error: `Access denied: ${role} can only create projects in its own department (${deptId}), not "${args.departmentId}".`,
        };
      }
    } else {
      // The main process checks the selected department boundary before creating the project.
      effectiveParentRoot = await resolveEffectiveScope(String(args.folder)).catch(() => masterRoot!);
    }
    const check = await assertWithinScope(String(args.folder), effectiveParentRoot);
    if (!check.allowed) {
      return {
        success: false,
        error: `Access denied: Project folder "${args.folder}" is outside authorized boundary "${effectiveParentRoot}" (${check.reason}).`,
      };
    }
  }

  if (tool === 'delete_project') {
    if (role !== 'ceo' && role !== 'department_head') {
      return { success: false, error: 'Only the Root CEO or a Department Head can delete projects.' };
    }
    if (!args.projectId) {
      return { success: false, error: 'delete_project requires "projectId".' };
    }
    broadcastOrgLiveStep({ step: `Deleting project ${args.projectId}`, tool, args });
  }

  if (tool === 'delete_department') {
    if (role !== 'ceo') {
      return { success: false, error: 'Only the Root CEO can delete departments.' };
    }
    if (!args.departmentId) {
      return { success: false, error: 'delete_department requires "departmentId".' };
    }
    broadcastOrgLiveStep({ step: `Deleting department ${args.departmentId}`, tool, args });
  }

  if (tool === 'hire_member') {
    if (!args.name || !args.role) {
      return { success: false, error: 'hire_member requires "name" and "role".' };
    }
    // Scope: department_head/team_lead must have deptId bound
    if ((role === 'department_head' || role === 'team_lead') && !deptId && !deptWorkspacePath) {
      return {
        success: false,
        error: `Access denied: ${role} cannot hire members without a bound department scope.`,
      };
    }
    broadcastOrgLiveStep({ step: `Hiring member: ${args.name} (${args.role})`, tool, args });
  }

  if (tool === 'hire_into_team') {
    if (!args.source_member_id || !args.team_id) {
      return { success: false, error: 'hire_into_team requires "source_member_id" and "team_id".' };
    }
    // Same department-scope requirement as hire_member; the executor rechecks the
    // destination team's department against this bound scope.
    if ((role === 'department_head' || role === 'team_lead') && !deptId && !deptWorkspacePath) {
      return {
        success: false,
        error: `Access denied: ${role} cannot hire members without a bound department scope.`,
      };
    }
    broadcastOrgLiveStep({
      step: `Hiring copy of ${args.source_member_id} into team ${args.team_id}`,
      tool,
      args,
    });
  }

  if (tool === 'assign_member') {
    if (!args.memberId || (!args.projectId && !args.teamId)) {
      return { success: false, error: 'assign_member requires "memberId" and either "projectId" or "teamId".' };
    }
    broadcastOrgLiveStep({
      step: `Assigning member ${args.memberId} to ${args.teamId ? `team ${args.teamId}` : `project ${args.projectId}`}`,
      tool,
      args,
    });
  }

  if (tool === 'assign_existing_assistants') {
    if (!Array.isArray(args.assistantIds) || args.assistantIds.length === 0) {
      return { success: false, error: 'assign_existing_assistants requires a non-empty "assistantIds" array.' };
    }
    broadcastOrgLiveStep({
      step: `Assigning ${args.assistantIds.length} existing assistant(s) to team ${args.teamId || '(new)'}`,
      tool,
      args,
    });
  }

  if (tool === 'remove_member') {
    if (!args.memberId) {
      return { success: false, error: 'remove_member requires "memberId".' };
    }
    broadcastOrgLiveStep({ step: `Removing member ${args.memberId}`, tool, args });
  }

  if (tool === 'delete_member') {
    if (!args.memberId) {
      return { success: false, error: 'delete_member requires "memberId".' };
    }
    broadcastOrgLiveStep({ step: `Deleting member ${args.memberId}`, tool, args });
  }

  if (tool === 'remove_members_from_department_projects') {
    if (!args.departmentId || !Array.isArray(args.memberIds) || args.memberIds.length === 0) {
      return {
        success: false,
        error: 'remove_members_from_department_projects requires "departmentId" and "memberIds".',
      };
    }
    broadcastOrgLiveStep({
      step: `Removing ${args.memberIds.length} members from department ${args.departmentId} projects`,
      tool,
      args,
    });
  }

  if (tool === 'assign_task') {
    const target = args.project_id || args.target;
    const task = args.text || args.task;
    if (!target || !task) {
      return { success: false, error: 'assign_task requires "project_id" (or "target") and "text" (or "task").' };
    }
    broadcastOrgLiveStep({ step: `Delegating task to ${target}: ${task}`, tool, args });
  }

  if (tool === 'get_project_status') {
    const target = args.project_id || args.projectId || args.target;
    if (!target) {
      return { success: false, error: 'get_project_status requires "project_id".' };
    }
    broadcastOrgLiveStep({ step: `Retrieving project status for ${target}`, tool, args });
  }

  if (tool === 'list_project_tasks') {
    const target = args.project_id || args.projectId || args.target;
    if (!target) {
      return { success: false, error: 'list_project_tasks requires "project_id".' };
    }
    broadcastOrgLiveStep({ step: `Listing project tasks for ${target}`, tool, args });
  }

  if (tool === 'propose_structure') {
    broadcastOrgLiveStep({ step: 'Generating organizational structure proposal for approval', tool, args });
  }

  if (tool === 'create_assistant') {
    if (!args.name || !String(args.name).trim()) {
      return { success: false, error: 'create_assistant requires "name".' };
    }
    if (
      (role === 'department_head' || role === 'team_lead') &&
      deptId &&
      args.departmentId &&
      args.departmentId !== deptId
    ) {
      return {
        success: false,
        error: `Access denied: ${role} can only create assistants for its own department (${deptId}), not "${args.departmentId}".`,
      };
    }
    broadcastOrgLiveStep({ step: `Creating assistant: ${args.name}`, tool, args });
  }

  if (tool === 'ask_user') {
    if (!args.question) {
      return { success: false, error: 'ask_user requires "question".' };
    }
    broadcastOrgLiveStep({ step: `Asking user: ${args.question}`, tool, args });
  }

  if (['get_team_capacity', 'update_team_config', 'optimize_team_models'].includes(tool)) {
    try {
      const requested = typeof args.teamId === 'string' ? args.teamId.trim() : '';
      if (workerProfile === 'worker') return { success: false, error: 'Workers cannot change team configuration' };
      let scoped = teamId;
      if (role !== 'ceo') {
        const { orgStorageService } = await import('@process/services/org/orgStorageService');
        const permitted = new Set<string>();
        if (role === 'team_lead' && teamId) permitted.add(teamId);
        if (role === 'project_head' || role === 'department_head') {
          const projects = await orgStorageService.getProjects('organization');
          for (const p of projects) {
            if (
              p.backendTeamId &&
              (role === 'project_head' ? projectId && p.id === projectId : deptId && p.departmentId === deptId)
            )
              permitted.add(p.backendTeamId);
          }
          if (role === 'department_head' && deptId) {
            const hierarchy = JSON.parse(
              (await orgStorageService.loadData('aionui:org-hierarchy')) || '{}'
            ) as import('@/types/organization').OrgHierarchy;
            const department = hierarchy.departments?.find((d) => d.id === deptId);
            if (department?.backendTeamId) permitted.add(department.backendTeamId);
            for (const t of department?.teams ?? []) if (t.backendTeamId) permitted.add(t.backendTeamId);
          }
        }
        scoped = requested || teamId || (permitted.size === 1 ? [...permitted][0] : undefined);
        if (args.allTeams || !scoped || !permitted.has(scoped))
          return { success: false, error: 'Team outside assigned scope' };
      }
      broadcastOrgLiveStep({ step: 'Team configuration', tool, args });
      if (tool !== 'optimize_team_models') {
        const response =
          tool === 'update_team_config'
            ? await executeUpdateTeamConfig(args as UpdateTeamConfigArgs, { teamId: scoped })
            : await executeGetTeamCapacity(args as GetTeamCapacityArgs, { teamId: scoped });
        return { success: response.success, result: response.data, error: response.error };
      }
      const cli = typeof args.currentCli === 'string' ? args.currentCli.trim() : undefined;
      if (
        args.apply === true &&
        (!cli || typeof args.model !== 'string' || !args.model.trim() || (!args.allTeams && !requested && !scoped))
      )
        return { success: false, error: 'Specify team, current CLI and model' };
      const plan = await executeGetTeamCapacity({
        teamId: requested || scoped,
        allTeams: args.allTeams === true,
        cliFilter: cli,
        compact: true,
      });
      if (args.apply !== true || !plan.data) return { success: plan.success, result: plan.data, error: plan.error };
      const results = [];
      for (const team of plan.data.teams) {
        const result = await executeUpdateTeamConfig({
          teamId: team.teamId,
          currentCli: cli,
          model: String(args.model),
          includeLeader: args.includeLeader === true,
        });
        results.push({
          teamId: team.teamId,
          success: result.success,
          count: result.data?.updatedCount,
          error: result.error,
        });
      }
      return {
        success: results.length > 0 && results.every((r) => r.success),
        result: { results },
        error: results.length ? results.find((r) => !r.success)?.error : 'No matching team',
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // Execute org-state tools in the main process (SQLite-backed)
  return await forwardToolToRenderer(tool, args, {
    role,
    agentId,
    deptId,
    teamId,
    projectId,
    deptWorkspacePath,
    runId,
    depth,
    workerProfile,
  });
}

/**
 * Starts the local HTTP bridge server for Org MCP.
 */
export async function startOrgBridgeServer(): Promise<{ port: number; token: string }> {
  setOrgBashApprovalBroker(rendererApprovalBroker);
  if (bridgeServer && bridgePort && bridgeToken) {
    return { port: bridgePort, token: bridgeToken };
  }

  const token = crypto.randomBytes(24).toString('hex');
  bridgeToken = token;

  const server = http.createServer((req, res) => {
    // Only accept POST /api/org-tool
    if (req.method !== 'POST' || req.url !== '/api/org-tool') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    // Verify token
    const authHeader = req.headers['authorization'];
    if (!authHeader || authHeader !== `Bearer ${token}`) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden: invalid authorization token' }));
      return;
    }

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      // Cap at 5 MB
      if (body.length > 5 * 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy();
      }
    });

    req.on('end', async () => {
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      try {
        const payload = JSON.parse(body) as OrgToolExecutionRequest;
        if (payload.tool === 'move_department' || payload.tool === 'run_shell') {
          // Long-running operations (native prompts, cross-drive copy, shell commands) may outlast HTTP idle timeouts.
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.write(' ');
          heartbeat = setInterval(() => res.write(' '), 15_000);
          res.once('close', () => clearInterval(heartbeat));
        }
        const response = await handleOrgToolRequest(payload);
        if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(response));
      } catch (err) {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      } finally {
        clearInterval(heartbeat);
      }
    });
  });

  server.requestTimeout = 0;

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Could not bind org bridge server'));
      }
    });
  });

  bridgeServer = server;
  bridgePort = port;
  writeOrgBridgeDiscovery(port, token);
  return { port, token };
}

/**
 * Named pipe served by the native org-bridge host when the agent tree runs
 * confined. Absent on every other path, where the loopback bridge is used.
 */
export function getConfiguredOrgBridgePipe(): string | null {
  return process.env.AIONUI_ORG_BRIDGE_PIPE?.trim() || null;
}

/**
 * Confined children cannot fall back to loopback, so a configured pipe that
 * nothing is serving must abort the run instead of degrading to a channel the
 * child will not be able to reach.
 */
export async function assertOrgBridgePipeReachable(pipeName: string, timeoutMs = 2000): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect(pipeName);
    const fail = (reason: string) => {
      socket.destroy();
      reject(new Error(`Organization bridge pipe is unreachable (${pipeName}): ${reason}`));
    };
    socket.setTimeout(timeoutMs, () => fail('connect timed out'));
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
    socket.once('error', (err: Error) => fail(err.message));
  });
}

export function getOrgBridgeInfo(): { port: number; token: string } | null {
  if (bridgePort && bridgeToken) {
    return { port: bridgePort, token: bridgeToken };
  }
  return null;
}

export async function stopOrgBridgeServer(): Promise<void> {
  if (bridgeServer) {
    await new Promise<void>((resolve) => {
      bridgeServer?.close(() => resolve());
    });
    bridgeServer = null;
    bridgePort = null;
    bridgeToken = null;
    removeOrgBridgeDiscovery();
  }
}
