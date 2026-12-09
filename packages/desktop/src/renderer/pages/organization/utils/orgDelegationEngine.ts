/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import { knowledgeRepo, memberHandbook } from '@/common/adapter/ipcBridge';
import { composeMessage, transformMessage, type TMessage } from '@/common/chat/chatLib';
import type { ToolMessage } from '@/common/chat/normalizeToolCall';
import { enforceTaskBreakdownPrompt } from '@/common/chat/slash/antigravityCommands';
import { loadKnowledgeRepoMaps, resolveEntityKnowledgeInstructions } from '@/renderer/components/knowledge';
import i18n from 'i18next';
import { buildOrgTeamKnowledge } from '../store/orgTeamKnowledge';
import { listOrganizationTeammates, listProjectTeamMembers } from './orgRoster';
import { buildOrgDirectory, getOrgDirectoryPrompt } from './orgDirectory';
import {
  MAX_DELEGATION_DEPTH,
  type OrgHierarchy,
  type OrgAgentMember,
  type OrgNodeStatus,
  type OrgDepartmentNode,
  type OrgTeamNode,
  type OrgProject,
} from '@/types/organization';
import { createDepartmentShell, createTeamShell, createMemberShell } from './orgCoherence';
import { getDefaultModelSync } from './modelConfig';
import { getDefaultDeptPath, getDefaultTeamPath, getDefaultProjectPath, validateOrgFolder } from './orgPathUtils';
import { getCeoToolSystemPrompt } from './rootCeoAgent';
import { getOrgStoreSnapshot, type AutoApprovePermissionsMode } from '../store/useOrgStore';

export interface DelegationStepLog {
  id: string;
  depth: number;
  fromName: string;
  fromRole: string;
  toName: string;
  toRole: string;
  message: string;
  timestamp: number;
  status: 'delegating' | 'working' | 'completed' | 'error';
}

export interface DelegationExecutionResult {
  success: boolean;
  directiveId: string;
  userPrompt: string;
  logs: DelegationStepLog[];
  finalSynthesis: string;
  involvedDepartmentIds: string[];
  involvedTeamIds: string[];
  createdDepartments?: OrgDepartmentNode[];
  createdTeams?: Array<{ departmentId: string; team: OrgTeamNode }>;
  createdProjects?: Array<import('@/types/organization').OrgProject>;
  createdMembers?: Array<{ teamId: string; member: OrgAgentMember }>;
  deletedDepartmentIds?: string[];
  updatedDepartment?: { departmentId: string; patch: Partial<OrgDepartmentNode> };
  updatedRootCeoWorkspace?: string;
  backendConversationId?: string;
  toolMessages?: ToolMessage[];
}

export interface OrgActionPayload {
  action: 'create_department' | 'create_team' | 'create_project' | 'create_member';
  name: string;
  department?: string;
  team?: string;
  role?: string;
  title?: string;
  workspacePath?: string;
  description?: string;
}

function cleanTrailingClauses(str: string): string {
  return str
    .replace(
      /\s+(?:and\s+then|and\s+we\s+will|and\s+assign|and\s+add|and\s+we|and\s+choose|choose\s+folder|and\s+pick|with\s+a\s+team|with\s+team|files\s+of\s+which|stored\s+in|in\s+folder|at\s+path|where\s+files|folder\s+to\s+work\s+with|to\s+handle|for\s+handling|which\s+is)[\s\S]*$/i,
      ''
    )
    .trim();
}

function extractPathFromPrompt(prompt: string): string | undefined {
  // Direct match for Windows drive absolute path
  const winMatch = prompt.match(/([a-zA-Z]:\\(?:[^"'\n\r;:<>|*?]+[\\/]?)+)/);
  if (winMatch?.[1]) {
    return winMatch[1]
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/[.,;]$/, '');
  }
  // Direct match for Unix absolute path
  const unixMatch = prompt.match(/((?:\/[a-zA-Z0-9._-]+)+)/);
  if (unixMatch?.[1] && unixMatch[1] !== '/' && unixMatch[1].length > 2) {
    return unixMatch[1]
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/[.,;]$/, '');
  }
  const genericMatch = prompt.match(
    /(?:folder|path|stored\s+in|directory|workspace|at)\s*(?:is|into|to|in|to\s+work\s+with|with|=|:)*\s*[:"']?([a-zA-Z]:\\[^"'\n\r,;]+|(?:\/[a-zA-Z0-9._-]+)+)/i
  );
  return genericMatch?.[1]?.trim()?.replace(/^["']|["']$/g, '');
}

export function isValidDepartmentName(name: string): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 50) return false;
  if (
    /\b(?:in|into|inside|under|within|for|to|at|from)\s+(?:this|that|the|our|my|a|an|each|every|current)?\b/i.test(
      trimmed
    )
  ) {
    return false;
  }
  if (/\b(?:in|into|inside|under|within|for|to|at|from|with|on|of|and|or)$/i.test(trimmed)) {
    return false;
  }
  if (
    /\b(?:projects?|sub-?teams?|teams?|members?|specialists?|bots?|agents?|tasks?|files?|folders?)\b/i.test(trimmed)
  ) {
    return false;
  }
  if (/\b(?:multiple|several|different|various|these|those|this|that|many|few|each|every|all)\b/i.test(trimmed)) {
    return false;
  }
  if (/\b(?:search|find|scan|look|import|discover|detect|create|add|assign|setup|build|make)\b/i.test(trimmed)) {
    return false;
  }
  return true;
}

export function isValidTeamName(name: string): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 50) return false;
  if (
    /\b(?:in|into|inside|under|within|for|to|at|from)\s+(?:this|that|the|our|my|a|an|each|every|current)?\b/i.test(
      trimmed
    )
  ) {
    return false;
  }
  if (/\b(?:in|into|inside|under|within|for|to|at|from|with|on|of|and|or)$/i.test(trimmed)) {
    return false;
  }
  if (
    /\b(?:projects?|depar?t?ments?|dept|members?|specialists?|bots?|agents?|tasks?|files?|folders?)\b/i.test(trimmed)
  ) {
    return false;
  }
  if (/\b(?:multiple|several|different|various|these|those|this|that|many|few|each|every|all)\b/i.test(trimmed)) {
    return false;
  }
  if (/\b(?:search|find|scan|look|import|discover|detect|create|add|assign|setup|build)\b/i.test(trimmed)) {
    return false;
  }
  return true;
}

export function isValidProjectName(name: string): boolean {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 60) return false;
  if (
    /\b(?:in|into|inside|under|within|for|to|at|from)\s+(?:this|that|the|our|my|a|an|each|every|current)?\b/i.test(
      trimmed
    )
  ) {
    return false;
  }
  if (/\b(?:in|into|inside|under|within|for|to|at|from|with|on|of|and|or)$/i.test(trimmed)) {
    return false;
  }
  if (/\b(?:multiple|several|different|various|all|each|every)\b/i.test(trimmed)) {
    return false;
  }
  return true;
}

export function extractDepartmentCreationIntent(userPrompt: string): { name: string; workspacePath?: string } | null {
  const path = extractPathFromPrompt(userPrompt);

  const pattern1 =
    /(?:create|add|new|setup|set\s+up|start|instantiate|build|establish|open)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:depar?t?ments?|dept|departmnts?)(?:\s+(?:called|named|name|for|with\s+name|titled|:))?\s+[:"']?([^"'\n\r.,;]+)/i;
  const match1 = userPrompt.match(pattern1);
  if (match1 && match1[1]?.trim()) {
    let rawName = cleanTrailingClauses(match1[1].trim());
    rawName = rawName.replace(/^["']|["']$/g, '').trim();
    rawName = rawName.replace(/\s+(?:depar?t?ments?|dept|departmnts?)$/i, '').trim() || rawName;
    if (isValidDepartmentName(rawName)) {
      return { name: rawName, workspacePath: path };
    }
  }

  const pattern2 =
    /(?:create|add|new|setup|set\s+up|start|instantiate|build|establish|open)\s+(?:a\s+|an\s+)?(?:new\s+)?([^"'\n\r.,;]+?)\s+(?:depar?t?ments?|dept|departmnts?)(?:\s+(?:and|with|where|in|at|files|folder|choose|to|for)[\s\S]*|["']|\.|\n|,|$)/i;
  const match2 = userPrompt.match(pattern2);
  if (match2 && match2[1]?.trim()) {
    let rawName = cleanTrailingClauses(match2[1].trim());
    rawName = rawName.replace(/^["']|["']$/g, '').trim();
    rawName = rawName.replace(/^(?:the|a|an|first)\s+/i, '').trim();
    if (isValidDepartmentName(rawName) && !/^(?:new|sub)$/i.test(rawName)) {
      return { name: rawName, workspacePath: path };
    }
  }

  return null;
}

export function extractDepartmentDeletionIntent(
  userPrompt: string,
  departments: OrgDepartmentNode[]
): { department: OrgDepartmentNode } | null {
  const match =
    userPrompt.match(
      /(?:delete|remove|destroy|archive|drop)\s+(?:the\s+)?(?:depar?t?ments?|dept|departmnts?)\s+[:"']?([^"'\n\r.,;]+)/i
    ) ||
    userPrompt.match(
      /(?:delete|remove|destroy|archive|drop)\s+[:"']?([^"'\n\r.,;]+?)\s+(?:depar?t?ments?|dept|departmnts?)/i
    );

  if (match && match[1]?.trim()) {
    let query = cleanTrailingClauses(match[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    query = query.replace(/^(?:the|a|an)\s+/i, '').trim();
    const lowerQuery = query.toLowerCase();

    const targetDept = departments.find(
      (d) =>
        d.id.toLowerCase() === lowerQuery ||
        d.name.toLowerCase() === lowerQuery ||
        d.name.toLowerCase().includes(lowerQuery) ||
        lowerQuery.includes(d.name.toLowerCase())
    );

    if (targetDept) {
      return { department: targetDept };
    }
  }

  return null;
}

export type ProjectDiscoveryOrBatchIntent = {
  type: 'discover' | 'batch_create';
  targetDepartment: OrgDepartmentNode;
  folderPath?: string;
  projectNames?: string[];
};

export function extractProjectDiscoveryOrBatchIntent(
  userPrompt: string,
  departments: OrgDepartmentNode[],
  targetDeptId?: string,
  rootWorkspacePath?: string,
  fallbackPath?: string
): ProjectDiscoveryOrBatchIntent | null {
  if (departments.length === 0) return null;

  let targetDept: OrgDepartmentNode | undefined;
  if (targetDeptId) {
    targetDept = departments.find((d) => d.id === targetDeptId);
  }

  const lowerPrompt = userPrompt.toLowerCase();
  for (const dept of departments) {
    if (lowerPrompt.includes(dept.name.toLowerCase())) {
      targetDept = dept;
      break;
    }
  }

  if (
    !targetDept &&
    /\b(?:in|under|to|for|into)\s+(?:this|the|that|our|current)?\s*depar?t?ments?\b/i.test(userPrompt)
  ) {
    targetDept = departments[departments.length - 1];
  }

  if (!targetDept && departments.length === 1) {
    targetDept = departments[0];
  }

  if (!targetDept) {
    targetDept = departments[departments.length - 1];
  }

  const isDiscovery =
    // "search/find/scan/discover/list/detect/import/load apps/projects"
    /(?:search|find|scan|discover|detect|import|list|look|inspect|check)\s+(?:for\s+)?(?:all\s+|my\s+|our\s+)?(?:different\s+|multiple\s+)?(?:apps?|projects?|sub-?folders?|directories|repos?|codebases?)\b/i.test(
      userPrompt
    ) ||
    // "make/turn/create/set up each app/folder into/as a project"
    /\b(?:make|turn|create|set\s+up|setup|add|convert)\s+(?:each|every|all)\s+(?:apps?|folders?|directories|sub-?folders?|repos?)\s+(?:an?\s+)?projects?\b/i.test(
      userPrompt
    ) ||
    // "have multiple apps ... make each app an project"
    /\b(?:apps?|projects?|folders?|directories|sub-?folders?)\b.*?\b(?:make|turn|convert|add|create|register)\s+(?:each|every|all|them\s+as|multiple)?\s+(?:an?\s+)?projects?\b/i.test(
      userPrompt
    ) ||
    // "create/add/register/import projects from/in folder"
    /(?:from|in|under)\s+(?:this\s+|the\s+|[\w\s-]+\s+)?(?:folder|directory|workspace|path)\s+.*?\b(?:create|add|register|import|make)\s+(?:multiple\s+|all\s+|different\s+)?(?:an?\s+)?projects?\b/i.test(
      userPrompt
    ) ||
    /(?:create|add|register|import|make)\s+(?:multiple\s+|all\s+|different\s+)?(?:an?\s+)?projects?\b.*?\b(?:from|in|under)\s+(?:this\s+|the\s+|[\w\s-]+\s+)?(?:folder|directory|workspace|path)\b/i.test(
      userPrompt
    ) ||
    // "create multiple projects in this department"
    /(?:create|add|register|setup|set\s+up|make)\s+(?:multiple|several|different|all|\d+)\s+projects?\b.*?\b(?:in|under|to|for)\s+(?:this|the|that|our|current|[\w\s]+)?\s*depar?t?ments?\b/i.test(
      userPrompt
    );

  if (isDiscovery) {
    const explicitPath = extractPathFromPrompt(userPrompt);
    // If targetDept.workspacePath is an auto-generated path containing \departments\,
    // prioritize fallbackPath explicitly provided by the user in conversation
    const isAutoDeptPath = targetDept.workspacePath && /[\\/]departments[\\/]/i.test(targetDept.workspacePath);
    const resolvedDeptPath = isAutoDeptPath ? fallbackPath || targetDept.workspacePath : targetDept.workspacePath;
    const folderPath = explicitPath || resolvedDeptPath || rootWorkspacePath || fallbackPath;
    return {
      type: 'discover',
      targetDepartment: targetDept,
      folderPath,
    };
  }

  const batchListMatch = userPrompt.match(
    /(?:create|add|register)\s+(?:multiple\s+)?projects?[:\s]+([a-zA-Z0-9_\-\s,]+?)(?:\s+(?:in|under|for|to)\s+(?:(?:depar?t?ments?|dept)\s+)?.*)?$/i
  );
  if (batchListMatch && batchListMatch[1]?.includes(',')) {
    const names = batchListMatch[1]
      .split(',')
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter((s) => s.length >= 2 && !/^(?:and|or|in|to|for)$/i.test(s));
    if (names.length > 0) {
      return {
        type: 'batch_create',
        targetDepartment: targetDept,
        folderPath: targetDept.workspacePath || rootWorkspacePath || fallbackPath,
        projectNames: names,
      };
    }
  }

  if (
    /(?:create|add|register|setup|set\s+up)\s+(?:multiple|several|different|\d+)\s+projects?\b/i.test(userPrompt) &&
    /\b(?:in|under|to|for)\s+(?:this|the|that|our|current|[\w\s]+)?\s*depar?t?ments?\b/i.test(userPrompt)
  ) {
    const folderPath =
      extractPathFromPrompt(userPrompt) || targetDept.workspacePath || rootWorkspacePath || fallbackPath;
    return {
      type: 'discover',
      targetDepartment: targetDept,
      folderPath,
    };
  }

  return null;
}

export function extractTeamCreationIntent(
  userPrompt: string,
  departments: OrgDepartmentNode[],
  targetDeptId?: string
): { name: string; department: OrgDepartmentNode } | null {
  const pattern1 =
    /(?:create|add|new|setup|set\s+up|start|instantiate|build|assign)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:sub-?team|team)(?:\s+(?:called|named|name|for|with\s+name|titled|:))?\s+[:"']?([^"'\n\r.,;]+?)(?:["']\s+|\s+)?(?:in|under|for|to)\s+(?:(?:depar?t?ments?|dept|departmnts?)\s+)?[:"']?([^"'\n\r.,;]+)/i;
  const match1 = userPrompt.match(pattern1);
  if (match1 && match1[1]?.trim() && match1[2]?.trim()) {
    let teamName = cleanTrailingClauses(match1[1].trim());
    teamName = teamName.replace(/^["']|["']$/g, '').trim();
    teamName = teamName.replace(/\s+(?:sub-?team|team)$/i, '').trim() || teamName;

    let deptQuery = cleanTrailingClauses(match1[2].trim());
    deptQuery = deptQuery.replace(/^["']|["']$/g, '').trim();
    deptQuery = deptQuery.replace(/\s+(?:depar?t?ments?|dept|departmnts?)$/i, '').trim() || deptQuery;

    const lowerDeptQuery = deptQuery.toLowerCase();
    let targetDept = departments.find(
      (d) =>
        d.id.toLowerCase() === lowerDeptQuery ||
        d.name.toLowerCase() === lowerDeptQuery ||
        d.name.toLowerCase().includes(lowerDeptQuery) ||
        lowerDeptQuery.includes(d.name.toLowerCase())
    );

    if (!targetDept && /^(?:this|the|that|our|current)$/i.test(lowerDeptQuery)) {
      targetDept =
        (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
        (departments.length > 0 ? departments[departments.length - 1] : undefined);
    }

    if (isValidTeamName(teamName) && targetDept) {
      return { name: teamName, department: targetDept };
    }
  }

  const pattern2 =
    /(?:in|under|for|to)\s+(?:(?:depar?t?ments?|dept|departmnts?)\s+)?[:"']?([^"'\n\r.,;]+?)(?:["']\s+|\s+)?(?:create|add|new|setup|set\s+up|start|instantiate|build|assign)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:sub-?team|team)(?:\s+(?:called|named|name|for|with\s+name|titled|:))?\s+[:"']?([^"'\n\r.,;]+)/i;
  const match2 = userPrompt.match(pattern2);
  if (match2 && match2[1]?.trim() && match2[2]?.trim()) {
    const deptQuery = cleanTrailingClauses(match2[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    let teamName = cleanTrailingClauses(match2[2].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    teamName = teamName.replace(/\s+(?:sub-?team|team)$/i, '').trim() || teamName;

    const lowerDeptQuery = deptQuery.toLowerCase();
    let targetDept = departments.find(
      (d) =>
        d.id.toLowerCase() === lowerDeptQuery ||
        d.name.toLowerCase() === lowerDeptQuery ||
        d.name.toLowerCase().includes(lowerDeptQuery) ||
        lowerDeptQuery.includes(d.name.toLowerCase())
    );
    if (!targetDept && /^(?:this|the|that|our|current)$/i.test(lowerDeptQuery)) {
      targetDept =
        (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
        (departments.length > 0 ? departments[departments.length - 1] : undefined);
    }
    if (isValidTeamName(teamName) && targetDept) {
      return { name: teamName, department: targetDept };
    }
  }

  const pattern3 =
    /(?:create|add|new|setup|set\s+up|start|instantiate|build)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:sub-?team|team)(?:\s+(?:called|named|name|for|with\s+name|titled|:))?\s+[:"']?([^"'\n\r.,;]+)/i;
  const match3 = userPrompt.match(pattern3);
  if (match3 && match3[1]?.trim()) {
    let teamName = cleanTrailingClauses(match3[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    teamName = teamName.replace(/\s+(?:sub-?team|team)$/i, '').trim() || teamName;

    const targetDept =
      (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
      (departments.length === 1 ? departments[0] : undefined);

    if (isValidTeamName(teamName) && targetDept) {
      return { name: teamName, department: targetDept };
    }
  }

  return null;
}

export function extractProjectCreationIntent(
  userPrompt: string,
  departments: OrgDepartmentNode[],
  targetDeptId?: string
): { name: string; department: OrgDepartmentNode; workspacePath?: string } | null {
  const path = extractPathFromPrompt(userPrompt);

  const pattern1 =
    /(?:create|add|new|register|start|setup|set\s+up)\s+(?:a\s+|an\s+)?(?:new\s+)?project(?:\s+(?:called|named|name|for|with\s+name|titled|:))?\s+[:"']?([^"'\n\r.,;]+?)(?:["']\s+|\s+)?(?:in|under|for|to)\s+(?:(?:depar?t?ments?|dept|departmnts?)\s+)?[:"']?([^"'\n\r.,;]+)/i;
  const match1 = userPrompt.match(pattern1);
  if (match1 && match1[1]?.trim() && match1[2]?.trim()) {
    let projName = cleanTrailingClauses(match1[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    projName = projName.replace(/\s+project$/i, '').trim() || projName;

    let deptQuery = cleanTrailingClauses(match1[2].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    deptQuery = deptQuery.replace(/\s+(?:depar?t?ments?|dept|departmnts?)$/i, '').trim() || deptQuery;

    const lowerDeptQuery = deptQuery.toLowerCase();
    let targetDept = departments.find(
      (d) =>
        d.id.toLowerCase() === lowerDeptQuery ||
        d.name.toLowerCase() === lowerDeptQuery ||
        d.name.toLowerCase().includes(lowerDeptQuery) ||
        lowerDeptQuery.includes(d.name.toLowerCase())
    );

    if (!targetDept && /^(?:this|the|that|our|current)$/i.test(lowerDeptQuery)) {
      targetDept =
        (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
        (departments.length > 0 ? departments[departments.length - 1] : undefined);
    }

    if (isValidProjectName(projName) && targetDept) {
      return { name: projName, department: targetDept, workspacePath: path };
    }
  }

  const pattern2 =
    /(?:create|add|new|register|start|setup|set\s+up)\s+(?:a\s+|an\s+)?(?:new\s+)?project(?:\s+(?:called|named|name|for|with\s+name|titled|:))?\s+[:"']?([^"'\n\r.,;]+)/i;
  const match2 = userPrompt.match(pattern2);
  if (match2 && match2[1]?.trim()) {
    let projName = cleanTrailingClauses(match2[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    projName = projName.replace(/\s+project$/i, '').trim() || projName;

    const targetDept =
      (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
      (departments.length > 0 ? departments[departments.length - 1] : undefined);

    if (isValidProjectName(projName) && targetDept) {
      return { name: projName, department: targetDept, workspacePath: path };
    }
  }

  const pattern3 =
    /(?:create|add|new|register|start|setup|set\s+up)\s+(?:a\s+|an\s+)?(?:new\s+)?([^"'\n\r.,;]+?)\s+project(?:\s+(?:in|under|for|to)\s+(?:(?:depar?t?ments?|dept|departmnts?)\s+)?[:"']?([^"'\n\r.,;]+))?/i;
  const match3 = userPrompt.match(pattern3);
  if (match3 && match3[1]?.trim()) {
    let projName = cleanTrailingClauses(match3[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    projName = projName.replace(/\s+project$/i, '').trim() || projName;

    let targetDept: OrgDepartmentNode | undefined;
    if (match3[2]?.trim()) {
      let deptQuery = cleanTrailingClauses(match3[2].trim())
        .replace(/^["']|["']$/g, '')
        .trim();
      deptQuery = deptQuery.replace(/\s+(?:depar?t?ments?|dept|departmnts?)$/i, '').trim() || deptQuery;
      const lowerDeptQuery = deptQuery.toLowerCase();
      targetDept = departments.find(
        (d) =>
          d.id.toLowerCase() === lowerDeptQuery ||
          d.name.toLowerCase() === lowerDeptQuery ||
          d.name.toLowerCase().includes(lowerDeptQuery) ||
          lowerDeptQuery.includes(d.name.toLowerCase())
      );
      if (!targetDept && /^(?:this|the|that|our|current)$/i.test(lowerDeptQuery)) {
        targetDept =
          (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
          (departments.length > 0 ? departments[departments.length - 1] : undefined);
      }
    } else {
      targetDept =
        (targetDeptId ? departments.find((d) => d.id === targetDeptId) : undefined) ||
        (departments.length > 0 ? departments[departments.length - 1] : undefined);
    }

    if (isValidProjectName(projName) && targetDept) {
      return { name: projName, department: targetDept, workspacePath: path };
    }
  }

  return null;
}

export function extractMemberCreationIntent(
  userPrompt: string,
  departments: OrgDepartmentNode[]
): { name: string; role: string; team: OrgTeamNode } | null {
  const allTeams = departments.flatMap((d) => d.teams);
  const pattern1 =
    /(?:create|add|new|hire|recruit)\s+(?:a\s+|an\s+)?(?:member|specialist|bot|agent|engineer|designer|manager)(?:\s+(?:called|named|name|with\s+name))?\s+[:"']?([^"'\n\r.,;]+?)(?:["']\s+|\s+)?(?:(?:as|role)\s+[:"']?([^"'\n\r.,;]+?)(?:["']\s+|\s+)?)?(?:to|in|for|under)\s+(?:team\s+)?[:"']?([^"'\n\r.,;]+)/i;
  const match1 = userPrompt.match(pattern1);
  if (match1 && match1[1]?.trim() && match1[3]?.trim()) {
    const memberName = cleanTrailingClauses(match1[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    const memberRole = match1[2]?.trim().replace(/^["']|["']$/g, '') || 'specialist';
    const teamQuery = cleanTrailingClauses(match1[3].trim())
      .replace(/^["']|["']$/g, '')
      .toLowerCase();

    const targetTeam = allTeams.find(
      (t) =>
        t.id.toLowerCase() === teamQuery ||
        t.name.toLowerCase() === teamQuery ||
        t.name.toLowerCase().includes(teamQuery) ||
        teamQuery.includes(t.name.toLowerCase())
    );

    if (memberName && targetTeam) {
      return { name: memberName, role: memberRole, team: targetTeam };
    }
  }

  const pattern2 = /(?:add|hire|create|recruit)\s+(?:specialist|member|bot|agent)\s+[:"']?([^"'\n\r.,;]+)/i;
  const match2 = userPrompt.match(pattern2);
  if (match2 && match2[1]?.trim()) {
    const memberName = cleanTrailingClauses(match2[1].trim())
      .replace(/^["']|["']$/g, '')
      .trim();
    if (memberName && allTeams.length > 0) {
      return { name: memberName, role: 'specialist', team: allTeams[0] };
    }
  }

  return null;
}

export function parseOrgActions(rawText: string): { actions: OrgActionPayload[]; cleanText: string } {
  const actions: OrgActionPayload[] = [];
  let cleanText = rawText;

  const blockRegex = /```(?:org-action|json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(rawText)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && typeof item === 'object' && typeof item.action === 'string' && typeof item.name === 'string') {
          actions.push(item as OrgActionPayload);
        }
      }
      cleanText = cleanText.replace(match[0], '').trim();
    } catch {
      // Ignore non-matching block
    }
  }

  if (actions.length === 0) {
    const rawJsonMatch = rawText.match(/\[\s*\{\s*"action"\s*:[\s\S]*?\}\s*\]/);
    if (rawJsonMatch) {
      try {
        const parsed = JSON.parse(rawJsonMatch[0]);
        for (const item of parsed) {
          if (item && typeof item === 'object' && typeof item.action === 'string' && typeof item.name === 'string') {
            actions.push(item as OrgActionPayload);
          }
        }
        cleanText = cleanText.replace(rawJsonMatch[0], '').trim();
      } catch {
        // Ignore JSON parse failure
      }
    }
  }

  return { actions, cleanText };
}

export interface OrgPermissionOption {
  option_id?: string;
  kind?: string;
  name?: string;
  value?: string;
  label?: string;
}

export interface OrgPermissionRequest {
  id: string;
  conversationId: string;
  callId: string;
  msgId: string;
  description: string;
  options: OrgPermissionOption[];
  respond: (optionId?: string) => Promise<void>;
  agentName?: string;
  toolName?: string;
}

type PermissionRequestListener = (request: OrgPermissionRequest | null) => void;
const permissionRequestListeners = new Set<PermissionRequestListener>();

export function onOrgPermissionRequested(listener: PermissionRequestListener): () => void {
  permissionRequestListeners.add(listener);
  return () => {
    permissionRequestListeners.delete(listener);
  };
}

export function emitOrgPermissionRequest(request: OrgPermissionRequest | null): void {
  for (const listener of permissionRequestListeners) {
    try {
      listener(request);
    } catch {}
  }
}

export interface AgentExecutionOptions {
  files?: import('@/common/types/chatFile').ChatFileRef[];
  agent: OrgAgentMember;
  systemPrompt: string;
  userDirective: string;
  workspacePath: string;
  onStreamUpdate?: (text: string) => void;
  onToolUpdate?: (messages: ToolMessage[]) => void;
  conversationId?: string;
  /** True when the workspace path was explicitly requested for this step (not inherited/fallback). */
  workspaceExplicit?: boolean;
  /** Bound project id (for project heads / members); used for audit + approval policy. */
  projectId?: string;
}

type UpdateNodeStatus = (nodeId: string, status: OrgNodeStatus) => void;
type AgentStreamListener = (text: string, kind: 'reply' | 'notice', agentId: string) => void;

export { MAX_DELEGATION_DEPTH };

const DEBUG_ORG_STREAM = true;

export class OrgDelegationEngine {
  private hierarchy: OrgHierarchy;
  private onStepCallback?: (log: DelegationStepLog) => void;
  private onAgentStream?: AgentStreamListener;
  private onToolActivity?: (messages: ToolMessage[]) => void;
  private updateNodeStatus?: UpdateNodeStatus;
  private simulationMode: boolean;
  private projects: OrgProject[] = [];
  private autoApprovePermissions?: boolean | AutoApprovePermissionsMode;
  public lastBackendConversationId?: string;
  public lastToolMessages: ToolMessage[] = [];

  constructor(
    hierarchy: OrgHierarchy,
    onStepCallback?: (log: DelegationStepLog) => void,
    onAgentStream?: AgentStreamListener,
    updateNodeStatus?: UpdateNodeStatus,
    options?: {
      simulationMode?: boolean;
      projects?: OrgProject[];
      autoApprovePermissions?: boolean | AutoApprovePermissionsMode;
      onToolActivity?: (messages: ToolMessage[]) => void;
    }
  ) {
    this.hierarchy = hierarchy;
    this.onStepCallback = onStepCallback;
    this.onAgentStream = onAgentStream;
    this.onToolActivity = options?.onToolActivity;
    this.updateNodeStatus = updateNodeStatus;
    this.simulationMode = options?.simulationMode ?? true;
    this.projects = options?.projects ?? [];
    this.autoApprovePermissions = options?.autoApprovePermissions;
  }

  private resolveAutoApproveMode(): AutoApprovePermissionsMode {
    let autoApproveMode: AutoApprovePermissionsMode = 'off';
    try {
      const liveStore = getOrgStoreSnapshot();
      if (liveStore?.autoApprovePermissions) {
        autoApproveMode = liveStore.autoApprovePermissions;
      }
    } catch {}

    if (this.autoApprovePermissions !== undefined) {
      if (typeof this.autoApprovePermissions === 'boolean') {
        autoApproveMode = this.autoApprovePermissions ? 'all' : 'off';
      } else {
        autoApproveMode = this.autoApprovePermissions;
      }
    } else if (autoApproveMode === 'off' && typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem('aionui:org-auto-approve-permissions');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed === true || parsed === 'all') autoApproveMode = 'all';
          else if (parsed === 'read_only') autoApproveMode = 'read_only';
        } catch {
          if (stored === 'true' || stored === 'all') autoApproveMode = 'all';
          else if (stored === 'read_only') autoApproveMode = 'read_only';
        }
      }
    }
    return autoApproveMode;
  }

  private resolveDepartmentForAgent(agent: OrgAgentMember, projectId?: string): string | undefined {
    // If projectId is known, get department from project
    if (projectId) {
      const proj = this.projects.find((p) => p.id === projectId);
      if (proj?.departmentId) return proj.departmentId;
    }
    // Search departments for the agent
    for (const dept of this.hierarchy.departments) {
      if (dept.departmentCeoAgent?.id === agent.id) return dept.id;
      if (dept.pmAgent?.id === agent.id) return dept.id;
      for (const team of dept.teams) {
        if (team.teamLeadAgent?.id === agent.id) return dept.id;
        if (team.hrCoordinatorAgent?.id === agent.id) return dept.id;
        if (team.specialistMembers?.some((m) => m.id === agent.id)) return dept.id;
      }
    }
    return undefined;
  }

  private resolveTeamForAgent(agent: OrgAgentMember): string | undefined {
    for (const dept of this.hierarchy.departments) {
      for (const team of dept.teams) {
        if (team.teamLeadAgent?.id === agent.id) return team.id;
        if (team.hrCoordinatorAgent?.id === agent.id) return team.id;
        if (team.specialistMembers?.some((m) => m.id === agent.id)) return team.id;
      }
    }
    return undefined;
  }

  private async resolveSessionMcpServers(
    agent: OrgAgentMember,
    workspacePath: string,
    projectId?: string
  ): Promise<{
    sessionMcpServers: unknown[];
    orgRole: 'ceo' | 'department_head' | 'team_lead' | 'project_head';
    boundProjectId?: string;
  }> {
    const sessionMcpServers: unknown[] = [];
    const orgRole: 'ceo' | 'department_head' | 'team_lead' | 'project_head' =
      agent.role === 'ceo'
        ? 'ceo'
        : agent.role === 'department_head'
          ? 'department_head'
          : agent.role === 'team_lead'
            ? 'team_lead'
            : 'project_head';
    const autoApproveMode = this.resolveAutoApproveMode();
    let boundProjectId = projectId;
    let approvalPolicy: string | undefined = autoApproveMode === 'all' ? 'full_auto' : undefined;

    try {
      const deptId = this.resolveDepartmentForAgent(agent, projectId);
      const teamId = this.resolveTeamForAgent(agent);
      const dept = deptId ? this.hierarchy.departments.find((d) => d.id === deptId) : undefined;
      const team = teamId ? dept?.teams.find((t) => t.id === teamId) : undefined;
      const deptWorkspacePath = dept?.workspacePath || team?.workspacePath || workspacePath;

      if (orgRole === 'project_head' || orgRole === 'team_lead') {
        const proj =
          (boundProjectId ? this.projects.find((p) => p.id === boundProjectId) : undefined) ||
          this.projects.find((p) => p.workspacePath && p.workspacePath === workspacePath);
        if (proj) {
          boundProjectId = proj.id;
          if (approvalPolicy === undefined) {
            approvalPolicy = (proj as { approvalPolicy?: string }).approvalPolicy;
          }
        }
      }

      const orgMcp = await ipcBridge.org.getSessionMcpServer({
        role: orgRole,
        agentId: agent.id,
        deptId,
        teamId,
        deptWorkspacePath,
        projectId: boundProjectId,
        approvalPolicy,
      });
      if (orgMcp) {
        sessionMcpServers.push(orgMcp);
      }
    } catch (mcpErr) {
      console.warn('[OrgDelegationEngine] Failed to resolve session MCP server:', mcpErr);
      throw new Error(
        i18n.t('team.orgToolsUnavailable', {
          defaultValue: 'Organization tools are unavailable: {{detail}}',
          detail: mcpErr instanceof Error ? mcpErr.message : String(mcpErr),
        }),
        { cause: mcpErr }
      );
    }

    return { sessionMcpServers, orgRole, boundProjectId };
  }

  private emitStep(step: DelegationStepLog) {
    if (this.onStepCallback) {
      this.onStepCallback(step);
    }
  }

  /**
   * Executes a single agent step against the real AionUi backend (conversation runner).
   * Runs inside the agent's bound `workspacePath` as the working directory.
   */
  public async runOrgAgentStep(opts: AgentExecutionOptions): Promise<string> {
    if (opts.agent.status === 'error' || opts.agent.status === 'dormant') {
      throw new Error(`Cannot run agent "${opts.agent.name}": agent has ${opts.agent.status} status.`);
    }
    const rawWorkspace = opts.workspacePath || this.hierarchy.rootCeo.workspacePath;
    let effectiveWorkspace = rawWorkspace && rawWorkspace !== 'workspace' ? rawWorkspace : '';

    // The main process validates the master root and any department folder grant.
    // An implicit workspace can fall back to the master root when validation fails.
    const allowedRoot = this.hierarchy.rootCeo.workspacePath;
    if (allowedRoot && effectiveWorkspace && effectiveWorkspace !== 'workspace') {
      try {
        let scopeCheck = await ipcBridge.org.assertWithinScope(effectiveWorkspace, allowedRoot);
        if (!scopeCheck.allowed) {
          const departmentId = this.resolveDepartmentForAgent(opts.agent, opts.projectId);
          const department = this.hierarchy.departments.find((item) => item.id === departmentId);
          for (const root of [department?.workspacePath, ...(department?.retainedWorkspacePaths ?? [])]) {
            if (!root || root === allowedRoot) continue;
            const departmentCheck = await ipcBridge.org.assertWithinScope(effectiveWorkspace, root);
            if (departmentCheck.allowed) {
              scopeCheck = departmentCheck;
              break;
            }
          }
        }
        if (!scopeCheck.allowed) {
          const grantedCheck = await ipcBridge.org.assertWithinScope(effectiveWorkspace, effectiveWorkspace);
          if (grantedCheck.allowed) {
            scopeCheck = grantedCheck;
          }
        }
        if (!scopeCheck.allowed) {
          const reason = scopeCheck.reason || 'path outside allowed root';
          console.warn(
            `[OrgDelegationEngine:pathGuard] Workspace "${effectiveWorkspace}" outside allowed root "${allowedRoot}":`,
            reason
          );
          if (opts.workspaceExplicit) {
            throw new Error(
              `Workspace "${effectiveWorkspace}" is outside the organization root "${allowedRoot}": ${reason}`
            );
          }
          // Inherited/implicit path fell outside scope: fall back to the allowed root.
          effectiveWorkspace = allowedRoot;
        } else if (scopeCheck.resolved) {
          effectiveWorkspace = scopeCheck.resolved;
        }
      } catch (err) {
        if (opts.workspaceExplicit) {
          throw err instanceof Error ? err : new Error(String(err));
        }
        // Fail closed for inherited paths when scope cannot be verified.
        console.warn('[OrgDelegationEngine:pathGuard] scope check failed closed for inherited workspace:', err);
        effectiveWorkspace = allowedRoot;
      }
    }

    const isCustomWorkspace = Boolean(effectiveWorkspace);

    if (this.simulationMode) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return `[Simulated] ${opts.agent.name} (${opts.agent.model?.modelId || 'default model'}) executed: "${opts.userDirective.slice(0, 60)}..." in ${effectiveWorkspace || 'default workspace'}`;
    }

    const collectedText: string[] = [];
    let stepToolMessages: ToolMessage[] = [];
    let finished = false;
    let contentCount = 0;
    let lastReplyMessageId: string | undefined;
    let lastReplyFinished = false;
    let lastNoticeChunk = '';
    let startedAt = Date.now();
    let lastActivity = startedAt;
    let firstActivityAt: number | null = null;
    const inactivityTimeoutMs = (getOrgStoreSnapshot().orgAgentTimeoutSeconds ?? 45) * 1000;
    const firstTurnTimeoutMs = inactivityTimeoutMs === 0 ? 0 : Math.max(120000, inactivityTimeoutMs);
    let checkFinish: () => void = () => {};
    let unsubscribe: (() => void) | undefined;
    let unsubLiveStep: (() => void) | undefined;
    let runError: string | null = null;
    let waitingForPermission = false;
    let hasToolActivity = false;
    let activeKnowledgeRepoIds: string[] = [];

    const pushToolFrame = (frame: IResponseMessage) => {
      const transformed = transformMessage(frame);
      if (
        !transformed ||
        (transformed.type !== 'tool_group' && transformed.type !== 'acp_tool_call' && transformed.type !== 'tool_call')
      ) {
        return;
      }
      const nextList = composeMessage(transformed, stepToolMessages as unknown as TMessage[]);
      stepToolMessages = nextList.filter(
        (item): item is ToolMessage =>
          item.type === 'tool_group' || item.type === 'acp_tool_call' || item.type === 'tool_call'
      );
      const snapshot = [...stepToolMessages];
      this.lastToolMessages = snapshot;
      if (opts.onToolUpdate) opts.onToolUpdate(snapshot);
      else this.onToolActivity?.(snapshot);
    };

    const pushNotice = (notice: string) => {
      if (!notice || notice === lastNoticeChunk) return;
      lastNoticeChunk = notice;
      collectedText.push(notice);
      opts.onStreamUpdate?.(notice);
      this.onAgentStream?.(notice, 'notice', opts.agent.id);
    };

    // Variables needed in finally block
    const linkedId = opts.agent.linkedAssistantId || opts.agent.canonicalAgentId;
    let assistantId = linkedId || opts.agent.id;
    let resolvedModel: { id: string; use_model: string; provider_id?: string } | undefined;
    type AssistantSummary = NonNullable<Awaited<ReturnType<typeof ipcBridge.assistants.list.invoke>>>[number] & {
      models?: Array<string | { id?: string; name?: string; value?: string }>;
      enabled_skills?: Array<string | { id?: string }>;
      rules?: { content?: string };
      agent?: { type?: string; acp_backend?: unknown };
    };
    let resolvedAssistant: AssistantSummary | null = null;
    let linkedAssistant: AssistantSummary | null = null;
    let linkedSkillIds: string[] = [];
    let linkedSystemPrompt = '';

    // Emit "starting agent..." status
    pushNotice(`[Starting agent ${opts.agent.name} (model: ${opts.agent.model?.modelId || 'default'})...]\n`);
    if (OrgDelegationEngine.isSlowDrive(effectiveWorkspace)) {
      console.warn(
        `[OrgDelegationEngine] Workspace "${effectiveWorkspace}" is on a virtual/slow drive. Agent startup may be slow.`
      );
    }

    try {
      // 1. Resolve real available assistant from backend
      // First, try to find the exact linked assistant by canonicalAgentId
      let isAcp = opts.agent.assistant_backend === 'acp';
      let acpAssistant: AssistantSummary | null = null;
      let allAssistants: AssistantSummary[] = [];
      try {
        const assistants = ((await ipcBridge.assistants.list.invoke()) ?? []) as AssistantSummary[];
        allAssistants = assistants;
        const enabled = assistants.filter((a) => a.enabled !== false);

        // Try to find the specific linked assistant
        if (linkedId) {
          linkedAssistant = enabled.find((a) => a.id === linkedId);
        }

        if (linkedAssistant) {
          // Use the linked assistant's configuration
          assistantId = linkedAssistant.id;
          isAcp = linkedAssistant.agent?.type === 'acp' || linkedAssistant.agent?.acp_backend ? true : false;
          acpAssistant = isAcp ? linkedAssistant : null;
          resolvedAssistant = linkedAssistant;
          // Extract skills from linked assistant
          if (Array.isArray(linkedAssistant.enabled_skills) && linkedAssistant.enabled_skills.length > 0) {
            linkedSkillIds = linkedAssistant.enabled_skills
              .map((s: string | { id?: string }) => (typeof s === 'string' ? s : s.id || ''))
              .filter(Boolean);
          }
          // Extract system prompt from linked assistant
          linkedSystemPrompt = linkedAssistant.rules?.content || '';
          pushNotice(`[Using linked assistant: ${linkedAssistant.name} (${linkedAssistant.id})]\n`);
        } else if (
          linkedId &&
          (opts.agent.linkedAssistantId ||
            !(
              (opts.agent.role === 'department_head' &&
                opts.agent.canonicalAgentId === `canonical-head-${this.resolveDepartmentForAgent(opts.agent)}`) ||
              (opts.agent.id === this.hierarchy.rootCeo.ceoAgent.id && linkedId === 'canonical-root-ceo')
            ))
        ) {
          pushNotice(
            `[Warning: Linked assistant "${linkedId}" not found or disabled. Falling back to default selection.]\n`
          );
        }

        if (!resolvedAssistant) {
          // Fallback to generic selection
          if (isAcp) {
            const acpPreferred =
              enabled.find(
                (a) =>
                  a.agent?.type === 'acp' &&
                  (a.id.includes('claude') || (typeof a.name === 'string' && a.name.toLowerCase().includes('claude')))
              ) ?? enabled.find((a) => a.agent?.type === 'acp');
            if (acpPreferred?.id) {
              assistantId = acpPreferred.id;
              acpAssistant = acpPreferred;
            } else {
              isAcp = false;
            }
          }
          if (!isAcp) {
            const preferred =
              enabled.find((a) => a.source === 'generated' && a.agent?.type === 'aionrs') ??
              enabled.find((a) => a.agent?.type === 'aionrs') ??
              enabled.find((a) => a.id.includes('aionrs')) ??
              enabled.find((a) => a.id === 'bare:632f31d2' || a.id === 'aionui-assistant');
            if (preferred?.id) {
              assistantId = preferred.id;
            } else {
              assistantId = 'bare:632f31d2';
            }
          }
        }
      } catch {
        assistantId = 'bare:632f31d2';
        isAcp = false;
      }

      // 2. Resolve model from configured App Settings
      const explicitModel = opts.agent.model?.modelId?.trim();
      const explicitProviderId = opts.agent.model?.providerId?.trim();

      // If linked assistant has models, prefer those
      let linkedModelId: string | undefined;
      let linkedProviderId: string | undefined;
      if (resolvedAssistant?.models?.length > 0) {
        linkedModelId = resolvedAssistant.models[0];
        // Try to find provider for linked model
        const providers = (await ipcBridge.mode.listProviders.invoke()) ?? [];
        const enabledProviders = providers.filter((p) => p.enabled !== false);
        const matchedProvider = enabledProviders.find((p) => p.models?.includes(linkedModelId));
        if (matchedProvider) {
          linkedProviderId = matchedProvider.id;
        }
      }

      try {
        const providers = (await ipcBridge.mode.listProviders.invoke()) ?? [];
        const enabledProviders = providers.filter((p) => p.enabled !== false);

        if (explicitModel) {
          // If the agent has an explicit model, resolve it against enabled providers
          if (explicitProviderId) {
            const matchedProvider = enabledProviders.find((p) => p.id === explicitProviderId);
            if (matchedProvider && matchedProvider.models?.includes(explicitModel)) {
              resolvedModel = { id: matchedProvider.id, use_model: explicitModel, provider_id: matchedProvider.id };
            }
          }
          if (!resolvedModel) {
            const matchedProvider = enabledProviders.find((p) => p.models?.includes(explicitModel));
            if (matchedProvider) {
              resolvedModel = { id: matchedProvider.id, use_model: explicitModel, provider_id: matchedProvider.id };
            }
          }

          // If explicit model cannot be resolved, DO NOT substitute another model
          if (!resolvedModel) {
            const providerNotice = explicitProviderId ? ` (provider: "${explicitProviderId}")` : '';
            const errorMsg = `Model "${explicitModel}"${providerNotice} is unavailable or its provider is disabled. Please configure your API key or active model under Settings -> Model.`;
            pushNotice(`[Error: ${errorMsg}]\n`);
            runError = errorMsg;
            return `[Error: ${errorMsg}]`;
          }
        } else if (opts.agent.model?.modelId) {
          // Agent has a model configured in OrgAgentMember, use it
          const agentModelId = opts.agent.model.modelId;
          const agentProviderId = opts.agent.model.providerId;
          if (agentProviderId) {
            const matchedProvider = enabledProviders.find((p) => p.id === agentProviderId);
            if (matchedProvider && matchedProvider.models?.includes(agentModelId)) {
              resolvedModel = { id: matchedProvider.id, use_model: agentModelId, provider_id: matchedProvider.id };
            }
          }
          if (!resolvedModel) {
            const matchedProvider = enabledProviders.find((p) => p.models?.includes(agentModelId));
            if (matchedProvider) {
              resolvedModel = { id: matchedProvider.id, use_model: agentModelId, provider_id: matchedProvider.id };
            }
          }
        } else if (linkedModelId && linkedProviderId) {
          // Use linked assistant's model
          resolvedModel = { id: linkedProviderId, use_model: linkedModelId, provider_id: linkedProviderId };
          pushNotice(`[Using linked assistant's model: ${linkedModelId}]\n`);
        } else {
          // Agent has NO model set: allow fallbacks and push a one-line notice
          // Fall back to Root CEO's assigned model if configured and available
          if (this.hierarchy.rootCeo.ceoAgent.model?.modelId) {
            const ceoModel = this.hierarchy.rootCeo.ceoAgent.model;
            const matchedProvider = enabledProviders.find(
              (p) => (ceoModel.providerId && p.id === ceoModel.providerId) || p.models?.includes(ceoModel.modelId)
            );
            if (matchedProvider) {
              resolvedModel = { id: matchedProvider.id, use_model: ceoModel.modelId, provider_id: matchedProvider.id };
              pushNotice(`[Using Root CEO's model: ${ceoModel.modelId}]\n`);
            }
          }
          // Final fallback: use the first available model from Settings
          if (!resolvedModel) {
            const defaultModel = getDefaultModelSync();
            if (defaultModel) {
              resolvedModel = {
                id: defaultModel.providerId,
                use_model: defaultModel.modelId,
                provider_id: defaultModel.providerId,
              };
              pushNotice(`[Using default model from Settings: ${defaultModel.modelId}]\n`);
            }
          }
          // Fall back to first available model from user's enabled providers
          if (!resolvedModel && enabledProviders.length > 0) {
            const p = enabledProviders.find((prov) => prov.models && prov.models.length > 0) || enabledProviders[0];
            if (p?.models && p.models.length > 0) {
              resolvedModel = {
                id: p.id,
                use_model: p.models[0],
                provider_id: p.id,
              };
            }
          }

          if (resolvedModel) {
            pushNotice(`[Notice: No model set for ${opts.agent.name}. Using ${resolvedModel.use_model}.]\n`);
          }
        }
      } catch (err) {
        if (explicitModel || opts.agent.model?.modelId) {
          const modelId = explicitModel || opts.agent.model?.modelId;
          const errorMsg = `Failed to resolve model "${modelId}". Please configure your API key or active model under Settings -> Model.`;
          pushNotice(`[Error: ${errorMsg}]\n`);
          runError = errorMsg;
          return `[Error: ${errorMsg}]`;
        }
      }

      // 3. Resolve or create real conversation session
      let convId = opts.conversationId;
      if (!convId) {
        // If agent is ACP/CLI, verify that resolvedModel is valid for this CLI
        if (isAcp && resolvedModel) {
          let cliModels: string[] = [];
          if (Array.isArray(acpAssistant?.models) && acpAssistant.models.length > 0) {
            cliModels = acpAssistant.models;
          } else {
            try {
              const managedAgents = await ipcBridge.acpConversation.getManagedAgents.invoke();
              if (Array.isArray(managedAgents)) {
                const targetAgentInfo = managedAgents.find(
                  (a) => a.id === assistantId || a.id === opts.agent.canonicalAgentId || a.name === opts.agent.name
                );
                if (targetAgentInfo?.available_models && Array.isArray(targetAgentInfo.available_models)) {
                  cliModels = targetAgentInfo.available_models.map(
                    (m: string | { id?: string; name?: string; value?: string }) =>
                      typeof m === 'string' ? m : m.id || m.name || m.value || ''
                  );
                }
              }
            } catch {}
          }

          const modelValidForCli = cliModels.length === 0 || cliModels.includes(resolvedModel.use_model);
          if (!modelValidForCli) {
            // Model belongs to a different provider than the CLI can use:
            // switch conversation to an API-based assistant (aionrs) for that model
            const apiAssistant =
              allAssistants.find(
                (a) => a.enabled !== false && a.source === 'generated' && a.agent?.type === 'aionrs'
              ) ??
              allAssistants.find((a) => a.enabled !== false && a.agent?.type === 'aionrs') ??
              allAssistants.find((a) => a.enabled !== false && (a.id === 'bare:632f31d2' || a.id.includes('aionrs')));
            if (apiAssistant?.id) {
              assistantId = apiAssistant.id;
              isAcp = false;
            } else {
              assistantId = 'bare:632f31d2';
              isAcp = false;
            }
          }
        }

        const { sessionMcpServers, orgRole, boundProjectId } = await this.resolveSessionMcpServers(
          opts.agent,
          opts.workspacePath,
          opts.projectId
        );

        // Create a git checkpoint before running the member's task (project heads only)
        if (
          orgRole === 'project_head' &&
          boundProjectId &&
          opts.workspacePath &&
          !OrgDelegationEngine.isSlowDrive(opts.workspacePath)
        ) {
          try {
            const cp = await ipcBridge.org.createCheckpoint({
              projectId: boundProjectId,
              projectFolder: opts.workspacePath,
            });
            if (cp.success && 'checkpointId' in cp && cp.checkpointId && cp.checkpointId !== 'empty') {
              console.info(`[OrgDelegationEngine] Created checkpoint ${cp.checkpointId} for project ${boundProjectId}`);
            }
          } catch (cpErr) {
            console.warn('[OrgDelegationEngine] Checkpoint creation failed (non-fatal):', cpErr);
          }
        } else if (orgRole === 'project_head' && boundProjectId && opts.workspacePath) {
          pushNotice(`[Warning: ${i18n.t('team.orgCheckpointSkipped')}]\n`);
        }

        const createPayload: Record<string, unknown> = {
          name: `Org: ${opts.agent.name}`,
          mode: 'organization',
          assistant: { id: assistantId },
          systemPrompt: linkedSystemPrompt || opts.systemPrompt || opts.agent.systemPrompt,
          extra: {
            workspace: effectiveWorkspace,
            custom_workspace: isCustomWorkspace,
            selected_session_mcp_servers: sessionMcpServers,
            mode: 'organization',
            orgConversationId: opts.conversationId,
          },
        };
        if (resolvedModel) {
          if (isAcp) {
            (createPayload.extra as Record<string, unknown>).current_model_id = resolvedModel.use_model;
          } else {
            createPayload.model = resolvedModel;
          }
        }

        type CreateConvParams = Parameters<typeof ipcBridge.conversation.create.invoke>[0];
        try {
          const createdConv = (await ipcBridge.conversation.create.invoke(
            createPayload as unknown as CreateConvParams
          )) as {
            id?: string;
          } | null;
          convId = createdConv?.id;
        } catch (createErr) {
          console.warn(
            '[OrgDelegationEngine] Primary conversation creation failed, falling back to clean aionrs session:',
            createErr
          );
          const fallbackPayload: Record<string, unknown> = {
            name: `Org: ${opts.agent.name}`,
            mode: 'organization',
            assistant: { id: 'bare:632f31d2' },
            systemPrompt: linkedSystemPrompt || opts.systemPrompt || opts.agent.systemPrompt,
            extra: {
              workspace: effectiveWorkspace,
              custom_workspace: isCustomWorkspace,
              selected_session_mcp_servers: sessionMcpServers,
              mode: 'organization',
              orgConversationId: opts.conversationId,
            },
          };
          if (resolvedModel) {
            fallbackPayload.model = resolvedModel;
          }
          if (linkedSkillIds.length > 0) {
            fallbackPayload.preset_enabled_skills = linkedSkillIds;
          }
          const fallbackConv = (await ipcBridge.conversation.create.invoke(
            fallbackPayload as unknown as CreateConvParams
          )) as {
            id?: string;
          } | null;
          convId = fallbackConv?.id;
          if (!convId) {
            throw createErr;
          }
        }

        if (!convId) {
          throw new Error('Failed to create conversation: backend returned no conversation id');
        }
      }
      this.lastBackendConversationId = convId;

      try {
        unsubLiveStep = ipcBridge.org.onLiveStep((data) => {
          lastActivity = Date.now();
          if (firstActivityAt === null) firstActivityAt = lastActivity;
          if (data.step) {
            const stepNotice = `\n[Tool: ${data.tool || 'aionui-org'}] ${data.step}\n`;
            pushNotice(stepNotice);
          }
        });
      } catch {}

      unsubscribe = ipcBridge.conversation.responseStream.on((msg: unknown) => {
        const m = msg as {
          conversation_id?: string;
          msg_id?: string;
          data?: unknown;
          type?: string;
          status?: string;
          position?: string;
        };
        if (m.conversation_id !== convId) return;

        // Skip user echo events (position === 'right') so they do not prematurely terminate turn
        if (m.position === 'right') return;

        if (DEBUG_ORG_STREAM) {
          console.debug('[OrgDelegationEngine:stream]', {
            convId: m.conversation_id,
            type: m.type,
            status: m.status,
            position: m.position,
            dataType: typeof m.data,
            dataSnippet: typeof m.data === 'string' ? m.data.slice(0, 120) : m.data,
          });
        }

        // Update activity timer for ANY message type (including tips, tool calls, etc.)
        lastActivity = Date.now();
        if (firstActivityAt === null) firstActivityAt = Date.now();

        if (m.type === 'error' || m.status === 'error') {
          const errText = typeof m.data === 'string' ? m.data : JSON.stringify(m.data);
          const remedy = /provider[^a-z]*not found/i.test(errText)
            ? '\n[Remedy: The configured model provider is not recognized by the backend. Reconfigure your model under Settings -> Model, or clear the agent model assignment.]'
            : '';
          pushNotice(`\n[Inference Error: ${errText}]${remedy}\n`);
          finished = true;
          checkFinish();
          lastActivity = Date.now();
          return;
        }

        if (m.type === 'tips') {
          const tipData = m.data as { type?: string; content?: string } | undefined;
          if (tipData?.type === 'error') {
            const errContent = tipData.content || 'Unknown error';
            pushNotice(`\n[Inference Error: ${errContent}]\n`);
            finished = true;
            checkFinish();
          }
          // Otherwise (info/warning/success, including code CLI_VERSION_NEWER/OLDER) ignore it entirely
          lastActivity = Date.now();
          return;
        }

        if (m.type === 'permission' || m.type === 'acp_permission' || m.type === 'ask') {
          const rawData = m.data as Record<string, unknown> | undefined;
          const toolCall = rawData?.tool_call as Record<string, unknown> | undefined;
          const rawInput = toolCall?.raw_input as Record<string, unknown> | undefined;
          const desc =
            toolCall?.title ||
            rawInput?.command ||
            toolCall?.description ||
            rawData?.title ||
            rawData?.description ||
            rawData?.command ||
            rawData?.question ||
            (typeof m.data === 'string' ? m.data : JSON.stringify(m.data ?? ''));

          const callId =
            (toolCall?.tool_call_id as string) ||
            (rawData?.call_id as string) ||
            (rawData?.id as string) ||
            (rawData?.request_id as string);

          if (m.type === 'ask' || !callId) {
            const err = `Agent requested input or permission (${desc || m.type}) which cannot be interactively answered during org execution.`;
            pushNotice(`\n[Inference Error: ${err}]\n`);
            runError = err;
            finished = true;
            checkFinish();
          } else {
            const rawOptions = (Array.isArray(rawData?.options) ? rawData.options : []) as OrgPermissionOption[];

            // Determine tool name from payload
            const rawTool =
              (toolCall?.tool_name as string) ||
              (toolCall?.name as string) ||
              (rawData?.tool as string) ||
              (rawData?.tool_name as string) ||
              (toolCall?.title as string) ||
              '';
            const toolName = rawTool.toLowerCase().trim();

            // Extract identified command / shell
            const isShell = Boolean(
              rawInput?.command ||
              rawData?.command ||
              toolName.includes('bash') ||
              toolName.includes('shell') ||
              toolName.includes('terminal') ||
              toolName.includes('exec')
            );

            const autoApproveMode = this.resolveAutoApproveMode();

            let shouldAutoApprove = false;
            if (toolName === 'ask_user') {
              shouldAutoApprove = false;
            } else if (autoApproveMode === 'all') {
              // Enabling/changing global assistants is never auto-approved
              if (toolName.includes('assistant') || toolName.includes('global')) {
                shouldAutoApprove = false;
              } else {
                shouldAutoApprove = true;
              }
            } else if (autoApproveMode === 'read_only') {
              const READ_ONLY_TOOLS = new Set([
                'scan_folder',
                'list_org',
                'find_owner',
                'get_org_directory',
                'get_status',
                'list_project_tasks',
                'get_project_status',
                'list_dir',
                'read_file',
              ]);
              const normalizedToolName = toolName.split(/[:/]|__/).pop() || toolName;
              if (!isShell && normalizedToolName && READ_ONLY_TOOLS.has(normalizedToolName)) {
                shouldAutoApprove = true;
              }
            }

            const acpOptions = rawOptions.filter((option) => option.option_id);
            const acpAllowOption = acpOptions.find(
              (option) => option.kind === 'allow_once' || option.kind === 'allow_always'
            );
            if (acpOptions.length > 0 && !acpAllowOption) shouldAutoApprove = false;

            if (shouldAutoApprove) {
              let confirmData: unknown = { value: 'proceed_once' };
              if (acpAllowOption?.option_id) {
                confirmData = { option_id: acpAllowOption.option_id };
              }
              ipcBridge.conversation.confirmation.confirm
                .invoke({
                  conversation_id: convId,
                  call_id: callId,
                  msg_id: m.msg_id || '',
                  data: confirmData,
                  always_allow: autoApproveMode === 'all',
                })
                .catch((confirmErr) => {
                  const err = `Failed to auto-resolve permission for ${desc || callId}: ${confirmErr instanceof Error ? confirmErr.message : String(confirmErr)}`;
                  pushNotice(`\n[Inference Error: ${err}]\n`);
                  runError = err;
                  finished = true;
                  checkFinish();
                });
            } else {
              pushNotice(`\nAgent is waiting for permission/answer: ${desc || 'permission requested'}\n`);
              // Surface the permission request as a visible card and wait for user's click
              waitingForPermission = true;
              const permReqId = `perm-${Date.now()}-${callId}`;
              emitOrgPermissionRequest({
                id: permReqId,
                conversationId: convId,
                callId,
                msgId: m.msg_id || '',
                description: String(desc || 'Permission requested by agent'),
                options: rawOptions,
                agentName: opts.agent.name,
                toolName: toolName || undefined,
                respond: async (chosenOptionId?: string) => {
                  waitingForPermission = false;
                  lastActivity = Date.now();
                  emitOrgPermissionRequest(null);
                  let confirmData: unknown = { value: 'proceed_once' };
                  let isAlwaysAllow = false;
                  if (chosenOptionId) {
                    const selected = rawOptions.find(
                      (option) => option.option_id === chosenOptionId || option.value === chosenOptionId
                    );
                    confirmData = selected?.option_id ? { option_id: chosenOptionId } : { value: chosenOptionId };
                    isAlwaysAllow =
                      chosenOptionId === 'proceed_always' ||
                      chosenOptionId === 'allow_always' ||
                      selected?.kind === 'allow_always';
                  } else if (rawOptions.length > 0) {
                    const allowOpt =
                      rawOptions.find((o) => o.kind === 'allow_once' || o.kind === 'allow_always') ||
                      rawOptions.find(
                        (o) => o.option_id?.includes('allow') || o.name?.toLowerCase().includes('allow')
                      ) ||
                      rawOptions[0];
                    if (allowOpt?.option_id) {
                      confirmData = { option_id: allowOpt.option_id };
                    }
                    isAlwaysAllow = allowOpt?.kind === 'allow_always';
                  }
                  try {
                    await ipcBridge.conversation.confirmation.confirm.invoke({
                      conversation_id: convId,
                      call_id: callId,
                      msg_id: m.msg_id || '',
                      data: confirmData,
                      always_allow: isAlwaysAllow,
                    });
                  } catch (confirmErr) {
                    const err = `Failed to confirm permission for ${desc || callId}: ${confirmErr instanceof Error ? confirmErr.message : String(confirmErr)}`;
                    pushNotice(`\n[Inference Error: ${err}]\n`);
                    runError = err;
                    finished = true;
                    checkFinish();
                  }
                },
              });
            }
          }
          lastActivity = Date.now();
          return;
        }

        // Capture structured tool activity frames for the Antigravity/Claude activity view.
        if (m.type === 'tool_group' || m.type === 'acp_tool_call' || m.type === 'tool_call') {
          hasToolActivity = true;
          pushToolFrame({
            type: m.type,
            conversation_id: convId,
            msg_id: m.msg_id || `tool-${Date.now()}`,
            data: m.data,
          });
          lastActivity = Date.now();
          return;
        }

        // Keep deltas within a message contiguous and give distinct messages their own Markdown blocks.
        if (m.type === 'content' || m.type === 'text') {
          const text =
            typeof m.data === 'string'
              ? m.data
              : ((m.data as { content?: string; text?: string })?.content ??
                (m.data as { content?: string; text?: string })?.text ??
                '');
          if (text) {
            const startsNewMessage =
              lastReplyMessageId && m.msg_id ? lastReplyMessageId !== m.msg_id : lastReplyFinished;
            const chunk = contentCount > 0 && startsNewMessage ? `\n\n${text}` : text;
            collectedText.push(chunk);
            opts.onStreamUpdate?.(chunk);
            this.onAgentStream?.(chunk, 'reply', opts.agent.id);
            contentCount++;
            lastReplyMessageId = m.msg_id;
            lastReplyFinished = false;
          }
          if (m.status === 'finish' && (!m.msg_id || m.msg_id === lastReplyMessageId)) {
            lastReplyFinished = true;
          }
        }

        // A text message can finish while the agent continues with tools or another message.
        // Only the turn-level finish event ends the execution.
        if (m.type === 'finish') {
          finished = true;
          checkFinish();
        }
        lastActivity = Date.now();
      });

      let handbookPrefix = '';
      try {
        const memberKey = `org:${opts.agent.id}`;
        const hb = await memberHandbook.getInjectedBlock({
          memberKey,
          conversationId: convId,
          model: resolvedModel?.use_model || opts.agent.model?.modelId,
        });
        if (hb?.promptBlock) {
          handbookPrefix = `${hb.promptBlock}\n\n`;
        }
      } catch (err) {
        console.warn('[OrgDelegationEngine] Failed to build handbook for agent:', err);
      }

      const knowledgeMaps = await loadKnowledgeRepoMaps();
      const directoryPrefix = `${getOrgDirectoryPrompt(
        buildOrgDirectory({
          hierarchy: this.hierarchy,
          projects: this.projects,
          knowledgeReposByMemberId: knowledgeMaps.byMemberId,
          knowledgeReposByProjectId: knowledgeMaps.byProjectId,
        }),
        { conversationId: convId }
      )}\n\n`;

      const boundProject = opts.projectId
        ? this.projects.find((p) => p.id === opts.projectId)
        : this.projects.find((p) => p.workspacePath && p.workspacePath === opts.workspacePath);

      let knowledgePrefix = '';
      const alreadyHasKnowledge =
        opts.userDirective.includes('### Authoritative Knowledge Playbook') ||
        opts.userDirective.includes('[Knowledge Reminder]');
      if (!alreadyHasKnowledge) {
        const knowledgeRes = await resolveEntityKnowledgeInstructions({
          memberKey: `org:${opts.agent.id}`,
          memberName: opts.agent.name,
          projectId: boundProject?.id,
          projectRepoIds: boundProject?.context?.repos,
          conversationId: convId,
        });
        activeKnowledgeRepoIds = knowledgeRes.repoIds;
        if (knowledgeRes.instructions) {
          knowledgePrefix = `${knowledgeRes.instructions}\n\n`;
        }
      }

      if (activeKnowledgeRepoIds.length > 0) {
        await knowledgeRepo
          .setTaskRunning({ repoIds: activeKnowledgeRepoIds, isRunning: true })
          .catch((): void => undefined);
      }

      const store = getOrgStoreSnapshot();
      const people = listOrganizationTeammates(this.hierarchy.departments, store.members ?? []);
      const department = this.hierarchy.departments.find((item) => item.id === boundProject?.departmentId);
      const delegates =
        opts.agent.role === 'project_head' && boundProject
          ? listProjectTeamMembers(boundProject, department, people)
          : people.filter((person) => person.reportsToMemberId === opts.agent.id);
      const assignmentHint =
        boundProject && delegates.length
          ? `Project delegation: call assign_task with project_id "${boundProject.id}", member_id and a specific task. Available teammates: ${delegates.map((person) => `${person.name} (${person.id})`).join(', ')}.\n\n`
          : '';
      const directiveWithBreakdown = enforceTaskBreakdownPrompt(opts.userDirective);
      // Get system prompt: priority to linked assistant's context, then opts.systemPrompt, then agent.systemPrompt
      const effectiveSystemPrompt =
        linkedSystemPrompt ||
        opts.systemPrompt ||
        opts.agent.systemPrompt ||
        'Coordinate and answer directly as this organizational member.';
      const promptToSend = `${directoryPrefix}${handbookPrefix}${knowledgePrefix}${assignmentHint}[Role Persona: You are ${opts.agent.name}, acting as "${opts.agent.role}" (${opts.agent.title || 'Team Member'}). Assigned Model: ${resolvedModel?.use_model || opts.agent.model?.modelId || 'default'}. Instructions: ${effectiveSystemPrompt}]\n\n${directiveWithBreakdown}`;

      try {
        await ipcBridge.conversation.sendMessage.invoke({
          conversation_id: convId,
          input: promptToSend,
          ...(opts.files?.length ? { files: opts.files } : {}),
        });
      } catch (sendErr) {
        if (opts.conversationId) {
          // If previous session is stale, create fresh session with MCP servers and retry
          const { sessionMcpServers: retryMcpServers } = await this.resolveSessionMcpServers(
            opts.agent,
            opts.workspacePath,
            opts.projectId
          );
          const effectiveSystemPrompt =
            linkedSystemPrompt ||
            opts.systemPrompt ||
            opts.agent.systemPrompt ||
            'Coordinate and answer directly as this organizational member.';
          const createPayload: Record<string, unknown> = {
            name: `Org: ${opts.agent.name}`,
            mode: 'organization',
            assistant: { id: assistantId },
            systemPrompt: effectiveSystemPrompt,
            extra: {
              workspace: effectiveWorkspace,
              custom_workspace: isCustomWorkspace,
              selected_session_mcp_servers: retryMcpServers,
              mode: 'organization',
              orgConversationId: opts.conversationId,
            },
          };
          if (resolvedModel) {
            if (isAcp) {
              (createPayload.extra as Record<string, unknown>).current_model_id = resolvedModel.use_model;
            } else {
              createPayload.model = resolvedModel;
            }
          }
          if (linkedSkillIds.length > 0) {
            createPayload.preset_enabled_skills = linkedSkillIds;
          }
          const freshConv = (await ipcBridge.conversation.create.invoke(
            createPayload as unknown as Parameters<typeof ipcBridge.conversation.create.invoke>[0]
          )) as {
            id?: string;
          } | null;
          if (freshConv?.id) {
            convId = freshConv.id;
            this.lastBackendConversationId = convId;
            const fullPrompt = `${directoryPrefix}${handbookPrefix}${knowledgePrefix}${assignmentHint}[Role Persona: You are ${opts.agent.name}, acting as "${opts.agent.role}" (${opts.agent.title || 'Team Member'}). Assigned Model: ${resolvedModel?.use_model || opts.agent.model?.modelId || 'default'}. Instructions: ${effectiveSystemPrompt}]\n\n${directiveWithBreakdown}`;
            await ipcBridge.conversation.sendMessage.invoke({
              conversation_id: convId,
              input: fullPrompt,
              ...(opts.files?.length ? { files: opts.files } : {}),
            });
          } else {
            throw sendErr;
          }
        } else {
          throw sendErr;
        }
      }

      // Wait for stream finish or 45s inactivity timeout
      await new Promise<void>((resolve, reject) => {
        let inactivityCheck: ReturnType<typeof setInterval> | undefined;
        checkFinish = () => {
          if (finished) {
            if (inactivityCheck) clearInterval(inactivityCheck);
            resolve();
          }
        };

        if (finished) {
          resolve();
          return;
        }

        inactivityCheck = setInterval(async () => {
          if (finished) {
            clearInterval(inactivityCheck);
            resolve();
            return;
          }
          if (waitingForPermission) return;
          const timeoutMs =
            firstActivityAt === null
              ? firstTurnTimeoutMs
              : hasToolActivity && inactivityTimeoutMs > 0
                ? Math.max(inactivityTimeoutMs, 600000)
                : inactivityTimeoutMs;
          const timeoutLabel = firstActivityAt === null ? 'first-turn' : 'inactivity';
          if (timeoutMs === 0) return;
          if (Date.now() - lastActivity > timeoutMs) {
            clearInterval(inactivityCheck);
            const timeoutSec = (timeoutMs / 1000).toFixed(0);
            reject(
              new Error(`Org agent step timed out: no stream activity for ${timeoutSec}s (${timeoutLabel} timeout)`)
            );
          }
        }, 500);
      });
    } catch (err) {
      console.warn('[OrgDelegationEngine] LLM invocation warning:', err);
      runError = err instanceof Error ? err.message : String(err);
    } finally {
      unsubLiveStep?.();
      unsubscribe?.();
      if (activeKnowledgeRepoIds.length > 0) {
        await knowledgeRepo
          .setTaskRunning({ repoIds: activeKnowledgeRepoIds, isRunning: false })
          .catch((): void => undefined);
      }
    }

    if (contentCount === 0 && this.lastBackendConversationId) {
      try {
        const page = await ipcBridge.database.getConversationMessages.invoke({
          conversation_id: this.lastBackendConversationId,
          limit: 5,
        });
        const assistantMsg = page?.items?.find(
          (item) =>
            item.position === 'left' &&
            item.type === 'text' &&
            item.content &&
            typeof item.content === 'object' &&
            'content' in item.content
        );
        const msgText =
          (assistantMsg?.content as { content?: string; text?: string })?.content ??
          (assistantMsg?.content as { content?: string; text?: string })?.text;
        if (msgText) {
          collectedText.push(msgText);
          contentCount++;
        }
      } catch {}
    }

    const hasInferenceError = collectedText.some((t) => t.includes('[Inference Error:'));
    const elapsedMs = Date.now() - startedAt;

    if (contentCount > 0) {
      return collectedText.join('');
    }

    if (hasInferenceError) {
      return collectedText.join('');
    }

    const modelInfo = resolvedModel
      ? `model: ${resolvedModel.use_model} (provider: ${resolvedModel.provider_id || 'unknown'})`
      : 'no model resolved';
    const assistantInfo = assistantId ? `assistant: ${assistantId}` : 'no assistant';
    const workspaceInfo = effectiveWorkspace ? `workspace: ${effectiveWorkspace}` : 'workspace: (organization root)';
    const slowDriveWarning = OrgDelegationEngine.isSlowDrive(effectiveWorkspace)
      ? '\n[Warning: Workspace is on a virtual/slow drive (Google Drive, OneDrive, network share). Startup may be slow.]'
      : '';

    if (runError) {
      const errorMsg = `Agent "${opts.agent.name}" failed to respond (${modelInfo}, ${assistantInfo}, ${workspaceInfo}). Reason: ${runError}. Elapsed: ${(elapsedMs / 1000).toFixed(1)}s.${slowDriveWarning}`;
      console.error(`[OrgDelegationEngine] ${errorMsg}`);
      return `[Error: ${errorMsg}]`;
    }

    const noReplyMsg = `The agent finished without producing a reply (${modelInfo}, ${assistantInfo}, ${workspaceInfo}). Check the model/provider settings and the org MCP server. Elapsed: ${(elapsedMs / 1000).toFixed(1)}s.${slowDriveWarning}`;
    if (collectedText.length > 0) {
      return `${collectedText.join('')}\n\n${noReplyMsg}`;
    }
    return noReplyMsg;
  }

  private static isSlowDrive(workspacePath: string): boolean {
    if (!workspacePath) return false;
    const lower = workspacePath.toLowerCase();
    return (
      lower.includes('google drive') ||
      lower.includes('my drive') ||
      lower.includes('onedrive') ||
      lower.includes('dropbox') ||
      lower.startsWith('\\\\') ||
      lower.includes('network')
    );
  }

  /**
   * Direct 1:1 conversation with any specific agent in the organization
   */
  public async executeDirectMessage(
    agent: OrgAgentMember,
    userPrompt: string,
    workspacePath?: string,
    useRealExecution = true,
    systemPromptOverride?: string,
    conversationId?: string,
    projectId?: string,
    files?: AgentExecutionOptions['files']
  ): Promise<string> {
    if (agent.status === 'error' || agent.status === 'dormant') {
      throw new Error(`Cannot send direct message to agent "${agent.name}": agent has ${agent.status} status.`);
    }
    this.simulationMode = !useRealExecution;
    const explicitWorkspace =
      typeof workspacePath === 'string' && workspacePath.trim() !== '' && workspacePath !== 'workspace';
    const rawPath = workspacePath || agent.workspacePath || this.hierarchy.rootCeo.workspacePath;
    const resolvedPath = rawPath && rawPath !== 'workspace' ? rawPath : '';

    // If agent has a canonicalAgentId, fetch the linked assistant and use its context as system prompt
    let effectiveSystemPrompt = systemPromptOverride;
    if (!effectiveSystemPrompt && agent.canonicalAgentId) {
      try {
        const linkedAssistant = await ipcBridge.assistants.get.invoke({ id: agent.canonicalAgentId });
        if (linkedAssistant) {
          effectiveSystemPrompt = linkedAssistant.rules?.content || '';
        }
      } catch (err) {
        console.warn('[OrgDelegationEngine] Failed to fetch linked assistant for direct message:', err);
      }
    }

    this.lastToolMessages = [];
    this.updateNodeStatus?.(agent.id, 'working');
    try {
      const response = await this.runOrgAgentStep({
        agent,
        systemPrompt:
          effectiveSystemPrompt ||
          agent.systemPrompt ||
          `You are ${agent.name}, role "${agent.role}" (${agent.title || 'Team Member'}). Assigned AI Model: ${agent.model?.modelId || 'default'}. You are talking directly with the user. Answer accurately and perform tasks aligned with your expertise.`,
        userDirective: userPrompt,
        files,
        workspacePath: resolvedPath,
        onToolUpdate: (msgs) => {
          this.lastToolMessages = msgs;
          this.onToolActivity?.(msgs);
        },
        conversationId,
        workspaceExplicit: explicitWorkspace,
        projectId,
      });
      return response;
    } finally {
      this.updateNodeStatus?.(agent.id, 'recently_finished');
    }
  }

  /**
   * Primary entry point: User prompt submitted to a node (CEO / Department / Team).
   *
   * @param userPrompt - user's task directive
   * @param targetDeptId - when set, delegate directly to this department (skips Root CEO routing)
   * @param targetTeamId - when set, delegate directly to this team (Team Lead orchestrates members)
   * @param projectId - bound project folder to execute inside
   * @param useRealExecution - when false, uses synthetic simulation (default: true)
   */
  public async executeDirective(
    userPrompt: string,
    targetDeptId?: string,
    targetTeamId?: string,
    projectId?: string,
    useRealExecution = false,
    fallbackPath?: string,
    conversationId?: string,
    files?: AgentExecutionOptions['files']
  ): Promise<DelegationExecutionResult> {
    this.simulationMode = !useRealExecution;
    this.lastToolMessages = [];
    const directiveId = `dir-${Date.now()}`;
    const logs: DelegationStepLog[] = [];
    const stepToolMap = new Map<string, ToolMessage[]>();
    const recordStepTools = (stepKey: string, msgs: ToolMessage[]) => {
      stepToolMap.set(stepKey, msgs);
      const aggregated = Array.from(stepToolMap.values()).flat();
      this.lastToolMessages = aggregated;
      this.onToolActivity?.(aggregated);
    };

    const rootCeo = this.hierarchy.rootCeo;
    let delegationAborted = false;
    const addLog = (log: Omit<DelegationStepLog, 'id' | 'timestamp'>): DelegationStepLog | null => {
      if (delegationAborted) {
        return null;
      }
      if (log.depth > MAX_DELEGATION_DEPTH) {
        delegationAborted = true;
        const errorLog: DelegationStepLog = {
          ...log,
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: Date.now(),
          status: 'error',
          message: `Delegation stopped: depth ${log.depth} exceeded MAX_DELEGATION_DEPTH (${MAX_DELEGATION_DEPTH}).`,
        };
        logs.push(errorLog);
        this.emitStep(errorLog);
        return errorLog;
      }
      const fullLog: DelegationStepLog = {
        ...log,
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: Date.now(),
      };
      logs.push(fullLog);
      this.emitStep(fullLog);
      return fullLog;
    };

    // Step 1: User -> Root CEO
    const currentMasterRoot = rootCeo.workspacePath || (await ipcBridge.org.getMasterRoot().catch(() => '')) || '';
    if (!this.simulationMode && !currentMasterRoot) {
      const errorMsg =
        'No organization master root is configured. Please select or configure a master root folder first so I can inspect and organize your workspaces.';
      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: 'User / Executive Board',
        toRole: 'User',
        message: errorMsg,
        status: 'working',
      });
      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: errorMsg,
        involvedDepartmentIds: [],
        involvedTeamIds: [],
      };
    }

    addLog({
      depth: 1,
      fromName: 'User / Executive Board',
      fromRole: 'User',
      toName: rootCeo.ceoAgent.name,
      toRole: 'Root CEO',
      message: `Directive received: "${userPrompt}"`,
      status: 'working',
    });

    this.updateNodeStatus?.('root-ceo', 'working');

    if (targetDeptId) {
      const dept = this.hierarchy.departments.find((d) => d.id === targetDeptId);
      if (dept && dept.status === 'error') {
        const errorMsg = `Cannot delegate to department "${dept.name}": department has error status due to out-of-scope workspace.`;
        addLog({
          depth: 1,
          fromName: 'System Guard',
          fromRole: 'System',
          toName: rootCeo.ceoAgent.name,
          toRole: 'Root CEO',
          message: errorMsg,
          status: 'error',
        });
        return {
          success: false,
          directiveId,
          userPrompt,
          logs,
          finalSynthesis: `Error: ${errorMsg}`,
          involvedDepartmentIds: [targetDeptId],
          involvedTeamIds: [],
        };
      }
    }

    if (projectId) {
      const proj = this.projects.find((p) => p.id === projectId);
      if (proj && proj.status === 'dormant') {
        const errorMsg = `Cannot delegate to project "${proj.name}": project is dormant due to out-of-scope workspace.`;
        addLog({
          depth: 1,
          fromName: 'System Guard',
          fromRole: 'System',
          toName: rootCeo.ceoAgent.name,
          toRole: 'Root CEO',
          message: errorMsg,
          status: 'error',
        });
        return {
          success: false,
          directiveId,
          userPrompt,
          logs,
          finalSynthesis: `Error: ${errorMsg}`,
          involvedDepartmentIds: proj.departmentId ? [proj.departmentId] : [],
          involvedTeamIds: proj.teamIds || [],
        };
      }
    }

    // -------------------------------------------------------------
    // Intent check 0: Folder / Workspace Access Inquiry
    // -------------------------------------------------------------
    // Let the Root CEO inspect attached files before applying any text-only shortcuts.
    const routingPrompt = files?.length ? '' : userPrompt;
    const folderInquiryMatch = routingPrompt.match(
      /(?:how\s+(?:can|do)\s+i\s+.*(?:folder|directory|files|workspace)|(?:give|set|attach|bind|provide|load)\s+(?:you\s+)?(?:a\s+)?(?:folder|directory|workspace))/i
    );
    if (folderInquiryMatch) {
      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: 'User / Executive Board',
        toRole: 'User',
        message: 'Providing instructions for binding local organization folder.',
        status: 'completed',
      });
      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      const boundPath = rootCeo.workspacePath;
      const explanation = boundPath
        ? `Global Organization CEO: Our organization is currently bound to the folder:\n\`${boundPath}\`\n\nTo change or update the root folder:\n1. Click the **"Bind Folder"** button right next to the model selector in the bottom chat bar (or in the header).\n2. Alternatively, switch to **🗺️ 2D Canvas**, click on **Root CEO**, and select **Edit** to configure the directory path.\n\nAll departments and teams automatically inherit this directory as their working root!`
        : `Global Organization CEO: You can give me and our AI bots full access to your organization's files in two quick ways:\n\n1. **Bottom Chat Bar**: Click the **"Bind Folder"** button right next to the model selector at the bottom of this chat bar.\n2. **Top Header**: Click the folder button next to my title in the header above.\n3. **2D Canvas View**: Switch to the **🗺️ 2D Canvas**, click on **Root CEO** (or any Department / Team), and select **Edit** to set its workspace folder.\n\nOnce bound, our AI agents can read docs, analyze codebases, create projects, and perform work directly inside that directory!`;

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: explanation,
        involvedDepartmentIds: [],
        involvedTeamIds: [],
      };
    }

    // -------------------------------------------------------------
    // Intent check 0B: Department Decommission / Removal Request
    // -------------------------------------------------------------
    const deleteDeptIntent = extractDepartmentDeletionIntent(routingPrompt, this.hierarchy.departments);
    if (deleteDeptIntent && deleteDeptIntent.department) {
      const targetDept = deleteDeptIntent.department;
      this.hierarchy.departments = this.hierarchy.departments.filter((d) => d.id !== targetDept.id);

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: 'Executive Operations',
        toRole: 'Chief of Staff',
        message: `Decommissioning department "${targetDept.name}" and unlinking its resources.`,
        status: 'completed',
      });

      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: `Global Organization CEO: I have decommissioned the "${targetDept.name}" department and unlinked its associated resources.`,
        involvedDepartmentIds: [targetDept.id],
        involvedTeamIds: [],
        deletedDepartmentIds: [targetDept.id],
      };
    }

    // -------------------------------------------------------------
    // Intent check 0C: Project Discovery & Batch Creation Request
    // -------------------------------------------------------------
    const batchOrDiscovery = extractProjectDiscoveryOrBatchIntent(
      routingPrompt,
      this.hierarchy.departments,
      targetDeptId,
      rootCeo.workspacePath,
      fallbackPath
    );
    if (batchOrDiscovery) {
      const targetDept = batchOrDiscovery.targetDepartment;
      let targetFolder = batchOrDiscovery.folderPath;
      let createdProjects: OrgProject[] = [];
      const createdTeams: Array<{ departmentId: string; team: OrgTeamNode }> = [];

      if (batchOrDiscovery.type === 'discover') {
        if (!targetFolder) {
          addLog({
            depth: 1,
            fromName: rootCeo.ceoAgent.name,
            fromRole: 'Root CEO',
            toName: 'User / Executive Board',
            toRole: 'User',
            message: `Department "${targetDept.name}" requested project discovery but no workspace folder is bound yet.`,
            status: 'completed',
          });
          return {
            success: false,
            directiveId,
            userPrompt,
            logs,
            finalSynthesis: `Global Organization CEO: I am ready to scan and discover all apps and projects for the "${targetDept.name}" department. Please specify or bind the folder path to scan (e.g. 'search projects in G:\\My Drive\\Life\\Money\\Apps').`,
            involvedDepartmentIds: [targetDept.id],
            involvedTeamIds: [],
          };
        }

        addLog({
          depth: 1,
          fromName: rootCeo.ceoAgent.name,
          fromRole: 'Root CEO',
          toName: targetDept.departmentCeoAgent.name,
          toRole: 'Department CEO',
          message: `Scanning workspace folder "${targetFolder}" to discover projects for department "${targetDept.name}".`,
          status: 'working',
        });

        // Ensure department has at least one active team to lead these projects
        let defaultTeam = targetDept.teams.find((t) => t.name.toLowerCase() === 'core') || targetDept.teams[0];
        if (!defaultTeam) {
          defaultTeam = createTeamShell(targetDept.id, 'Core');
          defaultTeam.workspacePath = targetFolder;
          targetDept.teams.push(defaultTeam);
          createdTeams.push({ departmentId: targetDept.id, team: defaultTeam });
        } else if (targetFolder && !defaultTeam.workspacePath) {
          defaultTeam.workspacePath = targetFolder;
        }

        let discovered: Array<{ name: string; path: string; description?: string }> = [];
        try {
          discovered = await ipcBridge.org.discoverProjects(targetFolder);
        } catch {
          discovered = [];
        }

        // If no projects found in targetFolder, try fallbackPath from conversation history
        if (discovered.length === 0 && fallbackPath && fallbackPath !== targetFolder) {
          try {
            const fallbackDiscovered = await ipcBridge.org.discoverProjects(fallbackPath);
            if (fallbackDiscovered.length > 0) {
              targetFolder = fallbackPath;
              discovered = fallbackDiscovered;
            }
          } catch {
            // ignore
          }
        }

        if (discovered.length > 0) {
          createdProjects = discovered.map((p, idx) => ({
            id: `proj-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 5)}`,
            name: p.name,
            departmentId: targetDept.id,
            teamIds: targetDept.teams.length > 0 ? [targetDept.teams[0].id] : [],
            description: p.description || `Discovered project from "${p.path}"`,
            status: 'active',
            path: p.path,
            workspacePath: p.path,
          }));

          for (const proj of createdProjects) {
            targetDept.linkedProjects.push({ id: proj.id, name: proj.name, path: proj.path });
          }

          // Persist targetFolder as department and root workspace
          targetDept.workspacePath = targetFolder;
          if (!rootCeo.workspacePath) {
            rootCeo.workspacePath = targetFolder;
          }

          addLog({
            depth: 2,
            fromName: targetDept.departmentCeoAgent.name,
            fromRole: 'Department CEO',
            toName: 'User / Executive Board',
            toRole: 'User',
            message: `Discovered and registered ${createdProjects.length} projects under department "${targetDept.name}".`,
            status: 'completed',
          });

          this.updateNodeStatus?.('root-ceo', 'recently_finished');

          return {
            success: true,
            directiveId,
            userPrompt,
            logs,
            finalSynthesis: `Global Organization CEO: I have scanned \`${targetFolder}\` and established ${createdProjects.length} projects under the "${targetDept.name}" department:\n\n${createdProjects.map((p) => `• **${p.name}** (\`${p.path}\`)`).join('\n')}\n\nYou can now chat under any project on the sidebar specifically with its project head.`,
            involvedDepartmentIds: [targetDept.id],
            involvedTeamIds: targetDept.teams.map((t) => t.id),
            createdProjects,
            createdTeams: createdTeams.length > 0 ? createdTeams : undefined,
            updatedDepartment: { departmentId: targetDept.id, patch: { workspacePath: targetFolder } },
            updatedRootCeoWorkspace: targetFolder,
          };
        } else if (!this.simulationMode) {
          addLog({
            depth: 2,
            fromName: targetDept.departmentCeoAgent.name,
            fromRole: 'Department CEO',
            toName: 'User / Executive Board',
            toRole: 'User',
            message: `Scanned folder "${targetFolder}" but no app or project subdirectories were found.`,
            status: 'completed',
          });
          return {
            success: false,
            directiveId,
            userPrompt,
            logs,
            finalSynthesis: `Global Organization CEO: I scanned \`${targetFolder}\`, but did not find any app directories. Please check that the folder path is correct (e.g. 'search projects in G:\\My Drive\\Life\\Money\\Apps').`,
            involvedDepartmentIds: [targetDept.id],
            involvedTeamIds: [],
          };
        } else if (this.simulationMode) {
          const sampleProjects = ['Web App', 'API Service', 'Mobile Client'];
          createdProjects = sampleProjects.map((name, idx) => {
            const projPath = getDefaultProjectPath(targetFolder, name);
            return {
              id: `proj-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 5)}`,
              name,
              departmentId: targetDept.id,
              teamIds: targetDept.teams.length > 0 ? [targetDept.teams[0].id] : [],
              description: `Project initialized in "${targetFolder}"`,
              status: 'active',
              path: projPath,
              workspacePath: projPath,
            };
          });

          for (const proj of createdProjects) {
            targetDept.linkedProjects.push({ id: proj.id, name: proj.name, path: proj.path });
          }

          targetDept.workspacePath = targetFolder;
          if (!rootCeo.workspacePath) {
            rootCeo.workspacePath = targetFolder;
          }

          addLog({
            depth: 2,
            fromName: targetDept.departmentCeoAgent.name,
            fromRole: 'Department CEO',
            toName: 'User / Executive Board',
            toRole: 'User',
            message: `Initialized ${createdProjects.length} projects under department "${targetDept.name}".`,
            status: 'completed',
          });

          this.updateNodeStatus?.('root-ceo', 'recently_finished');

          return {
            success: true,
            directiveId,
            userPrompt,
            logs,
            finalSynthesis: `Global Organization CEO: Initialized ${createdProjects.length} projects under the "${targetDept.name}" department in \`${targetFolder}\`:\n\n${createdProjects.map((p) => `• **${p.name}** (\`${p.path}\`)`).join('\n')}\n\nYou can now chat under any project on the sidebar specifically with its project head.`,
            involvedDepartmentIds: [targetDept.id],
            involvedTeamIds: targetDept.teams.map((t) => t.id),
            createdProjects,
            createdTeams: createdTeams.length > 0 ? createdTeams : undefined,
            updatedDepartment: { departmentId: targetDept.id, patch: { workspacePath: targetFolder } },
            updatedRootCeoWorkspace: targetFolder,
          };
        }
      } else if (batchOrDiscovery.type === 'batch_create' && batchOrDiscovery.projectNames) {
        let defaultTeam = targetDept.teams.find((t) => t.name.toLowerCase() === 'core') || targetDept.teams[0];
        if (!defaultTeam && targetFolder) {
          defaultTeam = createTeamShell(targetDept.id, 'Core');
          defaultTeam.workspacePath = targetFolder;
          targetDept.teams.push(defaultTeam);
          createdTeams.push({ departmentId: targetDept.id, team: defaultTeam });
        } else if (defaultTeam && targetFolder && !defaultTeam.workspacePath) {
          defaultTeam.workspacePath = targetFolder;
        }
        createdProjects = batchOrDiscovery.projectNames.map((name, idx) => {
          const projPath = targetFolder ? getDefaultProjectPath(targetFolder, name) : undefined;
          return {
            id: `proj-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 5)}`,
            name,
            departmentId: targetDept.id,
            teamIds: targetDept.teams.length > 0 ? [targetDept.teams[0].id] : [],
            description: `Project initialized via Root CEO directive: "${userPrompt}"`,
            status: 'active',
            path: projPath,
            workspacePath: projPath,
          };
        });

        for (const proj of createdProjects) {
          targetDept.linkedProjects.push({ id: proj.id, name: proj.name, path: proj.path });
        }

        if (targetFolder) {
          targetDept.workspacePath = targetFolder;
          if (!rootCeo.workspacePath) {
            rootCeo.workspacePath = targetFolder;
          }
        }

        addLog({
          depth: 1,
          fromName: rootCeo.ceoAgent.name,
          fromRole: 'Root CEO',
          toName: targetDept.departmentCeoAgent.name,
          toRole: 'Department CEO',
          message: `Provisioned ${createdProjects.length} projects in department "${targetDept.name}".`,
          status: 'completed',
        });

        this.updateNodeStatus?.('root-ceo', 'recently_finished');

        return {
          success: true,
          directiveId,
          userPrompt,
          logs,
          finalSynthesis: `Global Organization CEO: Provisioned ${createdProjects.length} projects in "${targetDept.name}":\n\n${createdProjects.map((p) => `• **${p.name}**`).join('\n')}`,
          involvedDepartmentIds: [targetDept.id],
          involvedTeamIds: targetDept.teams.map((t) => t.id),
          createdProjects,
          createdTeams: createdTeams.length > 0 ? createdTeams : undefined,
          updatedDepartment: targetFolder
            ? { departmentId: targetDept.id, patch: { workspacePath: targetFolder } }
            : undefined,
          updatedRootCeoWorkspace: targetFolder && !rootCeo.workspacePath ? targetFolder : undefined,
        };
      }
    }

    // -------------------------------------------------------------
    // Intent check A: Direct Department Creation Request
    // -------------------------------------------------------------
    const deptIntent = extractDepartmentCreationIntent(routingPrompt);
    if (deptIntent && deptIntent.name) {
      const deptName = deptIntent.name;
      const newDept = createDepartmentShell(deptName);
      if (deptIntent.workspacePath) {
        newDept.workspacePath = deptIntent.workspacePath;
        if (!rootCeo.workspacePath) {
          rootCeo.workspacePath = deptIntent.workspacePath;
        }
      } else if (rootCeo.workspacePath) {
        newDept.workspacePath = getDefaultDeptPath(rootCeo.workspacePath, deptName);
      }

      // Auto-provision default Core team if none exists so department is immediately operational
      let defaultTeam = newDept.teams.find((t) => t.name.toLowerCase() === 'core');
      if (!defaultTeam) {
        defaultTeam = createTeamShell(newDept.id, 'Core');
        if (newDept.workspacePath) {
          defaultTeam.workspacePath = newDept.workspacePath;
        }
        newDept.teams.push(defaultTeam);
      }
      const createdTeams = [{ departmentId: newDept.id, team: defaultTeam }];

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: 'Executive Operations',
        toRole: 'Chief of Staff',
        message: `Instantiating new department "${deptName}" with dedicated Department Head and core execution team.`,
        status: 'working',
      });

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: 'User / Executive Board',
        toRole: 'User',
        message: `Department "${deptName}" successfully instantiated. Ready for team configurations and project assignments.`,
        status: 'completed',
      });

      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: `Global Organization CEO: I have established the "${deptName}" department with a dedicated Department Head. You can now configure sub-teams, bind workspaces, or issue directives to this department.`,
        involvedDepartmentIds: [newDept.id],
        involvedTeamIds: [defaultTeam.id],
        createdDepartments: [newDept],
        createdTeams,
        updatedDepartment: newDept.workspacePath
          ? { departmentId: newDept.id, patch: { workspacePath: newDept.workspacePath } }
          : undefined,
        updatedRootCeoWorkspace: !rootCeo.workspacePath && newDept.workspacePath ? newDept.workspacePath : undefined,
      };
    }

    // -------------------------------------------------------------
    // Intent check B: Direct Team Creation Request
    // -------------------------------------------------------------
    const teamIntent = extractTeamCreationIntent(routingPrompt, this.hierarchy.departments, targetDeptId);
    if (teamIntent && teamIntent.name && teamIntent.department) {
      const explicitTeamName = teamIntent.name;
      const explicitDeptTarget = teamIntent.department;
      let newTeam = explicitDeptTarget.teams.find((t) => t.name.toLowerCase() === explicitTeamName.toLowerCase());
      const isNew = !newTeam;
      if (!newTeam) {
        newTeam = createTeamShell(explicitDeptTarget.id, explicitTeamName);
        if (rootCeo.workspacePath) {
          newTeam.workspacePath = getDefaultTeamPath(rootCeo.workspacePath, explicitDeptTarget.name, explicitTeamName);
        }
        explicitDeptTarget.teams.push(newTeam);
      }

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: explicitDeptTarget.departmentCeoAgent.name,
        toRole: 'Department CEO',
        message: `Directing creation of Sub-Team "${explicitTeamName}" under ${explicitDeptTarget.name}.`,
        status: 'working',
      });

      addLog({
        depth: 2,
        fromName: explicitDeptTarget.departmentCeoAgent.name,
        fromRole: 'Department CEO',
        toName: 'User / Executive Board',
        toRole: 'User',
        message: `Sub-Team "${explicitTeamName}" ready with dedicated Team Lead.`,
        status: 'completed',
      });

      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: `Global Organization CEO: ${isNew ? 'Created' : 'Found existing'} sub-team "${explicitTeamName}" under the "${explicitDeptTarget.name}" department. Equipped with Team Lead.`,
        involvedDepartmentIds: [explicitDeptTarget.id],
        involvedTeamIds: [newTeam.id],
        createdTeams: isNew ? [{ departmentId: explicitDeptTarget.id, team: newTeam }] : undefined,
      };
    }

    // -------------------------------------------------------------
    // Intent check C: Project Creation Request
    // -------------------------------------------------------------
    const projectIntent = extractProjectCreationIntent(routingPrompt, this.hierarchy.departments, targetDeptId);
    if (projectIntent && projectIntent.name && projectIntent.department) {
      const explicitProjectName = projectIntent.name;
      const explicitProjectDeptTarget = projectIntent.department;
      const newProjectId = `proj-${Date.now()}`;
      const projectPath =
        projectIntent.workspacePath ||
        (rootCeo.workspacePath ? getDefaultProjectPath(rootCeo.workspacePath, explicitProjectName) : undefined);

      const newProject: OrgProject = {
        id: newProjectId,
        name: explicitProjectName,
        departmentId: explicitProjectDeptTarget.id,
        teamIds: explicitProjectDeptTarget.teams.length > 0 ? [explicitProjectDeptTarget.teams[0].id] : [],
        description: `Project initialized via Root CEO directive: "${userPrompt}"`,
        status: 'active',
        path: projectPath,
        workspacePath: projectPath,
      };

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: explicitProjectDeptTarget.departmentCeoAgent.name,
        toRole: 'Department CEO',
        message: `Allocating new strategic project "${explicitProjectName}" to department "${explicitProjectDeptTarget.name}".`,
        status: 'working',
      });

      addLog({
        depth: 2,
        fromName: explicitProjectDeptTarget.departmentCeoAgent.name,
        fromRole: 'Department CEO',
        toName: 'User / Executive Board',
        toRole: 'User',
        message: `Project "${explicitProjectName}" successfully registered and assigned.`,
        status: 'completed',
      });

      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: `Global Organization CEO: Project "${explicitProjectName}" has been created under department "${explicitProjectDeptTarget.name}".`,
        involvedDepartmentIds: [explicitProjectDeptTarget.id],
        involvedTeamIds: newProject.teamIds,
        createdProjects: [newProject],
      };
    }

    // -------------------------------------------------------------
    // Intent check D: Member / Specialist / Bot Creation Request
    // -------------------------------------------------------------
    const memberIntent = extractMemberCreationIntent(routingPrompt, this.hierarchy.departments);
    if (memberIntent && memberIntent.name && memberIntent.team) {
      const explicitMemberName = memberIntent.name;
      const explicitMemberRole = memberIntent.role || 'specialist';
      const explicitTeamTarget = memberIntent.team;
      // Check if user requested a specific model (e.g. "with model gpt-4o" or "using claude-3-7-sonnet")
      const modelMatch = userPrompt.match(
        /(?:with|using|model)\s+(claude-[a-z0-9.-]+|gpt-[a-z0-9.-]+|gemini-[a-z0-9.-]+|deepseek-[a-z0-9.-]+|qwen[a-z0-9.-]*)/i
      );
      const chosenModelId = modelMatch ? modelMatch[1] : 'claude-3-7-sonnet';

      const newMember = createMemberShell(
        explicitMemberName,
        explicitMemberRole,
        `${explicitMemberName} (${explicitMemberRole})`,
        explicitTeamTarget.id,
        chosenModelId
      );

      const coordName = explicitTeamTarget.hrCoordinatorAgent?.name || explicitTeamTarget.teamLeadAgent.name;
      const coordRole = explicitTeamTarget.hrCoordinatorAgent ? 'HR & Workload Coordinator' : 'Team Lead';

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: coordName,
        toRole: coordRole,
        message: `Provisioning AI bot specialist "${explicitMemberName}" [Model: ${chosenModelId}] to team "${explicitTeamTarget.name}".`,
        status: 'working',
      });

      addLog({
        depth: 2,
        fromName: coordName,
        fromRole: coordRole,
        toName: 'User / Executive Board',
        toRole: 'User',
        message: `Specialist "${explicitMemberName}" successfully on-boarded and assigned to ${explicitTeamTarget.name}.`,
        status: 'completed',
      });

      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: `Global Organization CEO: Recruited AI specialist "${explicitMemberName}" [Model: ${chosenModelId}] into team "${explicitTeamTarget.name}".`,
        involvedDepartmentIds: [explicitTeamTarget.departmentId],
        involvedTeamIds: [explicitTeamTarget.id],
        createdMembers: [{ teamId: explicitTeamTarget.id, member: newMember }],
      };
    }

    // Resolve target department / team
    let targetDept = targetDeptId ? this.hierarchy.departments.find((d) => d.id === targetDeptId) : undefined;
    let targetTeam = targetTeamId
      ? this.hierarchy.departments.flatMap((d) => d.teams).find((t) => t.id === targetTeamId)
      : undefined;

    if (targetTeam && !targetDept) {
      targetDept = this.hierarchy.departments.find((d) => d.teams.some((t) => t.id === targetTeamId));
    }
    if (targetTeam && targetDept && !targetDept.teams.some((t) => t.id === targetTeamId)) {
      targetTeam = undefined;
    }

    // Dynamic semantic matching if not explicitly targeted
    if (routingPrompt && !targetDept && !targetTeam && this.hierarchy.departments.length > 0) {
      const lower = userPrompt.toLowerCase();
      const promptTokens = lower.split(/[\s,.;:!?/\\-_()[\]{}"]+/).filter((t) => t.length >= 2);

      let bestScore = 0;
      let bestDept: OrgDepartmentNode | undefined;

      for (const dept of this.hierarchy.departments) {
        let score = 0;
        const deptName = dept.name.toLowerCase();
        const deptDesc = (dept.description || '').toLowerCase();

        // Direct department name inclusion
        if (lower.includes(deptName)) score += 50;

        // Keyword overlap with name and description
        for (const token of promptTokens) {
          if (deptName.includes(token)) score += 15;
          if (deptDesc.includes(token)) score += 8;
        }

        // Keyword overlap with teams & specialists
        for (const team of dept.teams) {
          const teamName = team.name.toLowerCase();
          if (lower.includes(teamName)) score += 25;
          for (const token of promptTokens) {
            if (teamName.includes(token)) score += 10;
          }
          for (const spec of team.specialistMembers) {
            const specTitle = (spec.title || '').toLowerCase();
            const specRole = (spec.role || '').toLowerCase();
            for (const token of promptTokens) {
              if (specTitle.includes(token) || specRole.includes(token)) score += 6;
            }
          }
        }

        // Domain synonyms fallback
        if (
          /video|youtube|media|channel|film|audio|stream/i.test(deptName) &&
          /video|youtube|media|channel|film|audio|stream/i.test(lower)
        ) {
          score += 20;
        }
        if (
          /social|marketing|growth|tweet|post|instagram|tiktok/i.test(deptName) &&
          /social|marketing|growth|tweet|post|instagram|tiktok/i.test(lower)
        ) {
          score += 20;
        }
        if (
          /app|software|engineer|tech|code|dev|program/i.test(deptName) &&
          /app|software|engineer|tech|code|dev|program/i.test(lower)
        ) {
          score += 20;
        }
        if (
          /coach|health|life|people|hr|wellness/i.test(deptName) &&
          /coach|health|life|people|hr|wellness/i.test(lower)
        ) {
          score += 20;
        }

        if (score > bestScore) {
          bestScore = score;
          bestDept = dept;
        }
      }

      if (bestScore > 0 && bestDept) {
        targetDept = bestDept;
      }
    }

    // -------------------------------------------------------------
    // -------------------------------------------------------------
    // Direct Root CEO level execution (No departments or HQ directive)
    // -------------------------------------------------------------
    const isStructureDirective =
      /\b(?:move|relocate|reassign|change)\b.*\bdepartment\b/i.test(userPrompt) ||
      /(?:create|add|new|setup|set\s+up|build|register|search|find|scan|import|discover|recruit|hire)\s+.*?\b(?:projects?|depar?t?ments?|sub-?teams?|teams?|specialists?|members?|bots?|agents?)\b/i.test(
        userPrompt
      ) ||
      /\b(?:projects?|sub-?teams?|teams?|specialists?|members?)\b.*?\b(?:in|under|to|for)\s+(?:this|the|that|our|current)?\s*depar?t?ments?/i.test(
        userPrompt
      );

    if (files?.length || !targetDept || isStructureDirective) {
      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: rootCeo.chiefOfStaffAgent?.name || 'Chief of Staff',
        toRole: 'Executive Operations',
        message: `Analyzing executive mandate at Global HQ level: "${userPrompt}"`,
        status: 'working',
      });

      const deptSummary = this.hierarchy.departments
        .map((d) => `- ${d.name} (id: ${d.id}, teams: ${d.teams.map((t) => t.name).join(', ') || 'none'})`)
        .join('\n');

      const ceoSystemPrompt = getCeoToolSystemPrompt(rootCeo.workspacePath || '', deptSummary);

      let ceoSynthesis = '';
      if (!this.simulationMode) {
        try {
          ceoSynthesis = await this.runOrgAgentStep({
            agent: rootCeo.ceoAgent,
            systemPrompt: ceoSystemPrompt,
            userDirective: userPrompt,
            files,
            workspacePath: rootCeo.workspacePath || '',
            onToolUpdate: (msgs) => recordStepTools('ceo', msgs),
            conversationId,
          });
        } catch {
          ceoSynthesis = `Executive strategic roadmap formulated by ${rootCeo.ceoAgent.name}.`;
        }
      } else {
        await new Promise((resolve) => setTimeout(resolve, 800));
        ceoSynthesis = `Global Organization CEO: Executive directive acknowledged for "${userPrompt}". I have evaluated the organizational requirements. You can instruct me to instantiate departments (e.g. 'Create department Engineering') or use the '+ Add Department' button on the canvas to begin building the team structure.`;
      }

      const { actions, cleanText } = parseOrgActions(ceoSynthesis);
      const createdDepartments: OrgDepartmentNode[] = [];
      const createdTeams: Array<{ departmentId: string; team: OrgTeamNode }> = [];
      const createdProjects: OrgProject[] = [];
      const createdMembers: Array<{ teamId: string; member: OrgAgentMember }> = [];
      const involvedDepartmentIds: string[] = [];
      const involvedTeamIds: string[] = [];

      for (const action of actions) {
        if (action.action === 'create_department' && action.name?.trim()) {
          const deptName = action.name.trim();
          const existing = this.hierarchy.departments.find((d) => d.name.toLowerCase() === deptName.toLowerCase());
          if (!existing) {
            const newDept = createDepartmentShell(deptName);
            if (action.workspacePath) {
              if (rootCeo.workspacePath) {
                const check = await validateOrgFolder(action.workspacePath, rootCeo.workspacePath, 'department');
                if (!check.valid) {
                  addLog({
                    depth: 1,
                    fromName: rootCeo.ceoAgent.name,
                    fromRole: 'Root CEO',
                    toName: 'Security Guard',
                    toRole: 'Security',
                    message: `Security rejection: folder "${action.workspacePath}" is outside organization root "${rootCeo.workspacePath}".`,
                    status: 'error',
                  });
                  continue;
                }
                newDept.workspacePath = check.resolvedPath || action.workspacePath;
              } else {
                continue;
              }
            } else if (rootCeo.workspacePath) {
              newDept.workspacePath = getDefaultDeptPath(rootCeo.workspacePath, deptName);
            }
            if (action.description) {
              newDept.description = action.description;
            }
            createdDepartments.push(newDept);
            this.hierarchy.departments.push(newDept);
            involvedDepartmentIds.push(newDept.id);
            addLog({
              depth: 1,
              fromName: rootCeo.ceoAgent.name,
              fromRole: 'Root CEO',
              toName: 'Executive Operations',
              toRole: 'Chief of Staff',
              message: `Instantiating new department "${deptName}" via executive action.`,
              status: 'working',
            });
            addLog({
              depth: 1,
              fromName: rootCeo.ceoAgent.name,
              fromRole: 'Root CEO',
              toName: 'User / Executive Board',
              toRole: 'User',
              message: `Department "${deptName}" successfully instantiated.`,
              status: 'completed',
            });
          }
        } else if (action.action === 'create_team' && action.name?.trim()) {
          const teamName = action.name.trim();
          const deptQuery = (action.department || '').toLowerCase();
          const targetDeptCandidate =
            this.hierarchy.departments.find(
              (d) =>
                d.id.toLowerCase() === deptQuery ||
                d.name.toLowerCase() === deptQuery ||
                d.name.toLowerCase().includes(deptQuery) ||
                (deptQuery && deptQuery.includes(d.name.toLowerCase()))
            ) ||
            (this.hierarchy.departments.length > 0
              ? this.hierarchy.departments[this.hierarchy.departments.length - 1]
              : undefined);

          if (targetDeptCandidate) {
            const newTeam = createTeamShell(targetDeptCandidate.id, teamName);
            const parentScope = targetDeptCandidate.workspacePath || rootCeo.workspacePath;
            if (action.workspacePath) {
              if (parentScope) {
                const check = await validateOrgFolder(action.workspacePath, parentScope, 'team');
                if (!check.valid) {
                  addLog({
                    depth: 1,
                    fromName: rootCeo.ceoAgent.name,
                    fromRole: 'Root CEO',
                    toName: 'Security Guard',
                    toRole: 'Security',
                    message: `Security rejection: folder "${action.workspacePath}" is outside parent scope "${parentScope}".`,
                    status: 'error',
                  });
                  continue;
                }
                newTeam.workspacePath = check.resolvedPath || action.workspacePath;
              } else {
                continue;
              }
            } else if (rootCeo.workspacePath) {
              newTeam.workspacePath = getDefaultTeamPath(rootCeo.workspacePath, targetDeptCandidate.name, teamName);
            }
            if (action.description) {
              newTeam.description = action.description;
            }
            targetDeptCandidate.teams.push(newTeam);
            createdTeams.push({ departmentId: targetDeptCandidate.id, team: newTeam });
            involvedDepartmentIds.push(targetDeptCandidate.id);
            involvedTeamIds.push(newTeam.id);
            addLog({
              depth: 1,
              fromName: rootCeo.ceoAgent.name,
              fromRole: 'Root CEO',
              toName: targetDeptCandidate.departmentCeoAgent.name,
              toRole: 'Department CEO',
              message: `Creating sub-team "${teamName}" in department "${targetDeptCandidate.name}".`,
              status: 'completed',
            });
          }
        } else if (action.action === 'create_project' && action.name?.trim()) {
          const projName = action.name.trim();
          const deptQuery = (action.department || '').toLowerCase();
          const targetDeptCandidate =
            (deptQuery
              ? this.hierarchy.departments.find(
                  (d) =>
                    d.id.toLowerCase() === deptQuery ||
                    d.name.toLowerCase() === deptQuery ||
                    d.name.toLowerCase().includes(deptQuery) ||
                    (deptQuery && deptQuery.includes(d.name.toLowerCase()))
                )
              : undefined) ||
            targetDept ||
            (this.hierarchy.departments.length > 0
              ? this.hierarchy.departments[this.hierarchy.departments.length - 1]
              : undefined);

          if (targetDeptCandidate) {
            const parentScope = targetDeptCandidate.workspacePath || rootCeo.workspacePath;
            let newProjPath: string | undefined = undefined;
            if (action.workspacePath) {
              if (parentScope) {
                const check = await validateOrgFolder(action.workspacePath, parentScope, 'project');
                if (!check.valid) {
                  addLog({
                    depth: 1,
                    fromName: rootCeo.ceoAgent.name,
                    fromRole: 'Root CEO',
                    toName: 'Security Guard',
                    toRole: 'Security',
                    message: `Security rejection: folder "${action.workspacePath}" is outside department scope "${parentScope}".`,
                    status: 'error',
                  });
                  continue;
                }
                newProjPath = check.resolvedPath || action.workspacePath;
              } else {
                continue;
              }
            } else if (rootCeo.workspacePath) {
              newProjPath = getDefaultProjectPath(rootCeo.workspacePath, projName);
            }
            const newProj: OrgProject = {
              id: `proj-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
              name: projName,
              departmentId: targetDeptCandidate.id,
              teamIds: targetDeptCandidate.teams.length > 0 ? [targetDeptCandidate.teams[0].id] : [],
              description: action.description || `Project initialized via Root CEO directive: "${userPrompt}"`,
              status: 'active',
              path: newProjPath,
              workspacePath: newProjPath,
            };
            createdProjects.push(newProj);
            targetDeptCandidate.linkedProjects.push({ id: newProj.id, name: newProj.name, path: newProj.path });
            involvedDepartmentIds.push(targetDeptCandidate.id);
            addLog({
              depth: 1,
              fromName: rootCeo.ceoAgent.name,
              fromRole: 'Root CEO',
              toName: targetDeptCandidate.departmentCeoAgent.name,
              toRole: 'Department CEO',
              message: `Allocating new strategic project "${projName}" to department "${targetDeptCandidate.name}".`,
              status: 'completed',
            });
          }
        } else if (action.action === 'create_member' && action.name?.trim()) {
          const memberName = action.name.trim();
          const teamQuery = (action.team || '').toLowerCase();
          const allTeams = this.hierarchy.departments.flatMap((d) => d.teams);
          const targetTeamCandidate =
            allTeams.find(
              (t) =>
                t.id.toLowerCase() === teamQuery ||
                t.name.toLowerCase() === teamQuery ||
                t.name.toLowerCase().includes(teamQuery) ||
                (teamQuery && teamQuery.includes(t.name.toLowerCase()))
            ) || (allTeams.length > 0 ? allTeams[0] : undefined);

          if (targetTeamCandidate) {
            const newMember = createMemberShell(
              memberName,
              action.role || 'specialist',
              action.title || `${memberName} (${action.role || 'specialist'})`,
              targetTeamCandidate.id
            );
            targetTeamCandidate.specialistMembers.push(newMember);
            createdMembers.push({ teamId: targetTeamCandidate.id, member: newMember });
            involvedDepartmentIds.push(targetTeamCandidate.departmentId);
            involvedTeamIds.push(targetTeamCandidate.id);
            addLog({
              depth: 2,
              fromName: targetTeamCandidate.teamLeadAgent.name,
              fromRole: 'Team Lead',
              toName: 'Executive Operations',
              toRole: 'Operations',
              message: `Recruited specialist "${memberName}" into team "${targetTeamCandidate.name}".`,
              status: 'completed',
            });
          }
        }
      }

      const displaySynthesis =
        cleanText ||
        (actions.length > 0
          ? `Global Organization CEO: Executed organizational restructuring (${actions.map((a) => `${a.action}: ${a.name}`).join(', ')}).`
          : ceoSynthesis);

      addLog({
        depth: 1,
        fromName: rootCeo.ceoAgent.name,
        fromRole: 'Root CEO',
        toName: 'User / Executive Board',
        toRole: 'User',
        message: displaySynthesis,
        status: 'completed',
      });

      this.updateNodeStatus?.('root-ceo', 'recently_finished');

      return {
        success: true,
        directiveId,
        userPrompt,
        logs,
        finalSynthesis: displaySynthesis,
        involvedDepartmentIds,
        involvedTeamIds,
        createdDepartments: createdDepartments.length > 0 ? createdDepartments : undefined,
        createdTeams: createdTeams.length > 0 ? createdTeams : undefined,
        createdProjects: createdProjects.length > 0 ? createdProjects : undefined,
        createdMembers: createdMembers.length > 0 ? createdMembers : undefined,
        backendConversationId: this.lastBackendConversationId,
        toolMessages: this.lastToolMessages.length > 0 ? this.lastToolMessages : undefined,
      };
    }

    // Bound folder for execution context: project folder > team folder > department folder
    const foundProject = projectId
      ? this.projects.find((p) => p.id === projectId) || targetDept.linkedProjects.find((p) => p.id === projectId)
      : undefined;
    const targetProjectPath = foundProject
      ? ('workspacePath' in foundProject ? (foundProject as OrgProject).workspacePath : undefined) || foundProject.path
      : undefined;
    const projectFolder = targetProjectPath || targetTeam?.workspacePath || targetDept.workspacePath || '';

    // Step 2: Root CEO -> Department CEO
    addLog({
      depth: 2,
      fromName: rootCeo.ceoAgent.name,
      fromRole: 'Root CEO',
      toName: targetDept.departmentCeoAgent.name,
      toRole: 'Department CEO',
      message: `Assigning mandate to ${targetDept.name}: "${userPrompt}"`,
      status: 'working',
    });

    this.updateNodeStatus?.(targetDept.departmentCeoAgent.id, 'working');
    this.updateNodeStatus?.(targetDept.id, 'department_standby');

    // Resolve target team (first team of dept unless explicitly targeted)
    let newlyCreatedTeams: Array<{ departmentId: string; team: OrgTeamNode }> | undefined;
    if (!targetTeam) {
      targetTeam = targetDept.teams[0];
    }
    if (!targetTeam) {
      targetTeam = createTeamShell(targetDept.id, 'Core');
      targetTeam.workspacePath = projectFolder || targetDept.workspacePath;
      targetDept.teams.push(targetTeam);
      newlyCreatedTeams = [{ departmentId: targetDept.id, team: targetTeam }];
      addLog({
        depth: 2,
        fromName: targetDept.departmentCeoAgent.name,
        fromRole: 'Department CEO',
        toName: rootCeo.ceoAgent.name,
        toRole: 'Root CEO',
        message: `Department ${targetDept.name} established core execution team "Core" to lead work.`,
        status: 'working',
      });
    }

    // Department CEO -> Team Lead
    addLog({
      depth: 2,
      fromName: targetDept.departmentCeoAgent.name,
      fromRole: 'Department CEO',
      toName: targetTeam.teamLeadAgent.name,
      toRole: 'Team CEO / Manager',
      message: `Translating directive into sprint work for ${targetTeam.name} (folder: ${projectFolder || 'unbound'}).`,
      status: 'delegating',
    });

    this.updateNodeStatus?.(targetDept.id, 'department_standby');
    this.updateNodeStatus?.(targetDept.departmentCeoAgent.id, 'department_standby');
    this.updateNodeStatus?.(targetTeam.teamLeadAgent.id, 'working');
    this.updateNodeStatus?.(targetTeam.id, 'department_standby');

    const backendTeamId =
      (foundProject && 'backendTeamId' in foundProject ? (foundProject as OrgProject).backendTeamId : undefined) ||
      targetTeam?.backendTeamId;

    const specialistOutputs: string[] = [];

    if (backendTeamId) {
      const teamDisplayName =
        targetTeam?.name ||
        (foundProject && 'name' in foundProject ? (foundProject as OrgProject).name : 'Project Team');

      addLog({
        depth: 3,
        fromName: targetDept.departmentCeoAgent.name,
        fromRole: 'Department CEO',
        toName: teamDisplayName,
        toRole: 'AionCore Team Lead',
        message: `Forwarding directive to AionCore team "${teamDisplayName}" (ID: ${backendTeamId}): "${userPrompt}"`,
        status: 'working',
      });

      this.updateNodeStatus?.(targetTeam?.id || targetDept.id, 'working');

      try {
        const orgProj = foundProject && 'context' in foundProject ? (foundProject as OrgProject) : undefined;
        const projKnowledge = await resolveEntityKnowledgeInstructions({
          memberKey: targetTeam?.teamLeadAgent?.id ? `org:${targetTeam.teamLeadAgent.id}` : undefined,
          memberName: teamDisplayName,
          projectId: orgProj?.id || foundProject?.id,
          projectRepoIds: orgProj?.context?.repos,
        });
        const knowledge = await buildOrgTeamKnowledge(backendTeamId);
        const instructions = knowledge || projKnowledge.instructions;
        const teamDirective = instructions ? `${instructions}\n\n---\n${userPrompt}` : userPrompt;
        await ipcBridge.team.sendMessage.invoke({
          team_id: backendTeamId,
          input: teamDirective,
        });

        this.updateNodeStatus?.(targetTeam?.id || targetDept.id, 'recently_finished');
        const completionMsg = `Dispatched directive to team "${teamDisplayName}". Execution scheduled via AionCore team engine.`;
        addLog({
          depth: 4,
          fromName: teamDisplayName,
          fromRole: 'AionCore Team Lead',
          toName: targetDept.departmentCeoAgent.name,
          toRole: 'Department CEO',
          message: completionMsg,
          status: 'completed',
        });
        specialistOutputs.push(completionMsg);
      } catch (err) {
        this.updateNodeStatus?.(targetTeam?.id || targetDept.id, 'error');
        const errMsg = `Failed to forward directive to team "${teamDisplayName}": ${err instanceof Error ? err.message : String(err)}`;
        addLog({
          depth: 4,
          fromName: teamDisplayName,
          fromRole: 'AionCore Team Lead',
          toName: targetDept.departmentCeoAgent.name,
          toRole: 'Department CEO',
          message: errMsg,
          status: 'error',
        });
        throw err;
      }
    } else {
      // Team Lead -> Specialists (legacy plain-conversation path)
      const coordName = targetTeam.hrCoordinatorAgent?.name || targetTeam.teamLeadAgent.name;
      const coordRole = targetTeam.hrCoordinatorAgent ? 'HR & Workload Coordinator' : 'Team Lead';
      addLog({
        depth: 3,
        fromName: coordName,
        fromRole: coordRole,
        toName: targetTeam.specialistMembers.map((s) => s.name).join(', ') || 'Specialists',
        toRole: 'Specialist Roster',
        message: `Assigning execution across ${targetTeam.specialistMembers.length} specialists inside ${projectFolder || 'workspace'}...`,
        status: 'working',
      });

      if (targetTeam.hrCoordinatorAgent) {
        this.updateNodeStatus?.(targetTeam.hrCoordinatorAgent.id, 'department_standby');
      }
      this.updateNodeStatus?.(targetTeam.id, 'department_standby');

      // Specialist or Team Lead execution
      if (targetTeam.specialistMembers.length === 0) {
        const leadAgent = targetTeam.teamLeadAgent || targetDept.departmentCeoAgent;
        this.updateNodeStatus?.(leadAgent.id, 'working');
        addLog({
          depth: 4,
          fromName: targetDept.departmentCeoAgent.name,
          fromRole: 'Department CEO',
          toName: leadAgent.name,
          toRole: leadAgent.title || 'Team Manager',
          message: `Executing deliverable in project workspace "${targetTeam.linkedProjectName || projectFolder || 'Main'}"...`,
          status: 'working',
        });
        // If team lead has a canonicalAgentId, fetch linked assistant's context for system prompt
        let leadSystemPrompt =
          leadAgent.systemPrompt ||
          `You are ${leadAgent.name}, Team Lead for "${targetTeam.name}".
Project workspace: "${projectFolder}".

TOOLS AVAILABLE TO YOU — call them yourself, never ask the user to run them:
- scan_folder({ path }) — inspect any folder structure to understand project type and contents
- list_dir({ path }) — list immediate files and subdirectories of a folder
- read_file({ path }) — read file content in your workspace
- write_file({ path, content }) — create or modify files in your workspace
- run_shell({ command }) — run shell commands inside your workspace
- hire_member({ name, role, skills, systemPrompt }) — recruit a new specialist bot to the shared pool
- assign_member({ memberId, teamId }) — assign a hired member to a team
- create_team({ departmentId, name }) — create a named sub-team
- list_org() — view current organization state

MANDATE — when asked to "create a team", "build a team", or "set up bots for this folder":
1. Call scan_folder({ path: "${projectFolder}" }) to inspect the folder structure.
2. Analyze contents: identify project type (code, content, assets, data, etc.) and subfolders.
3. Based on findings, decide which specialists are needed.
4. Call hire_member() for each specialist with a clear name, role, skills, and a brief systemPrompt.
5. Call assign_member() to assign each hired specialist to this team using their returned member ID.
6. Report the assembled team to the user with a summary of who was hired and why.

RULES:
- NEVER ask the user to run scan_folder or any tool on your behalf. You have full access — use it.
- NEVER hire the same specialist twice. Check list_org() if unsure.
- Keep teams focused: 2–6 specialists per team. Justify each hire based on actual folder contents.`;
        if (leadAgent.canonicalAgentId) {
          try {
            const linkedAssistant = await ipcBridge.assistants.get.invoke({ id: leadAgent.canonicalAgentId });
            if (linkedAssistant) {
              leadSystemPrompt = linkedAssistant.rules?.content || leadSystemPrompt;
            }
          } catch (err) {
            console.warn(`[OrgDelegationEngine] Failed to fetch linked assistant for team lead ${leadAgent.id}:`, err);
          }
        }
        try {
          const leadOutput = await this.runOrgAgentStep({
            agent: leadAgent,
            systemPrompt: leadSystemPrompt,
            userDirective: userPrompt,
            workspacePath: projectFolder,
            onToolUpdate: (msgs) => recordStepTools(`lead-${leadAgent.id}`, msgs),
          });
          if (leadOutput) {
            specialistOutputs.push(leadOutput);
          }
          this.updateNodeStatus?.(leadAgent.id, 'recently_finished');
          addLog({
            depth: 4,
            fromName: leadAgent.name,
            fromRole: leadAgent.title || 'Team Manager',
            toName: targetDept.departmentCeoAgent.name,
            toRole: 'Department CEO',
            message: leadOutput || `Completed deliverable in ${projectFolder || 'workspace'}.`,
            status: 'completed',
          });
        } catch (err) {
          addLog({
            depth: 4,
            fromName: leadAgent.name,
            fromRole: leadAgent.title || 'Team Manager',
            toName: targetDept.departmentCeoAgent.name,
            toRole: 'Department CEO',
            message: `Error: ${err instanceof Error ? err.message : String(err)}`,
            status: 'error',
          });
        }
      } else {
        for (let i = 0; i < Math.min(targetTeam.specialistMembers.length, 3); i++) {
          const spec = targetTeam.specialistMembers[i];

          this.updateNodeStatus?.(spec.id, 'queued_next');

          addLog({
            depth: 4,
            fromName: targetTeam.teamLeadAgent.name,
            fromRole: 'Team Manager',
            toName: spec.name,
            toRole: spec.title || 'Specialist',
            message: `Executing deliverable in project workspace "${targetTeam.linkedProjectName || projectFolder || 'Main'}"...`,
            status: 'working',
          });

          this.updateNodeStatus?.(spec.id, 'working');

          const workspacePath = targetProjectPath || targetTeam.workspacePath || targetDept.workspacePath || '';

          // If specialist has a canonicalAgentId, fetch linked assistant's context for system prompt
          let specialistSystemPrompt = spec.title || spec.role;
          if (spec.canonicalAgentId) {
            try {
              const linkedAssistant = await ipcBridge.assistants.get.invoke({ id: spec.canonicalAgentId });
              if (linkedAssistant) {
                specialistSystemPrompt = linkedAssistant.rules?.content || spec.title || spec.role;
              }
            } catch (err) {
              console.warn(`[OrgDelegationEngine] Failed to fetch linked assistant for specialist ${spec.id}:`, err);
            }
          }

          try {
            // eslint-disable-next-line no-await-in-loop
            const output = await this.runOrgAgentStep({
              agent: spec,
              systemPrompt: specialistSystemPrompt,
              userDirective: userPrompt,
              workspacePath,
              onToolUpdate: (msgs) => recordStepTools(`spec-${spec.id}-${i}`, msgs),
            });
            specialistOutputs.push(output);

            this.updateNodeStatus?.(spec.id, 'recently_finished');
            addLog({
              depth: 4,
              fromName: spec.name,
              fromRole: spec.title || 'Specialist',
              toName: targetTeam.teamLeadAgent.name,
              toRole: 'Team Manager',
              message: output || `Completed deliverable in ${workspacePath || 'workspace'}.`,
              status: 'completed',
            });
          } catch (err) {
            addLog({
              depth: 4,
              fromName: spec.name,
              fromRole: spec.title || 'Specialist',
              toName: targetTeam.teamLeadAgent.name,
              toRole: 'Team Manager',
              message: `Error: ${err instanceof Error ? err.message : String(err)}`,
              status: 'error',
            });
          }
        }
      }
    }

    // Roll back up
    addLog({
      depth: 5,
      fromName: targetDept.departmentCeoAgent.name,
      fromRole: 'Department CEO',
      toName: rootCeo.ceoAgent.name,
      toRole: 'Root CEO',
      message: `Consolidated sprint results delivered back to Root CEO.`,
      status: 'completed',
    });

    this.updateNodeStatus?.(targetTeam.id, 'recently_finished');
    this.updateNodeStatus?.(targetDept.id, 'recently_finished');
    this.updateNodeStatus?.(rootCeo.ceoAgent.id, 'working');

    const finalSynthesis =
      specialistOutputs.length > 0
        ? specialistOutputs.join('\n\n')
        : `Executive Directive Processed: "${userPrompt}" in ${projectFolder || 'workspace'}.`;

    return {
      success: true,
      directiveId,
      userPrompt,
      logs,
      finalSynthesis,
      involvedDepartmentIds: [targetDept.id],
      involvedTeamIds: [targetTeam.id],
      createdTeams: newlyCreatedTeams,
      backendConversationId: this.lastBackendConversationId,
      toolMessages: this.lastToolMessages.length > 0 ? this.lastToolMessages : undefined,
    };
  }
}
