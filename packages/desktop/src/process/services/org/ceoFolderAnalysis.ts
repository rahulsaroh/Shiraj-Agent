/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { scanFolderCompact, type ScanFolderResult, type CompactFolderNode } from './scanFolder';
import { assertWithinScope } from './pathGuard';
import { orgStorageService } from './orgStorageService';
import type { OrgAgentMember, OrgDepartmentNode } from '@/types/organization';

export interface CEOFolderAnalysisResult {
  success: boolean;
  departmentId: string;
  departmentName: string;
  folderPath: string;
  proposals: ProposalDepartment[];
  error?: string;
}

export interface ProposalDepartment {
  name: string;
  folder: string;
  description: string;
  projects: ProposalProject[];
  recommendedMembers: string[];
}

export interface ProposalProject {
  name: string;
  folder: string;
  description: string;
  typeHint?: string;
  recommendedMembers: string[];
}

export interface ProposalMember {
  name: string;
  role: string;
}

interface RawDepartmentRow {
  id: string;
  name: string;
  workspacePath: string | null;
  headAgentId: string | null;
  parentDepartmentId: string | null;
  description?: string;
  icon?: string;
  color?: string;
  orderIndex?: number;
  status?: string;
}

/**
 * Analyzes a department folder and produces a structure proposal for the Root CEO.
 * This is the main-process implementation of CEO folder analysis.
 */
export async function analyzeDepartmentFolder(
  department: OrgDepartmentNode | RawDepartmentRow,
  options?: { depth?: number; maxEntries?: number }
): Promise<CEOFolderAnalysisResult> {
  // Handle both camelCase (OrgDepartmentNode) and snake_case (RawDepartmentRow) property names
  const workspacePath = department.workspacePath ?? null;
  if (!workspacePath) {
    return {
      success: false,
      departmentId: department.id,
      departmentName: department.name,
      folderPath: '',
      proposals: [],
      error: 'Department has no workspace path assigned',
    };
  }

  // Ensure the folder is within scope
  const scopeCheck = await assertWithinScope(workspacePath, workspacePath);
  if (!scopeCheck.allowed) {
    return {
      success: false,
      departmentId: department.id,
      departmentName: department.name,
      folderPath: workspacePath,
      proposals: [],
      error: scopeCheck.reason || 'Folder not within allowed scope',
    };
  }

  // Scan the folder
  const scanResult = await scanFolderCompact(workspacePath, {
    depth: options?.depth ?? 2,
    maxEntries: options?.maxEntries ?? 300,
    allowedScope: workspacePath,
  });

  if (!scanResult.success || !scanResult.tree) {
    return {
      success: false,
      departmentId: department.id,
      departmentName: department.name,
      folderPath: workspacePath,
      proposals: [],
      error: scanResult.error || 'Failed to scan folder',
    };
  }

  // Get available members for assignment
  const members = await orgStorageService.getMembers();

  // Convert scan tree to proposals
  const proposals = convertScanTreeToProposals(scanResult.tree, members);

  return {
    success: true,
    departmentId: department.id,
    departmentName: department.name,
    folderPath: workspacePath,
    proposals,
  };
}

function convertScanTreeToProposals(tree: CompactFolderNode, members: OrgAgentMember[]): ProposalDepartment[] {
  const proposals: ProposalDepartment[] = [];

  // The root tree represents the department folder itself
  // Its children are the potential projects/departments
  if (tree.children && tree.children.length > 0) {
    for (const child of tree.children) {
      // Each child folder becomes a proposal department or project
      const proposalDept = convertNodeToProposalDepartment(child, members);
      proposals.push(proposalDept);
    }
  }

  return proposals;
}

function convertNodeToProposalDepartment(node: CompactFolderNode, members: OrgAgentMember[]): ProposalDepartment {
  const recommendedMembers = recommendMembersForFolder(node, members);

  // Check if this node has project markers (package.json, etc.)
  const projectInfo = detectProjectType(node);

  return {
    name: node.name,
    folder: node.path,
    description: projectInfo.description || `Department for ${node.name}`,
    projects: node.children
      ? node.children.map((child) => convertNodeToProposalProject(child, members))
      : projectInfo.isProject
        ? [
            {
              name: node.name,
              folder: node.path,
              description: projectInfo.description,
              typeHint: projectInfo.typeHint,
              recommendedMembers,
            },
          ]
        : [],
    recommendedMembers,
  };
}

function convertNodeToProposalProject(node: CompactFolderNode, members: OrgAgentMember[]): ProposalProject {
  const recommendedMembers = recommendMembersForFolder(node, members);
  const projectInfo = detectProjectType(node);

  return {
    name: node.name,
    folder: node.path,
    description: projectInfo.description || `Project at ${node.path}`,
    typeHint: projectInfo.typeHint,
    recommendedMembers,
  };
}

function recommendMembersForFolder(node: CompactFolderNode, members: OrgAgentMember[]): string[] {
  // Simple recommendation: match folder name keywords with member skills/roles
  // In a real implementation, this would use more sophisticated matching
  const folderName = node.name.toLowerCase();
  const recommended: string[] = [];

  for (const member of members) {
    const memberSkills = (member.skills || []).map((s) => s.toLowerCase());
    const memberRole = member.role.toLowerCase();

    // Check if member skills match folder name
    const hasMatch =
      memberSkills.some((skill) => folderName.includes(skill)) ||
      folderName.includes(memberRole) ||
      memberRole.includes(folderName);

    if (hasMatch) {
      recommended.push(member.id);
    }
  }

  // Fallback: if no specific matches, recommend first available member
  if (recommended.length === 0 && members.length > 0) {
    recommended.push(members[0].id);
  }

  return recommended;
}

interface ProjectTypeInfo {
  isProject: boolean;
  typeHint?: string;
  description?: string;
}

function detectProjectType(node: CompactFolderNode): ProjectTypeInfo {
  // Use the typeHint from scanFolder which detects project markers
  if (node.typeHint && node.typeHint !== 'Directory') {
    return {
      isProject: true,
      typeHint: node.typeHint,
      description: `${node.typeHint} project at ${node.path}`,
    };
  }

  // If no children and has files, it's likely a project
  if ((!node.children || node.children.length === 0) && node.fileCount > 0) {
    return {
      isProject: true,
      typeHint: 'Directory Project',
      description: `Project with ${node.fileCount} files at ${node.path}`,
    };
  }

  return { isProject: false };
}
