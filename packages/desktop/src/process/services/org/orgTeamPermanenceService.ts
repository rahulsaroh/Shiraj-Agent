/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * OrgTeamPermanenceService - Phase 6/8 team permanence + project migration
 * Teams become permanent home for folder/head/teammates/chats.
 * Migrate existing org work to team scope; retire standalone Organization Projects.
 */

import { randomUUID } from 'crypto';
import path from 'node:path';
import type {
  OrgProject,
  OrgProjectMigration,
  OrgProjectMigrationMapping,
  OrgProjectMigrationStatus,
  OrgTeamConversation,
  OrgTeamDirective,
  OrgConversation,
  OrgFolderReviewChoice,
} from '@/types/organization';
import { orgStorageService } from './orgStorageService';
import { OrgFolderBoundaryService } from './orgFolderBoundaryService';
import { orgTeamService } from './orgTeamService';

const PROJECT_MIGRATIONS_KEY = 'aionui:org-project-migrations';
const PROJECT_MIGRATION_MAPPINGS_KEY = 'aionui:org-project-migration-mappings';
const TEAM_CONVERSATIONS_KEY = 'aionui:org-team-conversations';
const TEAM_DIRECTIVES_KEY = 'aionui:org-team-directives';

/** Project migration management */
export class OrgProjectMigrationService {
  /** Create migration mapping for a project */
  async createMigrationMapping(
    projectId: string,
    teamId: string,
    options: {
      preserveFolder?: boolean;
      preserveChats?: boolean;
      preserveTasks?: boolean;
      preserveBackendLinks?: boolean;
    } = {},
    trace?: {
      sourceRecordId?: string;
      targetRecordId?: string;
      recordKind?: 'conversation' | 'directive' | 'folder';
    }
  ): Promise<OrgProjectMigrationMapping> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATION_MAPPINGS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigrationMapping[]) : [];

    // Idempotency: one mapping row per source record, no duplicates on re-run
    if (trace?.sourceRecordId) {
      const existing = all.find(
        (m) =>
          m.projectId === projectId &&
          m.teamId === teamId &&
          m.recordKind === trace.recordKind &&
          m.sourceRecordId === trace.sourceRecordId
      );
      if (existing) {
        return existing;
      }
    }

    const mapping: OrgProjectMigrationMapping = {
      id: randomUUID(),
      projectId,
      teamId,
      preserveFolder: options.preserveFolder ?? true,
      preserveChats: options.preserveChats ?? true,
      preserveTasks: options.preserveTasks ?? true,
      preserveBackendLinks: options.preserveBackendLinks ?? true,
      createdAt: Date.now(),
      sourceRecordId: trace?.sourceRecordId,
      targetRecordId: trace?.targetRecordId,
      recordKind: trace?.recordKind,
    };

    all.push(mapping);
    await orgStorageService.saveData(PROJECT_MIGRATION_MAPPINGS_KEY, JSON.stringify(all));

    return mapping;
  }

  /** Get migration mapping for a project */
  async getMigrationMapping(projectId: string): Promise<OrgProjectMigrationMapping | null> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATION_MAPPINGS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigrationMapping[]) : [];
    return all.find((m) => m.projectId === projectId) ?? null;
  }

  /** Get all mappings for a team */
  async getMappingsForTeam(teamId: string): Promise<OrgProjectMigrationMapping[]> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATION_MAPPINGS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigrationMapping[]) : [];
    return all.filter((m) => m.teamId === teamId);
  }

  /** Get migration mappings for a project */
  async getMigrationMappingsForProject(projectId: string): Promise<OrgProjectMigrationMapping[]> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATION_MAPPINGS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigrationMapping[]) : [];
    return all.filter((m) => m.projectId === projectId);
  }

  /** Create migration record */
  async createMigration(projectId: string, teamId: string | null): Promise<OrgProjectMigration> {
    const migration: OrgProjectMigration = {
      id: randomUUID(),
      projectId,
      teamId,
      status: 'pending',
      migratedAt: null,
      verifiedAt: null,
      error: null,
      migratedConversations: 0,
      migratedDirectives: 0,
    };

    const data = await orgStorageService.loadData(PROJECT_MIGRATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigration[]) : [];
    all.push(migration);
    await orgStorageService.saveData(PROJECT_MIGRATIONS_KEY, JSON.stringify(all));

    return migration;
  }

  /** Update migration status */
  async updateMigrationStatus(
    migrationId: string,
    status: OrgProjectMigrationStatus,
    error?: string,
    counts?: { migratedConversations?: number; migratedDirectives?: number }
  ): Promise<OrgProjectMigration | null> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigration[]) : [];
    const idx = all.findIndex((m) => m.id === migrationId);
    if (idx === -1) return null;

    all[idx].status = status;
    if (status === 'migrated') all[idx].migratedAt = Date.now();
    if (status === 'verified') all[idx].verifiedAt = Date.now();
    if (error !== undefined) all[idx].error = error;
    if (counts?.migratedConversations !== undefined) all[idx].migratedConversations = counts.migratedConversations;
    if (counts?.migratedDirectives !== undefined) all[idx].migratedDirectives = counts.migratedDirectives;

    await orgStorageService.saveData(PROJECT_MIGRATIONS_KEY, JSON.stringify(all));
    return all[idx];
  }

  /** Get migration by project ID */
  async getMigrationByProject(projectId: string): Promise<OrgProjectMigration | null> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigration[]) : [];
    return all.find((m) => m.projectId === projectId) ?? null;
  }

  /** Get migration by migration ID */
  async getMigrationById(migrationId: string): Promise<OrgProjectMigration | null> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgProjectMigration[]) : [];
    return all.find((m) => m.id === migrationId) ?? null;
  }

  /** Get all migrations */
  async listMigrations(): Promise<OrgProjectMigration[]> {
    const data = await orgStorageService.loadData(PROJECT_MIGRATIONS_KEY);
    return data ? (JSON.parse(data) as OrgProjectMigration[]) : [];
  }

  /** Get pending migrations */
  async getPendingMigrations(): Promise<OrgProjectMigration[]> {
    const all = await this.listMigrations();
    return all.filter((m) => m.status === 'pending');
  }

  /** Get migration records for a project */
  async getMigrationRecordsForProject(projectId: string): Promise<OrgProjectMigration[]> {
    const all = await this.listMigrations();
    return all.filter((m) => m.projectId === projectId);
  }
}

/** Team-scoped conversations */
export class OrgTeamConversationService {
  /** Create team conversation */
  async createConversation(teamId: string, title: string): Promise<OrgTeamConversation> {
    const now = Date.now();
    const conversation: OrgTeamConversation = {
      id: randomUUID(),
      teamId,
      title,
      createdAt: now,
      updatedAt: now,
    };

    const data = await orgStorageService.loadData(TEAM_CONVERSATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamConversation[]) : [];
    all.push(conversation);
    await orgStorageService.saveData(TEAM_CONVERSATIONS_KEY, JSON.stringify(all));

    return conversation;
  }

  /** Get conversations for a team */
  async getConversationsForTeam(teamId: string): Promise<OrgTeamConversation[]> {
    const data = await orgStorageService.loadData(TEAM_CONVERSATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamConversation[]) : [];
    return all.filter((c) => c.teamId === teamId);
  }

  /** Get conversation by ID */
  async getConversation(conversationId: string): Promise<OrgTeamConversation | null> {
    const data = await orgStorageService.loadData(TEAM_CONVERSATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamConversation[]) : [];
    return all.find((c) => c.id === conversationId) ?? null;
  }

  /** Update conversation */
  async updateConversation(
    conversationId: string,
    title: string,
    backendConversationId?: string
  ): Promise<OrgTeamConversation | null> {
    const data = await orgStorageService.loadData(TEAM_CONVERSATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamConversation[]) : [];
    const idx = all.findIndex((c) => c.id === conversationId);
    if (idx === -1) return null;

    all[idx].title = title;
    if (backendConversationId !== undefined) {
      all[idx].backendConversationId = backendConversationId;
    }
    all[idx].updatedAt = Date.now();
    await orgStorageService.saveData(TEAM_CONVERSATIONS_KEY, JSON.stringify(all));
    return all[idx];
  }

  /** Delete conversation */
  async deleteConversation(conversationId: string): Promise<boolean> {
    const data = await orgStorageService.loadData(TEAM_CONVERSATIONS_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamConversation[]) : [];
    const idx = all.findIndex((c) => c.id === conversationId);
    if (idx === -1) return false;

    all.splice(idx, 1);
    await orgStorageService.saveData(TEAM_CONVERSATIONS_KEY, JSON.stringify(all));
    return true;
  }
}

/** Team-scoped directives */
export class OrgTeamDirectiveService {
  /** Create team directive */
  async createDirective(teamId: string, content: string): Promise<OrgTeamDirective> {
    const now = Date.now();
    const directive: OrgTeamDirective = {
      id: randomUUID(),
      teamId,
      content,
      createdAt: now,
      updatedAt: now,
    };

    const data = await orgStorageService.loadData(TEAM_DIRECTIVES_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamDirective[]) : [];
    all.push(directive);
    await orgStorageService.saveData(TEAM_DIRECTIVES_KEY, JSON.stringify(all));

    return directive;
  }

  /** Get directives for a team */
  async getDirectivesForTeam(teamId: string): Promise<OrgTeamDirective[]> {
    const data = await orgStorageService.loadData(TEAM_DIRECTIVES_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamDirective[]) : [];
    return all.filter((d) => d.teamId === teamId);
  }

  /** Get directive by ID */
  async getDirective(directiveId: string): Promise<OrgTeamDirective | null> {
    const data = await orgStorageService.loadData(TEAM_DIRECTIVES_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamDirective[]) : [];
    return all.find((d) => d.id === directiveId) ?? null;
  }

  /** Update directive */
  async updateDirective(
    directiveId: string,
    content: string,
    backendConversationId?: string
  ): Promise<OrgTeamDirective | null> {
    const data = await orgStorageService.loadData(TEAM_DIRECTIVES_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamDirective[]) : [];
    const idx = all.findIndex((d) => d.id === directiveId);
    if (idx === -1) return null;

    all[idx].content = content;
    if (backendConversationId !== undefined) {
      all[idx].backendConversationId = backendConversationId;
    }
    all[idx].updatedAt = Date.now();
    await orgStorageService.saveData(TEAM_DIRECTIVES_KEY, JSON.stringify(all));
    return all[idx];
  }

  /** Delete directive */
  async deleteDirective(directiveId: string): Promise<boolean> {
    const data = await orgStorageService.loadData(TEAM_DIRECTIVES_KEY);
    const all = data ? (JSON.parse(data) as OrgTeamDirective[]) : [];
    const idx = all.findIndex((d) => d.id === directiveId);
    if (idx === -1) return false;

    all.splice(idx, 1);
    await orgStorageService.saveData(TEAM_DIRECTIVES_KEY, JSON.stringify(all));
    return true;
  }
}

/** Migration orchestrator - coordinates full project-to-team migration */
/** Minimal shape of a project-scope directive record stored in org storage. */
type StoredDirectiveRecord = {
  id: string;
  content?: string;
  directive?: string;
  projectId?: string;
  teamId?: string;
  backendConversationId?: string;
};

export class OrgMigrationOrchestrator {
  private migrationService = new OrgProjectMigrationService();
  private conversationService = new OrgTeamConversationService();
  private directiveService = new OrgTeamDirectiveService();

  private readonly CONVERSATIONS_KEY = 'aionui:org-conversations';
  private readonly DIRECTIVES_KEY = 'aionui:org-directives';
  private readonly PROJECTS_KEY = 'aionui:org-projects';
  private readonly folderBoundaryService = new OrgFolderBoundaryService();

  /** Execute full project-to-team migration with snapshot-based rollback */
  async migrateProjectToTeam(
    projectId: string,
    teamId: string,
    options: {
      preserveFolder?: boolean;
      preserveChats?: boolean;
      preserveTasks?: boolean;
      preserveBackendLinks?: boolean;
      /** Explicit reviewed decision that authorizes a conflicting folder situation */
      folderReview?: OrgFolderReviewChoice;
    } = {}
  ): Promise<{
    success: boolean;
    migrationId: string;
    error?: string;
    migratedConversations?: number;
    migratedDirectives?: number;
  }> {
    // Keys that will be modified during migration - snapshot for rollback
    // Source-scope keys are included because migration now persists updated
    // project-scope records (previously discarded), so a partial failure must
    // restore them as well.
    const affectedKeys = [
      this.CONVERSATIONS_KEY,
      this.DIRECTIVES_KEY,
      'aionui:org-team-conversations',
      'aionui:org-team-directives',
      'aionui:org-project-migrations',
      'aionui:org-project-migration-mappings',
    ];

    // 1. Create migration record (status 'pending')
    const migration = await this.migrationService.createMigration(projectId, teamId);
    const migrationId = migration.id;

    // 2. Create mapping
    await this.migrationService.createMigrationMapping(projectId, teamId, options);

    // Take snapshot AFTER initial records created, BEFORE data migration.
    // Snapshot failure must be handled like any other failure (no partial writes).
    let snapshot: Map<string, string | null> | undefined;
    let previousBoundary: Awaited<ReturnType<OrgFolderBoundaryService['getBoundary']>> | undefined;
    let boundaryChanged = false;

    try {
      snapshot = await orgStorageService.snapshotKeys(affectedKeys);

      // 3. Migrate conversations (if enabled)
      let migratedConversations = 0;
      if (options.preserveChats !== false) {
        migratedConversations = await this.migrateConversations(
          projectId,
          teamId,
          options.preserveBackendLinks ?? true
        );
      }

      // 4. Migrate directives (if enabled)
      let migratedDirectives = 0;
      if (options.preserveTasks !== false) {
        migratedDirectives = await this.migrateDirectives(projectId, teamId, options.preserveBackendLinks ?? true);
      }

      // 5. Preserve project folder into team scope (never widens or overwrites grants)
      if (options.preserveFolder !== false) {
        const folder = await this.preserveProjectFolder(projectId, teamId, options.folderReview);
        previousBoundary = folder.previousBoundary;
        boundaryChanged = folder.changed;
      }

      // 6. Mark as verified with counts
      await this.migrationService.updateMigrationStatus(migrationId, 'verified', undefined, {
        migratedConversations,
        migratedDirectives,
      });

      return { success: true, migrationId, migratedConversations, migratedDirectives };
    } catch (error) {
      // Rollback: restore all affected keys from snapshot taken before data migration
      if (snapshot) {
        await orgStorageService.restoreSnapshot(snapshot);
      }
      // Rollback folder boundary only if this migration created/changed it
      if (boundaryChanged) {
        if (previousBoundary) {
          await this.folderBoundaryService.setBoundary(
            teamId,
            previousBoundary.rootPath,
            previousBoundary.allowSubfolders
          );
        } else {
          await this.folderBoundaryService.removeBoundary(teamId);
        }
      }
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      // Re-create migration record with failed status (since it was rolled back)
      await this.migrationService.updateMigrationStatus(migrationId, 'failed', errorMsg);
      return { success: false, migrationId, error: errorMsg };
    }
  }

  /** Migrate conversations from project scope to team scope */
  private async migrateConversations(
    projectId: string,
    teamId: string,
    preserveBackendLinks: boolean
  ): Promise<number> {
    const data = await orgStorageService.loadData(this.CONVERSATIONS_KEY);
    if (!data) return 0;

    const conversations = JSON.parse(data) as OrgConversation[];
    const migratedSourceIds = await this.getMigratedSourceIds(projectId, 'conversation');
    const projectConversations = conversations.filter((c) => c.projectId === projectId && !migratedSourceIds.has(c.id));
    if (projectConversations.length === 0) return 0;

    const updatedById = new Map<string, OrgConversation>();

    for (const conv of projectConversations) {
      const teamConv = await this.conversationService.createConversation(teamId, conv.title);
      // Updated project-scope record: team becomes home, project association removed
      const updatedConv: OrgConversation = {
        ...conv,
        teamId,
        projectId: undefined, // Remove project association
        backendConversationId: preserveBackendLinks ? conv.backendConversationId : undefined,
      };
      updatedById.set(conv.id, updatedConv);

      // Mirror title/backend link onto the team-scope record
      await this.conversationService.updateConversation(
        teamConv.id,
        updatedConv.title,
        preserveBackendLinks ? conv.backendConversationId : undefined
      );

      // Create migration mapping with durable source/target traceability
      await this.migrationService.createMigrationMapping(
        projectId,
        teamId,
        {
          preserveFolder: true,
          preserveChats: true,
          preserveTasks: true,
          preserveBackendLinks,
        },
        { sourceRecordId: conv.id, targetRecordId: teamConv.id, recordKind: 'conversation' }
      );
    }

    // Persist the updated source records (previously discarded) in a single write
    const nextConversations = conversations.map((c) => updatedById.get(c.id) ?? c);
    await orgStorageService.saveData(this.CONVERSATIONS_KEY, JSON.stringify(nextConversations));

    return projectConversations.length;
  }

  /** Source record ids already mapped for a project + record kind (idempotency guard) */
  private async getMigratedSourceIds(
    projectId: string,
    recordKind: 'conversation' | 'directive' | 'folder'
  ): Promise<Set<string>> {
    const mappings = await this.migrationService.getMigrationMappingsForProject(projectId);
    return new Set(
      mappings
        .filter((m) => m.recordKind === recordKind && typeof m.sourceRecordId === 'string')
        .map((m) => m.sourceRecordId as string)
    );
  }

  /** Project's canonical folder path, normalized; null when the project has none */
  private async getProjectFolderPath(projectId: string): Promise<string | null> {
    const data = await orgStorageService.loadData(this.PROJECTS_KEY);
    if (!data) return null;
    const projects = JSON.parse(data) as OrgProject[];
    const raw = projects.find((p) => p.id === projectId)?.workspacePath?.trim();
    return raw ? path.normalize(raw) : null;
  }

  /** True when the team folder grant was explicitly revoked (row present with null value) */
  private async isFolderBoundaryRevoked(teamId: string): Promise<boolean> {
    const db = await orgStorageService.getDriver();
    const row = db.prepare('SELECT value FROM org_state WHERE key = ?').get(`team_folder_boundary:${teamId}`) as
      | { value: string }
      | undefined;
    return row?.value === 'null';
  }

  /**
   * Blocking reason for folder preservation, or null when migration may proceed.
   * Ambiguous/conflicting roots block until an explicit reviewed choice is supplied.
   * An explicit revocation is never overridable.
   */
  async getFolderConflict(projectId: string, teamId: string, review?: OrgFolderReviewChoice): Promise<string | null> {
    const projectFolder = await this.getProjectFolderPath(projectId);
    if (!projectFolder) return null;

    if (await this.isFolderBoundaryRevoked(teamId)) {
      return `Team folder authorization for ${teamId} was explicitly revoked; review required before migrating project ${projectId}.`;
    }

    const boundary = await this.folderBoundaryService.getBoundary(teamId);
    if (!boundary) {
      if (review?.acceptExistingTeamRoot) {
        return `No existing team folder grant for ${teamId} to accept; provide the project folder instead.`;
      }
      return null;
    }

    if (path.normalize(boundary.rootPath) === projectFolder) {
      return null;
    }

    if (review?.acceptExistingTeamRoot) {
      // Reviewed decision: reuse the existing destination grant unchanged (no widening)
      return null;
    }

    return `Conflicting team folder boundary for ${teamId}: existing "${boundary.rootPath}" differs from project folder "${projectFolder}". Review required before migration.`;
  }

  /** Existing team boundary root, if any (for explicit review selection in UI) */
  async getExistingTeamRoot(teamId: string): Promise<string | null> {
    const boundary = await this.folderBoundaryService.getBoundary(teamId);
    return boundary ? path.normalize(boundary.rootPath) : null;
  }

  /**
   * Preserve the project's authorized folder into team scope.
   * Establishes a boundary only from the project's own authorized path; never widens
   * destination grants and never overwrites an existing boundary or revocation.
   */
  private async preserveProjectFolder(
    projectId: string,
    teamId: string,
    review?: OrgFolderReviewChoice
  ): Promise<{
    previousBoundary: Awaited<ReturnType<OrgFolderBoundaryService['getBoundary']>> | undefined;
    changed: boolean;
  }> {
    const projectFolder = await this.getProjectFolderPath(projectId);
    if (!projectFolder) {
      // No authorized source folder: nothing to preserve and nothing to widen
      return { previousBoundary: undefined, changed: false };
    }

    const conflict = await this.getFolderConflict(projectId, teamId, review);
    if (conflict) {
      throw new Error(conflict);
    }

    const previousBoundary = await this.folderBoundaryService.getBoundary(teamId);
    let changed = false;
    let targetRoot = projectFolder;

    if (previousBoundary) {
      // Reviewed: keep the existing destination grant untouched (never widen)
      targetRoot = path.normalize(previousBoundary.rootPath);
    } else {
      await this.folderBoundaryService.setBoundary(teamId, projectFolder, true);
      changed = true;
    }

    // Per-record traceability for the preserved folder path
    await this.migrationService.createMigrationMapping(
      projectId,
      teamId,
      { preserveFolder: true, preserveChats: true, preserveTasks: true, preserveBackendLinks: true },
      { sourceRecordId: projectFolder, targetRecordId: targetRoot, recordKind: 'folder' }
    );

    return { previousBoundary, changed };
  }

  /** Migrate directives from project scope to team scope */
  private async migrateDirectives(projectId: string, teamId: string, preserveBackendLinks: boolean): Promise<number> {
    // Directives are managed via OrgRunManager - load from database
    // For now, use the JSON storage key for org_directives if it exists
    const DIRECTIVES_KEY = 'aionui:org-directives';
    const data = await orgStorageService.loadData(DIRECTIVES_KEY);
    if (!data) return 0;

    const directives = JSON.parse(data) as StoredDirectiveRecord[];
    const migratedSourceIds = await this.getMigratedSourceIds(projectId, 'directive');
    const projectDirectives = directives.filter((d) => d.projectId === projectId && !migratedSourceIds.has(d.id));
    if (projectDirectives.length === 0) return 0;

    const updatedById = new Map<string, StoredDirectiveRecord>();

    for (const dir of projectDirectives) {
      const teamDir = await this.directiveService.createDirective(
        teamId,
        dir.content || dir.directive || 'Migrated directive'
      );
      // Updated project-scope record: team becomes home, project association removed
      const updatedDir: StoredDirectiveRecord = {
        ...dir,
        teamId,
        projectId: undefined,
        backendConversationId: preserveBackendLinks ? dir.backendConversationId : undefined,
      };
      updatedById.set(dir.id, updatedDir);

      await this.directiveService.updateDirective(
        teamDir.id,
        updatedDir.content || updatedDir.directive,
        preserveBackendLinks ? dir.backendConversationId : undefined
      );

      // Create migration mapping with durable source/target traceability
      await this.migrationService.createMigrationMapping(
        projectId,
        teamId,
        {
          preserveFolder: true,
          preserveChats: true,
          preserveTasks: true,
          preserveBackendLinks,
        },
        { sourceRecordId: dir.id, targetRecordId: teamDir.id, recordKind: 'directive' }
      );
    }

    // Persist the updated source records (previously discarded) in a single write
    const nextDirectives = directives.map((d) => updatedById.get(d.id) ?? d);
    await orgStorageService.saveData(DIRECTIVES_KEY, JSON.stringify(nextDirectives));

    return projectDirectives.length;
  }

  /** Preview migration (dry-run) - shows what would be migrated without applying */
  async previewMigration(
    projectId: string,
    teamId: string
  ): Promise<{
    conversationsToMigrate: number;
    directivesToMigrate: number;
    ambiguousMappings: {
      conversations: Array<{ id: string; title: string; projectId: string | null | undefined }>;
      directives: Array<{ id: string; content: string; projectId: string | null | undefined }>;
    };
    options: {
      preserveFolder: boolean;
      preserveChats: boolean;
      preserveTasks: boolean;
      preserveBackendLinks: boolean;
    };
    /** Blocking reason when folder preservation cannot proceed (null = safe) */
    folderConflict: string | null;
    /** Project folder that would be preserved, if any */
    projectFolderPath: string | null;
    /** Existing team boundary root, if any (destination for an explicit review choice) */
    existingTeamRootPath: string | null;
  }> {
    const CONVERSATIONS_KEY = 'aionui:org-conversations';
    const DIRECTIVES_KEY = 'aionui:org-directives';

    // Load conversations
    const convData = await orgStorageService.loadData(CONVERSATIONS_KEY);
    const allConversations = convData ? (JSON.parse(convData) as OrgConversation[]) : [];
    const projectConversations = allConversations.filter((c) => c.projectId === projectId);
    const ambiguousConversations = allConversations.filter((c) => c.projectId === undefined || c.projectId === null);

    // Load directives
    const dirData = await orgStorageService.loadData(DIRECTIVES_KEY);
    const allDirectives = dirData ? (JSON.parse(dirData) as StoredDirectiveRecord[]) : [];
    const projectDirectives = allDirectives.filter((d) => d.projectId === projectId);
    const ambiguousDirectives = allDirectives.filter((d) => d.projectId === undefined || d.projectId === null);

    return {
      conversationsToMigrate: projectConversations.length,
      directivesToMigrate: projectDirectives.length,
      folderConflict: await this.getFolderConflict(projectId, teamId),
      projectFolderPath: await this.getProjectFolderPath(projectId),
      existingTeamRootPath: await this.getExistingTeamRoot(teamId),
      ambiguousMappings: {
        conversations: ambiguousConversations.map((c) => ({ id: c.id, title: c.title, projectId: c.projectId })),
        directives: ambiguousDirectives.map((d) => ({
          id: d.id,
          content: d.content || d.directive || '',
          projectId: d.projectId,
        })),
      },
      options: {
        preserveFolder: true,
        preserveChats: true,
        preserveTasks: true,
        preserveBackendLinks: true,
      },
    };
  }

  /** Verify migration completed successfully */
  async verifyMigration(migrationId: string): Promise<{ verified: boolean; issues: string[] }> {
    const issues: string[] = [];

    const migration = await this.migrationService.getMigrationById(migrationId);
    if (!migration) {
      return { verified: false, issues: ['Migration not found'] };
    }

    if (migration.status !== 'verified') {
      issues.push(`Migration status is ${migration.status}, expected verified`);
    }

    // Check team exists
    const team = await orgTeamService.getTeam(migration.teamId!);
    if (!team) {
      issues.push(`Target team ${migration.teamId} not found`);
    }

    // Verify team conversations exist (stored in org_storage)
    const teamConvsData = await orgStorageService.loadData('aionui:org-team-conversations');
    const teamConvs = (teamConvsData ? JSON.parse(teamConvsData) : []) as Array<{ teamId?: string }>;
    const teamConversationsForTeam = teamConvs.filter((c) => c.teamId === migration.teamId);
    if (teamConversationsForTeam.length !== migration.migratedConversations) {
      issues.push(
        `Conversation count mismatch: expected ${migration.migratedConversations}, found ${teamConversationsForTeam.length}`
      );
    }

    // Verify team directives exist
    const teamDirsData = await orgStorageService.loadData('aionui:org-team-directives');
    const teamDirs = (teamDirsData ? JSON.parse(teamDirsData) : []) as Array<{ teamId?: string }>;
    const teamDirectivesForTeam = teamDirs.filter((d) => d.teamId === migration.teamId);
    if (teamDirectivesForTeam.length !== migration.migratedDirectives) {
      issues.push(
        `Directive count mismatch: expected ${migration.migratedDirectives}, found ${teamDirectivesForTeam.length}`
      );
    }

    return { verified: issues.length === 0, issues };
  }

  /** Get migration status for all projects */
  async getAllMigrationStatuses(): Promise<OrgProjectMigration[]> {
    return this.migrationService.listMigrations();
  }
}

// Singleton instances
export const orgProjectMigrationService = new OrgProjectMigrationService();
export const orgTeamConversationService = new OrgTeamConversationService();
export const orgTeamDirectiveService = new OrgTeamDirectiveService();
export const orgMigrationOrchestrator = new OrgMigrationOrchestrator();
