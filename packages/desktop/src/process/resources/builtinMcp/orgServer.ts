#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in MCP server for Organization Management ("aionui-org").
 * Runs as a standalone stdio process spawned by the MCP client (e.g. ACP agent session).
 * Forwards tool execution to the main process bridge via authenticated HTTP.
 * Tool implementations live in orgServerBridge.ts (main-process forwarding)
 * and orgServerLocalTools.ts (local SQLite fallback).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BUILTIN_ORG_MCP_NAME } from './constants';
import { callBridgeTool, formatToolResponse } from './orgServerBridge';
import { logDiagnostic } from './orgServerShared';

/**
 * Create and configure the aionui-org MCP server for the given organization role.
 */
export function createOrgMcpServer(role: string = process.env.AIONUI_ORG_ROLE || 'ceo'): McpServer {
  const server = new McpServer({
    name: BUILTIN_ORG_MCP_NAME,
    version: '1.0.0',
  });

  // Tools available to CEO, Department Head, and Team Lead
  if (role === 'ceo' || role === 'department_head' || role === 'team_lead') {
    server.tool(
      'scan_folder',
      'Scans a folder and returns a compact directory tree with domain/project-type hints (Flutter, YouTube, Digital Products, Web, Python). Refuses paths outside master root.',
      {
        path: z
          .string()
          .optional()
          .describe('Absolute path to folder to scan. If omitted, scans the root organization workspace.'),
        depth: z.number().int().min(1).max(3).optional().describe('Maximum traversal depth (1-3, default: 2).'),
        maxEntries: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe('Maximum directory entries to inspect (default: 100, max: 500).'),
      },
      async (args) => {
        const res = await callBridgeTool('scan_folder', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'create_project',
      'Creates a new project under a department, bound to an app or product folder.',
      {
        departmentId: z.string().describe('ID of the parent department'),
        name: z.string().describe('Name of the project (e.g. Flutter Mobile App, Video Production)'),
        folder: z.string().describe('Absolute directory path on disk for this project'),
        goal: z.string().optional().describe('Primary objective or charter for the project'),
        memberIds: z.array(z.string()).optional().describe('IDs of shared members to assign to this project'),
      },
      async (args) => {
        const res = await callBridgeTool('create_project', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'create_team',
      'Creates a new named team under a department (or nested sub-team under parentTeamId, up to 5 levels deep). Reuses an existing team if one with the same name already exists at that level.',
      {
        departmentId: z.string().describe('ID of the parent department'),
        name: z.string().describe('Name of the team (e.g. "REA Reverse Engineering", "Flutter Core")'),
        parentTeamId: z
          .string()
          .optional()
          .describe('Optional parent team ID to create a nested sub-team (max depth 5)'),
      },
      async (args) => {
        const res = await callBridgeTool('create_team', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'hire_member',
      'Recruits a new specialist into the shared member pool and optionally assigns them to a project or team. Every call creates a unique member scoped to the provided team_id — no reuse by name/role.',
      {
        name: z.string().describe('Name of the new member (e.g. "Backend Engineer", "UX Designer")'),
        role: z.string().describe('Role or specialty of the member'),
        title: z.string().optional().describe('Optional job title'),
        projectId: z.string().optional().describe('Optional project ID to immediately assign the new member to'),
        teamId: z.string().optional().describe('Optional team ID to immediately assign the new member to'),
        departmentId: z
          .string()
          .optional()
          .describe('Optional department ID to scope the hire (required for team_lead, optional for department_head)'),
        skills: z.array(z.string()).optional().describe('Technical or creative skills'),
        systemPrompt: z.string().optional().describe('Custom system instructions for this member'),
        knowledgeRepoId: z
          .string()
          .optional()
          .describe('Optional Knowledge Repository ID to attach to this teammate and mark trusted'),
        knowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Optional Knowledge Repository IDs to attach to this teammate and mark trusted'),
        whenToUseHint: z.string().optional().describe('Optional hint describing when to use attached knowledge'),
      },
      async (args) => {
        const res = await callBridgeTool('hire_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'update_member',
      'Updates an existing teammate configuration (name, role, title, skills, addSkills, removeSkills, systemPrompt/rules, model, workspacePath, or knowledge repositories) across the shared member pool and assigned teams.',
      {
        memberId: z.string().describe('ID or exact name of the member to update'),
        name: z.string().optional().describe('Updated display name'),
        role: z.string().optional().describe('Updated role or specialty'),
        title: z.string().optional().describe('Updated job title'),
        skills: z.array(z.string()).optional().describe('Replace full skills list with these skill names'),
        addSkills: z.array(z.string()).optional().describe('Add these skill names to the existing skills list'),
        removeSkills: z.array(z.string()).optional().describe('Remove these skill names from the existing skills list'),
        systemPrompt: z.string().optional().describe('Updated custom system prompt, rules, or instructions'),
        model: z.string().optional().describe('Updated model ID (e.g. "gpt-4o", "claude-3-7-sonnet")'),
        assistant_backend: z.string().optional().describe('Updated assistant backend / MCP identifier'),
        linkedAssistantId: z.string().optional().describe('Updated linked global assistant ID'),
        workspacePath: z.string().nullable().optional().describe('Updated workspace directory path'),
        knowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Replace attached Knowledge Repository IDs for this member'),
        addKnowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Add Knowledge Repository IDs to this member and mark them trusted'),
        whenToUseHint: z.string().optional().describe('Optional hint describing when to use attached knowledge'),
      },
      async (args) => {
        const res = await callBridgeTool('update_member', args);
        return formatToolResponse(res);
      }
    );
  }
  if (['ceo', 'department_head', 'team_lead', 'project_head'].includes(role)) {
    server.tool(
      'get_team_capacity',
      'Lists every teammate across one or all active teams with their name, role, current CLI/backend, current model, and recommended capacity tier (low / medium / high) plus a short cost-saving rationale. Call this FIRST before update_team_config instead of scanning files or guessing teammates.',
      {
        teamId: z.string().optional().describe('Backend team ID (omit or set allTeams: true to inspect all teams)'),
        teamName: z.string().optional().describe('Team name to inspect if teamId is omitted'),
        allTeams: z.boolean().optional().describe('When true, returns teammates from all active teams'),
        compact: z.boolean().default(true),
        cliFilter: z
          .string()
          .optional()
          .describe('Optional filter to only return teammates using a specific CLI/backend (e.g. "antigravity")'),
      },
      async (args) => {
        const res = await callBridgeTool('get_team_capacity', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'update_team_config',
      'Updates the CLI/assistant, model, provider, and/or permission mode (e.g. "yolo", "default", "bypassPermissions") for teammates in an active Parallel Team, and can remove duplicate or specified non-leader teammate slots directly from the live backend team. Accepts model IDs or display names (e.g. "gemini-helium-medium" or "Gemini Helium (Medium)"), CLI names (e.g. "codex", "claude", "antigravity", "gemini", "aionrs"), exact assistantId, or provider names (e.g. "openai", "anthropic", "google"). Supports currentCli to bulk-update every teammate currently on a specific CLI.',
      {
        teamId: z
          .string()
          .optional()
          .describe('Backend team ID (optional if teamName is provided or inferred from current team context)'),
        teamName: z.string().optional().describe('Team name to look up if teamId is omitted (e.g. "Gym Mentor")'),
        model: z
          .string()
          .optional()
          .describe('Model ID or display label to assign (e.g. "gemini-4-neon-low" or "Gemini Neon (Low)")'),
        permissionMode: z
          .string()
          .optional()
          .describe('Permission mode to apply (e.g. "yolo", "default", "bypassPermissions", "auto")'),
        cli: z
          .string()
          .optional()
          .describe(
            'CLI/backend to switch the teammate(s) to (e.g. "codex", "claude", "antigravity", "gemini", "aionrs")'
          ),
        currentCli: z
          .string()
          .optional()
          .describe('Optional filter: only update teammates currently on this CLI/backend (e.g. "antigravity")'),
        assistantId: z
          .string()
          .optional()
          .describe('Exact assistant ID to switch the teammate(s) to (e.g. "bare:codex")'),
        provider: z
          .string()
          .optional()
          .describe(
            'Model provider name or ID (e.g. "openai", "anthropic", "google", "openrouter") for provider-backed agents'
          ),
        slotIds: z
          .array(z.string())
          .optional()
          .describe('Optional list of specific teammate slot IDs to update; omit to update all teammates'),
        memberNames: z
          .array(z.string())
          .optional()
          .describe('Optional list of specific teammate names to update; omit to update all teammates'),
        includeLeader: z
          .boolean()
          .optional()
          .describe('Whether to also update the team leader when updating all teammates (default: false)'),
        removeSlotIds: z
          .array(z.string())
          .optional()
          .describe('Exact non-leader slot IDs to remove from the live backend team'),
        removeDuplicateNames: z
          .boolean()
          .optional()
          .describe(
            'When true, removes duplicate non-leader teammate slots sharing the same name (keeping the leader or healthiest slot)'
          ),
      },
      async (args) => {
        const res = await callBridgeTool('update_team_config', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'optimize_team_models',
      'Preview capacity suggestions locally or apply an explicit model to an exact CLI. Scope is active team slots. No automatic downgrades.',
      {
        teamId: z.string().optional(),
        allTeams: z.boolean().optional(),
        currentCli: z.string().trim().min(1).optional(),
        model: z.string().trim().min(1).optional(),
        includeLeader: z.boolean().default(false),
        apply: z.boolean().default(false),
      },
      async (args) => formatToolResponse(await callBridgeTool('optimize_team_models', args))
    );
  }
  if (role === 'ceo' || role === 'department_head' || role === 'team_lead') {
    server.tool(
      'hire_into_team',
      "Copies one teammate into another team as a new, independent hire: own member id, own instructions, skills, model, and chat history, with the destination team's folder access. Chat history, private memory, credentials, source folder grants, imported knowledge, and the linked runtime assistant are NOT copied. Call with preview: true first to see the copy plan and warnings.",
      {
        source_member_id: z.string().describe('ID or exact name of the teammate to copy from'),
        team_id: z.string().describe('Destination team ID that receives the new hire'),
        name: z
          .string()
          .optional()
          .describe('Optional display name for the new hire (defaults to "<source name> (copy)")'),
        preview: z
          .boolean()
          .optional()
          .describe(
            'When true, returns the copy plan, destination folder access, and warnings without creating anything'
          ),
      },
      async (args) => {
        const res = await callBridgeTool('hire_into_team', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'coach_member',
      'Applies a coaching instruction to one teammate. Guidance phrased as a lasting rule ("from now on...") is saved to that teammate\'s durable rule history and applies to every future assignment; guidance scoped to the current work ("just this once", "for this draft") is not persisted. Instructions that do not state a scope return the proposed durable rule for confirmation instead of saving.',
      {
        member_id: z.string().describe('ID or exact name of the teammate to coach'),
        rule: z
          .string()
          .describe('The coaching instruction, e.g. "From now on, always run the test suite before reporting done."'),
        scope: z
          .enum(['durable', 'assignment'])
          .optional()
          .describe('Force the rule scope; omit to infer it from the instruction wording'),
      },
      async (args) => {
        const res = await callBridgeTool('coach_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'rule_history',
      'Reads and manages a teammate\'s durable coaching rules: "list" (newest first), "active", "rollback" (restore an earlier version), and "promote" (copy a rule to another teammate, recording where it came from). Also supports selective sharing with the teammate this member was hired from: "compare" (diff the source rule/skills against the hire, with review notes), "import" (apply explicitly selected source improvements, recording exact versions, provenance and rollback snapshots), and "rollback_import" (restore only what one import changed, refusing to overwrite later local edits).',
      {
        member_id: z
          .string()
          .describe(
            'ID or exact name of the teammate whose rules are read or managed; for compare/import/rollback_import this is the hired member'
          ),
        action: z
          .enum(['list', 'active', 'rollback', 'promote', 'compare', 'import', 'rollback_import'])
          .optional()
          .describe('Operation to perform (defaults to "list")'),
        version: z
          .number()
          .optional()
          .describe('Rule version to restore (rollback) or to copy (promote); omit on promote to use the active rule'),
        to_member_id: z.string().optional().describe('Destination teammate for promote'),
        source_member_id: z
          .string()
          .optional()
          .describe('Source teammate for compare/import; defaults to the member this teammate was hired from'),
        select_rule: z.boolean().optional().describe('Import the source rule (import action)'),
        select_skills: z
          .array(z.string())
          .optional()
          .describe('Names of source skills to import (import action); unselected skills stay untouched'),
        acknowledge_local_edits: z
          .boolean()
          .optional()
          .describe(
            'Required to overwrite a detected local edit (conflicting rule or locally removed skill) during import'
          ),
        import_id: z
          .string()
          .optional()
          .describe('Import record to roll back; defaults to the most recent import without a rollback'),
      },
      async (args) => {
        const res = await callBridgeTool('rule_history', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'attach_github_knowledge',
      'Downloads/clones a GitHub repository (or subpath) into AionUi Knowledge Repositories, scans its rules (AGENTS.md, CLAUDE.md, README.md, etc.) and SKILL.md skills, marks it trusted, and optionally attaches it to one or more teammates or a project. Call without memberId to download, trust, and inspect the repo before building a team around it.',
      {
        repoUrl: z
          .string()
          .optional()
          .describe(
            'GitHub repository URL or "owner/repo" (e.g. "https://github.com/org/repo" or "https://github.com/org/repo/tree/main/skills/my-skill")'
          ),
        repoId: z
          .string()
          .optional()
          .describe(
            'Existing Knowledge Repository ID (from an earlier attach_github_knowledge call) to attach without re-cloning'
          ),
        branch: z.string().optional().describe('Optional branch or tag name'),
        subpath: z.string().optional().describe('Optional subdirectory inside the repository'),
        name: z.string().optional().describe('Optional display name for the Knowledge Repository'),
        memberId: z
          .string()
          .optional()
          .describe('Optional teammate ID or exact name to attach this knowledge repository to'),
        memberIds: z
          .array(z.string())
          .optional()
          .describe('Optional list of teammate IDs or exact names to attach this knowledge repository to'),
        projectId: z
          .string()
          .optional()
          .describe('Optional project ID or exact name to attach this knowledge repository to'),
        whenToUseHint: z
          .string()
          .optional()
          .describe('Optional guidance on when the teammate should apply this repository'),
        importSkills: z
          .boolean()
          .optional()
          .describe(
            'If true, also import discovered SKILL.md skills into AionUi Skills Hub and add them to target member skills'
          ),
      },
      async (args) => {
        const res = await callBridgeTool('attach_github_knowledge', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'import_github_skills',
      'Clones a GitHub repository (or subpath) and imports its SKILL.md skills into AionUi Skills Hub so they can be assigned to teammates. Optionally assigns the imported skills directly to one or more members. Use attach_github_knowledge when attaching a GitHub repo as a Knowledge Repository.',
      {
        repoUrl: z
          .string()
          .describe(
            'GitHub repository URL or "owner/repo" (e.g. "https://github.com/org/skills-repo" or "https://github.com/org/repo/tree/main/skills/my-skill")'
          ),
        branch: z.string().optional().describe('Optional branch or tag name'),
        subpath: z
          .string()
          .optional()
          .describe('Optional subdirectory inside the repository containing SKILL.md or skill folders'),
        memberId: z
          .string()
          .optional()
          .describe('Optional member ID (or exact name) to automatically attach the imported skills to'),
        memberIds: z
          .array(z.string())
          .optional()
          .describe('Optional list of member IDs (or exact names) to automatically attach the imported skills to'),
      },
      async (args) => {
        const res = await callBridgeTool('import_github_skills', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'list_assistants',
      'Lists enabled, team-selectable assistants from the global AionUi assistant catalog so you can inspect existing assistants before assigning them or creating new ones.',
      {},
      async () => {
        const res = await callBridgeTool('list_assistants', {});
        return formatToolResponse(res);
      }
    );

    server.tool(
      'create_assistant',
      'Creates a new persistent assistant in the global AionUi catalog with custom rules/instructions and skills, and optionally registers it as a teammate on a department team with attached Knowledge Repositories.',
      {
        name: z.string().describe('Display name for the new assistant'),
        description: z.string().optional().describe('Short summary of the assistant specialty'),
        systemPrompt: z.string().optional().describe('Persistent rules/instructions written for this assistant'),
        skills: z.array(z.string()).optional().describe('Skill names to enable on this assistant'),
        recommendedPrompts: z.array(z.string()).optional().describe('Optional starter prompts for this assistant'),
        departmentId: z
          .string()
          .optional()
          .describe('Optional department ID to immediately register this assistant as a teammate'),
        teamId: z.string().optional().describe('Optional team ID within the department to assign the new teammate to'),
        knowledgeRepoId: z
          .string()
          .optional()
          .describe('Optional Knowledge Repository ID to attach to the registered teammate'),
        knowledgeRepoIds: z
          .array(z.string())
          .optional()
          .describe('Optional Knowledge Repository IDs to attach to the registered teammate'),
        whenToUseHint: z
          .string()
          .optional()
          .describe('Optional guidance on when the teammate should use attached knowledge'),
      },
      async (args) => {
        const res = await callBridgeTool('create_assistant', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'assign_member',
      'Assigns an existing member from the shared pool to a project or team.',
      {
        memberId: z.string().describe('ID of member from shared pool'),
        projectId: z.string().optional().describe('Target project ID'),
        teamId: z.string().optional().describe('Target team ID'),
      },
      async (args) => {
        const res = await callBridgeTool('assign_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'assign_existing_assistants',
      'Assigns one or more existing enabled, team-selectable assistants from the global catalog to a department team as teammates. Each teammate is durably linked to the real assistant so delegated work uses that assistant with its own instructions, model, and skills. Re-adding an already assigned assistant is a no-op. Provide "departmentId" and "assistantIds"; leave teamId empty to register people in the shared roster.',
      {
        departmentId: z.string().describe('Department ID that owns the target team'),
        assistantIds: z.array(z.string()).describe('IDs of existing catalog assistants to assign'),
        teamId: z.string().optional().describe('Optional existing team ID within the department'),
      },
      async (args) => {
        const res = await callBridgeTool('assign_existing_assistants', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'remove_member',
      'Removes or unassigns a member from a project or team, or from all projects in a department.',
      {
        memberId: z.string().describe('ID of member to remove'),
        projectId: z.string().optional().describe('Target project ID to remove member from'),
        teamId: z.string().optional().describe('Target team ID to remove member from'),
        departmentId: z.string().optional().describe('Department ID to remove member from all its projects'),
      },
      async (args) => {
        const res = await callBridgeTool('remove_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'delete_member',
      'Permanently deletes a specialist member from the organization, deleting them from the shared member pool and unassigning them from all projects and teams.',
      {
        memberId: z.string().describe('ID of the member to delete permanently'),
      },
      async (args) => {
        const res = await callBridgeTool('delete_member', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'remove_members_from_department_projects',
      'Removes specified members from all projects under a department.',
      {
        departmentId: z.string().describe('ID of the department whose projects should be modified'),
        memberIds: z.array(z.string()).describe('IDs of members to remove from all projects in the department'),
      },
      async (args) => {
        const res = await callBridgeTool('remove_members_from_department_projects', args);
        return formatToolResponse(res);
      }
    );
  }

  // Tools available to Root CEO and Department Head
  if (role === 'ceo' || role === 'department_head') {
    server.tool(
      'delete_project',
      'Permanently removes a project entry from its department in the organization directory (does not delete files on disk). Department Heads can only delete projects in their own department.',
      {
        projectId: z.string().describe('Existing project ID from list_org to delete'),
      },
      async (args) => formatToolResponse(await callBridgeTool('delete_project', args))
    );
  }

  // Tools exclusive to Root CEO
  if (role === 'ceo') {
    server.tool(
      'create_department',
      'Creates a department bound to a local directory. External directories require the user to authorize access in the desktop dialog.',
      {
        name: z.string().describe('Name of the department (e.g. App Builder, YouTube Automation, Digital Products)'),
        folder: z.string().describe('Absolute directory path on disk bound to this department'),
        description: z.string().optional().describe('Charter and responsibilities of the department'),
      },
      async (args) => {
        const res = await callBridgeTool('create_department', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'delete_department',
      'Permanently removes a department from the organization directory (does not delete files on disk). Refuses if the department still has projects or teams unless force is true.',
      {
        departmentId: z.string().describe('Existing department ID from list_org to delete'),
        force: z
          .boolean()
          .optional()
          .describe('If true, also deletes all projects and teams inside this department (default: false)'),
      },
      async (args) => formatToolResponse(await callBridgeTool('delete_department', args))
    );

    server.tool(
      'move_department',
      'Moves a department and updates linked workspaces, or changes its assignment only, according to the desktop choice. When the user says resume or retry a department move, call with resume: true to continue the saved operation. Never execute a move with shell tools.',
      {
        departmentId: z.string().optional().describe('Existing department ID from list_org. Optional when resuming.'),
        folder: z.string().optional().describe('Absolute destination folder. Omit when resuming.'),
        resume: z.boolean().optional().describe('Continue a saved department move without resubmitting the paths.'),
      },
      async (args) => formatToolResponse(await callBridgeTool('move_department', args))
    );

    server.tool(
      'merge_departments',
      'Merges sourceDepartmentId into targetDepartmentId without losing teams, projects, members, or chat history, and optionally relocates the consolidated department to targetFolder.',
      {
        sourceDepartmentId: z.string().describe('Department ID to merge from and remove after consolidation'),
        targetDepartmentId: z.string().describe('Department ID to keep and consolidate everything into'),
        targetFolder: z
          .string()
          .optional()
          .describe('Optional absolute destination folder for the consolidated department'),
      },
      async (args) => formatToolResponse(await callBridgeTool('merge_departments', args))
    );

    server.tool(
      'transfer_project',
      'Transfers an existing project (and its linked conversations and scheduled jobs) to another department.',
      {
        projectId: z.string().describe('Existing project ID from list_org'),
        targetDepartmentId: z.string().describe('Destination department ID from list_org'),
      },
      async (args) => formatToolResponse(await callBridgeTool('transfer_project', args))
    );

    server.tool(
      'transfer_team',
      'Transfers an existing team (and its sub-teams, members, conversations, and scheduled jobs) to another department or parent team.',
      {
        teamId: z.string().describe('Existing team ID from list_org'),
        targetDepartmentId: z.string().describe('Destination department ID from list_org'),
        targetParentTeamId: z
          .string()
          .nullable()
          .optional()
          .describe('Optional destination parent team ID (null for department root)'),
      },
      async (args) => formatToolResponse(await callBridgeTool('transfer_team', args))
    );

    server.tool(
      'propose_structure',
      'Proposes organizational structure (departments, projects, suggested members) to the user for review. Renders an interactive proposal card with Approve/Edit/Reject. Creates NOTHING until the user approves.',
      {
        departments: z
          .array(
            z.object({
              name: z.string().describe('Department name'),
              folder: z.string().describe('Department folder path'),
              description: z.string().optional().describe('Department description'),
              projects: z
                .array(
                  z.object({
                    name: z.string().describe('Project name'),
                    folder: z.string().describe('Project folder path'),
                    description: z.string().optional().describe('Project description'),
                  })
                )
                .optional(),
            })
          )
          .describe('Proposed departments and their sub-projects'),
        suggestedMembers: z
          .array(
            z.object({
              name: z.string().describe('Specialist name'),
              role: z.string().describe('Role / specialty'),
            })
          )
          .optional()
          .describe('Suggested members to hire for this structure'),
      },
      async (args) => {
        const res = await callBridgeTool('propose_structure', args);
        return formatToolResponse(res);
      }
    );
  }

  // File tools for Root CEO, project heads, and team leads.
  if (role === 'ceo' || role === 'project_head' || role === 'team_lead') {
    server.tool(
      'list_dir',
      'Lists the immediate files and subdirectories of a folder inside the project workspace. Free (read-only).',
      {
        path: z
          .string()
          .optional()
          .describe('Absolute path to a folder inside the project workspace. Defaults to the project root.'),
      },
      async (args) => {
        const res = await callBridgeTool('list_dir', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'read_file',
      'Reads a UTF-8 text file inside the project workspace. Free (read-only). Sensitive files (e.g. .env, keys) require user approval.',
      {
        path: z.string().describe('Absolute path to the file inside the project workspace.'),
      },
      async (args) => {
        const res = await callBridgeTool('read_file', args);
        return formatToolResponse(res);
      }
    );

    server.tool(
      'write_file',
      'Creates or overwrites a UTF-8 text file inside the project workspace. Whether this needs approval depends on the project approval policy.',
      {
        path: z.string().describe('Absolute path to the file inside the project workspace.'),
        content: z.string().describe('Full new UTF-8 content of the file.'),
      },
      async (args) => {
        const res = await callBridgeTool('write_file', args);
        return formatToolResponse(res);
      }
    );
  }

  if (!process.env.AIONUI_ORG_TEAM_ID) {
    server.tool(
      'run_shell',
      'Runs a shell command in the assigned workspace. Call this tool to execute commands requested by the user. The app requests approval when required by policy. Returns exitCode, stdout, stderr.',
      {
        command: z.string().describe('Shell command to execute.'),
        cwd: z.string().optional().describe('Working directory. Defaults to the assigned workspace root.'),
        timeoutMs: z.number().int().min(1000).max(300000).optional().describe('Timeout in ms (1s-5min, default 60s).'),
      },
      async (args) => {
        const res = await callBridgeTool('run_shell', args);
        return formatToolResponse(res);
      }
    );
  }

  // Tools available to all roles (CEO, Dept Head, Project Head, Team Lead, Member)
  server.tool(
    'list_knowledge_repos',
    'Lists all trusted GitHub Knowledge Repositories registered in the organization / R&D library (names, IDs, rules, and on-demand skills). Use this to discover available playbooks before calling load_knowledge_repo.',
    {},
    async () => {
      const res = await callBridgeTool('list_knowledge_repos', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'load_knowledge_repo',
    'Dynamically loads a trusted GitHub Knowledge Repository (e.g. "superpowers" or "obra/superpowers") from the organization / R&D library on demand, returning its rules, skills index, and optional specific skill instructions.',
    {
      repoQuery: z.string().describe('Repository name, "owner/repo", short alias (e.g. "superpowers"), or repoId'),
      skillName: z
        .string()
        .optional()
        .describe('Optional specific on-demand skill name or relative path inside the repository to read in full'),
    },
    async (args) => {
      const res = await callBridgeTool('load_knowledge_repo', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'get_org_directory',
    'Returns the full Organization Directory document: which department owns which folders, its projects/teams/members, and who to contact. Read this before scanning folders or asking for data.',
    {},
    async () => {
      const res = await callBridgeTool('get_org_directory', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'find_owner',
    'Finds which department owns a topic, artifact name, project name, or folder path using the Organization Directory. Returns the owning department, its folders/projects, and the person to contact. Use this before scanning folders.',
    {
      query: z.string().describe('Topic, artifact name, project name, or absolute folder path'),
    },
    async (args) => {
      const res = await callBridgeTool('find_owner', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'list_org',
    'Lists the full current organization state including departments, projects, and active shared members.',
    {},
    async () => {
      const res = await callBridgeTool('list_org', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'assign_parallel_tasks',
    'Runs independent project subtasks concurrently on distinct existing teammates and returns each result. Use list_org to resolve project and teammate IDs.',
    {
      project_id: z.string().min(1).describe('Project ID, or omit to use the current project').optional(),
      tasks: z
        .array(z.object({ member_id: z.string().min(1), text: z.string().min(1) }))
        .min(2)
        .max(3),
    },
    async (args) => formatToolResponse(await callBridgeTool('assign_parallel_tasks', args))
  );

  server.tool(
    'assign_task',
    'Delegates an execution task to a specific project lead or department. If new team members should be recruited, pass approved_lineup_id after getting explicit user approval first.',
    {
      project_id: z.string().optional().describe('ID or name of target project'),
      target: z.string().optional().describe('Target project ID or department (alias for project_id)'),
      member_id: z.string().optional().describe('Existing teammate ID to delegate to in the project'),
      text: z.string().optional().describe('Clear, actionable technical directive for execution'),
      task: z.string().optional().describe('Clear, actionable directive for execution (alias for text)'),
      approved_lineup_id: z
        .string()
        .optional()
        .describe(
          'ID of the user-approved lineup (from proposal approval or ask_user reply). Pass this id exactly as received.'
        ),
      approved_lineup: z
        .union([
          z.string(),
          z.array(
            z.union([
              z.string(),
              z.object({
                name: z.string(),
                assistant: z.string(),
              }),
            ])
          ),
        ])
        .optional()
        .describe(
          'Deprecated fallback: User-approved lineup for member recruitment. Prefer passing approved_lineup_id.'
        ),
    },
    async (args) => {
      const res = await callBridgeTool('assign_task', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'get_project_status',
    'Retrieves the current execution run state, active agent turns, and mailbox messages for a project team.',
    {
      project_id: z.string().describe('Target project ID'),
    },
    async (args) => {
      const res = await callBridgeTool('get_project_status', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'list_project_tasks',
    'Lists the current tasks and their execution status (completed, in_progress, blocked) for a project team.',
    {
      project_id: z.string().describe('Target project ID'),
    },
    async (args) => {
      const res = await callBridgeTool('list_project_tasks', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'create_org_task',
    'Creates a tracked Organization task in the Command Center with owner, project, goal, priority, due date, and dependencies.',
    {
      title: z.string().describe('Short actionable task title'),
      description: z.string().optional().describe('Detailed task description'),
      project_id: z.string().optional().describe('Project ID'),
      goal_id: z.string().optional().describe('Optional Goal ID'),
      owner_member_id: z.string().optional().describe('Permanent employee member ID'),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().describe('Task priority'),
      due_date: z.string().optional().describe('Optional deadline (YYYY-MM-DD or ISO datetime)'),
      recurrence: z
        .object({
          type: z.enum(['none', 'daily', 'weekly', 'monthly', 'fixed_days']),
          interval: z.number().optional(),
          daysOfWeek: z.array(z.number()).optional(),
          dayOfMonth: z.number().optional(),
          endDate: z.string().optional(),
        })
        .optional()
        .describe('Optional recurrence schedule (daily, weekly, monthly, or fixed_days)'),
      depends_on_task_ids: z.array(z.string()).optional().describe('Prerequisite task IDs'),
      acceptance_criteria: z.string().optional().describe('Acceptance criteria for review'),
      dispatch: z.boolean().optional().describe('If true, also dispatches this task to the teammate/project chat'),
    },
    async (args) => {
      const res = await callBridgeTool('create_org_task', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'update_org_task',
    'Updates an Organization task status, deliverables, blocker reason, owner, or due date.',
    {
      task_id: z.string().describe('Task ID to update'),
      status: z
        .enum(['planned', 'in_progress', 'ready_for_review', 'completed', 'blocked', 'cancelled'])
        .optional()
        .describe('New task status'),
      blocker_reason: z.string().optional().describe('Reason if blocked'),
      owner_member_id: z.string().optional().describe('Reassign to permanent employee member ID'),
      due_date: z.string().optional().describe('New deadline (YYYY-MM-DD or ISO datetime)'),
      recurrence: z
        .object({
          type: z.enum(['none', 'daily', 'weekly', 'monthly', 'fixed_days']),
          interval: z.number().optional(),
          daysOfWeek: z.array(z.number()).optional(),
          dayOfMonth: z.number().optional(),
          endDate: z.string().optional(),
        })
        .optional()
        .describe('Updated recurrence schedule'),
      deliverable_paths: z.array(z.string()).optional().describe('Workspace file paths produced as deliverables'),
    },
    async (args) => {
      const res = await callBridgeTool('update_org_task', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'list_org_tasks',
    'Lists tracked Organization tasks filtered by project, goal, status, or owner.',
    {
      project_id: z.string().optional(),
      goal_id: z.string().optional(),
      owner_member_id: z.string().optional(),
      status: z.enum(['planned', 'in_progress', 'ready_for_review', 'completed', 'blocked', 'cancelled']).optional(),
      limit: z.number().optional(),
    },
    async (args) => {
      const res = await callBridgeTool('list_org_tasks', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'create_org_goal',
    'Creates an Organization goal with optional target date, department, and linked projects.',
    {
      name: z.string().describe('Goal name'),
      description: z.string().optional(),
      outcome: z.string().optional().describe('Desired outcome'),
      target_date: z.string().optional().describe('Target date (YYYY-MM-DD)'),
      department_id: z.string().optional(),
      linked_project_ids: z.array(z.string()).optional(),
    },
    async (args) => {
      const res = await callBridgeTool('create_org_goal', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'get_status',
    'Retrieves current organization status, active projects, and telemetry from across the company.',
    {},
    async () => {
      const res = await callBridgeTool('get_status', {});
      return formatToolResponse(res);
    }
  );

  server.tool(
    'ask_user',
    'Asks the user a clarifying question when an executive directive or folder structure is ambiguous.',
    {
      question: z.string().describe('Question to present to the user'),
    },
    async (args) => {
      const res = await callBridgeTool('ask_user', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'ask_repo_team',
    'Ask R&D: sends a work request to the single repository team that owns the target checkout path and creates a real Organization task for that team.',
    {
      request: z.string().describe('Work request or question for the R&D team'),
      target_path: z.string().optional().describe('Path inside the target repo checkout (routed to its owning team)'),
      repo_team_id: z.string().optional().describe('Explicit repository team ID instead of target_path'),
    },
    async (args) => {
      const res = await callBridgeTool('ask_repo_team', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'ask_repo_teams',
    'Ask R&D (all repo teams): sends the same work request to every attached repository team, each creating a real Organization task in its own checkout.',
    {
      request: z.string().describe('Work request or question for the R&D teams'),
      target_path: z.string().optional().describe('Optional path constraint; must stay inside each receiving checkout'),
    },
    async (args) => {
      const res = await callBridgeTool('ask_repo_teams', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'attach_repo_team',
    'Attach R&D repo: attaches a GitHub repository to a department as one persistent team with a designated working checkout. Attaching the same repository again reopens its existing team and preserves its roster, head, and checkout.',
    {
      repo_url: z.string().describe('GitHub repository URL (canonicalized; one persistent team per repo)'),
      department_id: z
        .string()
        .optional()
        .describe('Department that owns the repo team (defaults to the caller department)'),
      name: z.string().optional().describe('Team name (defaults to the repository slug)'),
      folder: z
        .string()
        .optional()
        .describe('Authorized organization folder for the team (defaults handled by the caller)'),
      checkout_path: z
        .string()
        .optional()
        .describe(
          'Local working checkout for the repository (optional — defaults to <department-folder>/repos/<repo-slug>)'
        ),
      head_agent_id: z.string().optional().describe('Existing member id to lead the team (defaults to a team lead)'),
      specialist_member_ids: z.array(z.string()).optional().describe('Existing member ids added to the team roster'),
    },
    async (args) => {
      const res = await callBridgeTool('attach_repo_team', args);
      return formatToolResponse(res);
    }
  );

  server.tool(
    'get_morning_briefing',
    'Builds and returns the offline-first Morning or Night Briefing fusing overnight autonomous runs, pending approvals with guardrail checks, SQLite spend vs nightly cap, Today Top-3 vs AI split, and yesterday mobile fitness/habit/mood data.',
    {
      dateKey: z.string().optional().describe('Optional YYYY-MM-DD date key (defaults to today)'),
      kind: z.enum(['morning', 'night']).optional().describe('Briefing kind (default: morning)'),
      energyPct: z.number().min(0).max(100).optional().describe('Optional 0-100 morning energy percentage'),
    },
    async (args) => formatToolResponse(await callBridgeTool('get_morning_briefing', args))
  );

  server.tool(
    'get_ecosystem_snapshot',
    'Returns a unified snapshot of the 2027 Ecosystem across habits, health/steps/workouts, YouTube/Instagram growth, App/Web launch-readiness, Freelance pipeline, ROI, connected Sheets/devices, and overnight job queue.',
    {
      dateKey: z.string().optional().describe('Optional YYYY-MM-DD date key'),
    },
    async (args) => formatToolResponse(await callBridgeTool('get_ecosystem_snapshot', args))
  );

  server.tool(
    'get_today_action_plan',
    'Returns Today split strictly into Your Top 3 (human), Quick Wins, Later, and AI Autonomous Queue adapted by current Morning Energy.',
    {
      dateKey: z.string().optional().describe('Optional YYYY-MM-DD date key'),
      energyPct: z.number().min(0).max(100).optional().describe('Optional 0-100 energy level'),
    },
    async (args) => formatToolResponse(await callBridgeTool('get_today_action_plan', args))
  );

  server.tool(
    'approve_ai_daily_plan',
    'Enqueues approved AI autonomous tasks from Today action plan into the durable SQLite org_job_queue (respects global pauseAll kill switch).',
    {
      taskIds: z
        .array(z.string())
        .optional()
        .describe('Specific AI task IDs to enqueue (defaults to all queued AI tasks for today)'),
      dateKey: z.string().optional().describe('Optional YYYY-MM-DD date key'),
    },
    async (args) => formatToolResponse(await callBridgeTool('approve_ai_daily_plan', args))
  );

  server.tool(
    'log_life_checkin',
    'Logs daily Life & Health check-in metrics (mood 1-5, energy 1-5, stress 1-5, sleep hours, water glasses, exercise minutes, steps, journal note, or habit completion) into SQLite.',
    {
      dateKey: z.string().optional().describe('Optional YYYY-MM-DD date key (defaults to today)'),
      moodScore: z.number().min(1).max(5).optional(),
      energyScore: z.number().min(1).max(5).optional(),
      stressScore: z.number().min(1).max(5).optional(),
      sleepHours: z.number().min(0).max(24).optional(),
      waterGlasses: z.number().min(0).max(30).optional(),
      exerciseMinutes: z.number().min(0).max(600).optional(),
      steps: z.number().min(0).max(100000).optional(),
      emotionTags: z.array(z.string()).optional(),
      journalNote: z.string().optional(),
      habitId: z.string().optional().describe('Optional habit ID or name to mark completed'),
      habitCompleted: z.boolean().optional(),
    },
    async (args) => formatToolResponse(await callBridgeTool('log_life_checkin', args))
  );

  server.tool(
    'draft_freelance_proposal',
    'Drafts a tailored freelance proposal strictly in Green-Zone draft status (never auto-submits to Upwork/Freelancer).',
    {
      leadId: z.string().describe('Target freelance lead ID'),
      bidAmount: z.number().optional().describe('Optional proposed bid amount'),
      currency: z.string().optional().describe('Currency code (default: USD)'),
      highlights: z.array(z.string()).optional().describe('Key experience bullet points'),
      customPitch: z.string().optional().describe('Optional full custom cover letter markdown'),
    },
    async (args) => formatToolResponse(await callBridgeTool('draft_freelance_proposal', args))
  );

  server.tool(
    'record_app_launch_check',
    'Records or updates a weighted App/Website Launch-Readiness rubric item and returns the recalculated 0-100 score and single bottleneck callout.',
    {
      productId: z.string().describe('Target app/web product ID'),
      category: z.enum(['features', 'qa', 'store', 'analytics', 'marketing', 'infra']),
      label: z.string().describe('Checklist item label'),
      completed: z.boolean().describe('Whether this launch gate is satisfied'),
      weight: z.number().min(1).max(10).optional().describe('Optional item weight within its category'),
      evidenceUrl: z.string().optional().describe('Optional link to test report, store listing, or artifact'),
    },
    async (args) => formatToolResponse(await callBridgeTool('record_app_launch_check', args))
  );

  server.tool(
    'generate_weekly_mentor_letter',
    'Generates the Sunday Reset weekly rollup, Polar Balance Wheel, and structured AI Weekly Mentor Letter markdown.',
    {
      referenceDateKey: z.string().optional().describe('Optional YYYY-MM-DD date inside the target week'),
    },
    async (args) => formatToolResponse(await callBridgeTool('generate_weekly_mentor_letter', args))
  );

  server.tool(
    'organize_org_card_layout',
    'Reorganizes the user’s unified Life ecosystem card layout (move widgets above/below, show/hide widgets, change half/full width span, change compact/expanded/collapsed density, apply presets, filter focus/timeframe, open/close in-place drill-down, undo, or reset). Only mutates personal UI layout preferences; never deletes domain data.',
    {
      op: z
        .enum([
          'move_before',
          'move_after',
          'move_to_index',
          'set_visibility',
          'set_span',
          'set_density',
          'set_bulk_density',
          'apply_preset',
          'set_focus_filter',
          'set_timeframe',
          'toggle_summary_strip',
          'open_drilldown',
          'close_drilldown',
          'undo',
          'reset',
        ])
        .describe('Layout operation to execute'),
      widgetId: z
        .string()
        .optional()
        .describe(
          'Widget ID or alias (e.g. health_readiness, planner_today, goals_milestones, youtube_social, departments_projects, scheduled_tasks, briefing_approvals, apps_freelance, daily_inbox_digest, org_ops_health, connectors_sync)'
        ),
      targetWidgetId: z.string().optional().describe('Reference widget ID or alias for move_before / move_after'),
      index: z.number().int().min(0).optional().describe('0-based index for move_to_index'),
      visible: z.boolean().optional().describe('Visibility flag for set_visibility or toggle_summary_strip'),
      span: z.enum(['half', 'full']).optional().describe('Grid span for set_span'),
      density: z.enum(['compact', 'expanded', 'collapsed']).optional().describe('Density for set_density'),
      keepExpanded: z.array(z.string()).optional().describe('Widget IDs to keep expanded for set_bulk_density'),
      othersDensity: z
        .enum(['compact', 'expanded', 'collapsed'])
        .optional()
        .describe('Density for non-kept widgets in set_bulk_density'),
      preset: z
        .enum(['default', 'morning_focus', 'creator_studio', 'executive_org'])
        .optional()
        .describe('Preset name for apply_preset'),
      focusFilter: z
        .enum(['summary', 'all', 'health', 'plans', 'social', 'org'])
        .optional()
        .describe('Focus filter for set_focus_filter'),
      timeframe: z.enum(['7d', '30d', '90d', '2027']).optional().describe('Timeframe for set_timeframe'),
      drilldownKind: z
        .enum(['department', 'project', 'goal', 'widget'])
        .optional()
        .describe('Drill-down kind for open_drilldown'),
      drilldownId: z.string().optional().describe('Target ID for open_drilldown'),
      drilldownDepartmentId: z.string().optional().describe('Parent department ID when opening a project drill-down'),
      drilldownTitle: z.string().optional().describe('Optional title label for open_drilldown'),
    },
    async (args) => formatToolResponse(await callBridgeTool('organize_org_card_layout', args))
  );

  server.tool(
    'organize_sidebar_cards',
    'Reorders or shows/hides secondary Organization sidebar cards (canvas, jarvis, automation, costs, health, digest, planner, home). The primary Life card always remains visible.',
    {
      op: z
        .enum(['move_before', 'move_after', 'move_to_index', 'set_visibility', 'toggle_more_views', 'reset'])
        .describe('Sidebar card operation'),
      cardId: z
        .string()
        .optional()
        .describe(
          'Sidebar card ID or alias (canvas, jarvis, automation, email_routing, costs, health, digest, planner, home)'
        ),
      targetCardId: z.string().optional().describe('Reference card ID for move_before / move_after'),
      index: z.number().int().min(0).optional().describe('0-based index for move_to_index'),
      visible: z.boolean().optional().describe('Visibility flag for set_visibility'),
      expanded: z.boolean().optional().describe('Expanded state for toggle_more_views'),
    },
    async (args) => formatToolResponse(await callBridgeTool('organize_sidebar_cards', args))
  );

  return server;
}

async function main() {
  const role = process.env.AIONUI_ORG_ROLE || 'ceo';
  logDiagnostic(`Starting aionui-org MCP server for role="${role}"...`);

  const server = createOrgMcpServer(role);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDiagnostic('Connected to stdio transport successfully.');
}

if (!process.env.VITEST) {
  main().catch((err) => {
    logDiagnostic(`Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
