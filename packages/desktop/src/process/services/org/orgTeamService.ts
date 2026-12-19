/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * OrgTeamService - Phase 2 durable team-scoped data model
 * Manages stable team identity, contracts, and run/dispatch tracking.
 */

import { randomUUID } from 'crypto';
import type {
  OrgTeam,
  OrgContract,
  OrgRoutedRun,
  OrgRunDispatch,
  OrgRoutedRunStatus,
  OrgRunDispatchStatus,
} from '@/types/organization';
import { orgStorageService } from './orgStorageService';

const ORG_TEAMS_KEY = 'aionui:org-teams';
const ORG_CONTRACTS_KEY = 'aionui:org-contracts';
const ORG_ROUTED_RUNS_KEY = 'aionui:org-routed-runs';
const ORG_RUN_DISPATCH_KEY = 'aionui:org-run-dispatch';

/** Team CRUD operations */
export class OrgTeamService {
  /** Create a new team with stable ID */
  async createTeam(
    name: string,
    departmentId: string,
    folder: string,
    headAgentId: string | null,
    memberIds: string[]
  ): Promise<OrgTeam> {
    const now = Date.now();
    const team: OrgTeam = {
      id: randomUUID(),
      name,
      departmentId,
      folder,
      headAgentId,
      memberIds,
      createdAt: now,
      updatedAt: now,
    };

    const teams = await this.listTeams();
    teams.push(team);
    await orgStorageService.saveData(ORG_TEAMS_KEY, JSON.stringify(teams));

    return team;
  }

  /** Get team by ID */
  async getTeam(teamId: string): Promise<OrgTeam | null> {
    const teams = await this.listTeams();
    return teams.find((t) => t.id === teamId) ?? null;
  }

  /** List all teams */
  async listTeams(): Promise<OrgTeam[]> {
    const data = await orgStorageService.loadData(ORG_TEAMS_KEY);
    if (!data) return [];
    try {
      return JSON.parse(data) as OrgTeam[];
    } catch {
      return [];
    }
  }

  /** Update team */
  async updateTeam(teamId: string, updates: Partial<Omit<OrgTeam, 'id' | 'createdAt'>>): Promise<OrgTeam | null> {
    const teams = await this.listTeams();
    const index = teams.findIndex((t) => t.id === teamId);
    if (index === -1) return null;

    teams[index] = {
      ...teams[index],
      ...updates,
      updatedAt: Date.now(),
    };
    await orgStorageService.saveData(ORG_TEAMS_KEY, JSON.stringify(teams));

    return teams[index];
  }

  /** Delete team */
  async deleteTeam(teamId: string): Promise<boolean> {
    const teams = await this.listTeams();
    const index = teams.findIndex((t) => t.id === teamId);
    if (index === -1) return false;

    teams.splice(index, 1);
    await orgStorageService.saveData(ORG_TEAMS_KEY, JSON.stringify(teams));
    return true;
  }
}

/** Contract CRUD operations */
export class OrgContractService {
  /** Create or update contract for a team */
  async setContract(teamId: string, capabilities: string[], terms: string, version: number): Promise<OrgContract> {
    const now = Date.now();
    const contracts = await this.listContracts();
    const existing = contracts.find((c) => c.teamId === teamId);

    const contract: OrgContract = {
      id: existing?.id ?? randomUUID(),
      teamId,
      capabilities,
      terms,
      version,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existing) {
      const index = contracts.indexOf(existing);
      contracts[index] = contract;
    } else {
      contracts.push(contract);
    }

    await orgStorageService.saveData(ORG_CONTRACTS_KEY, JSON.stringify(contracts));
    return contract;
  }

  /** Get contract by team ID */
  async getContractByTeam(teamId: string): Promise<OrgContract | null> {
    const contracts = await this.listContracts();
    return contracts.find((c) => c.teamId === teamId) ?? null;
  }

  /** List all contracts */
  async listContracts(): Promise<OrgContract[]> {
    const data = await orgStorageService.loadData(ORG_CONTRACTS_KEY);
    if (!data) return [];
    try {
      return JSON.parse(data) as OrgContract[];
    } catch {
      return [];
    }
  }

  /** Delete contract */
  async deleteContract(contractId: string): Promise<boolean> {
    const contracts = await this.listContracts();
    const index = contracts.findIndex((c) => c.id === contractId);
    if (index === -1) return false;

    contracts.splice(index, 1);
    await orgStorageService.saveData(ORG_CONTRACTS_KEY, JSON.stringify(contracts));
    return true;
  }
}

/** Routed run tracking */
export class OrgRoutedRunService {
  /** Create a new routed run */
  async createRoutedRun(
    taskId: string,
    teamId: string,
    fromNodeId: string | null,
    toNodeId: string
  ): Promise<OrgRoutedRun> {
    const now = Date.now();
    const run: OrgRoutedRun = {
      id: randomUUID(),
      taskId,
      teamId,
      fromNodeId,
      toNodeId,
      status: 'pending',
      startedAt: null,
      endedAt: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };

    const runs = await this.listRuns();
    runs.push(run);
    await orgStorageService.saveData(ORG_ROUTED_RUNS_KEY, JSON.stringify(runs));

    return run;
  }

  /** Get run by ID */
  async getRun(runId: string): Promise<OrgRoutedRun | null> {
    const runs = await this.listRuns();
    return runs.find((r) => r.id === runId) ?? null;
  }

  /** Get runs by task ID */
  async getRunsByTask(taskId: string): Promise<OrgRoutedRun[]> {
    const runs = await this.listRuns();
    return runs.filter((r) => r.taskId === taskId);
  }

  /** Get runs by team ID */
  async getRunsByTeam(teamId: string): Promise<OrgRoutedRun[]> {
    const runs = await this.listRuns();
    return runs.filter((r) => r.teamId === teamId);
  }

  /** Update run status */
  async updateRunStatus(runId: string, status: OrgRoutedRunStatus, error?: string): Promise<OrgRoutedRun | null> {
    const runs = await this.listRuns();
    const run = runs.find((r) => r.id === runId);
    if (!run) return null;

    run.status = status;
    run.updatedAt = Date.now();
    if (error !== undefined) run.error = error;
    if (status === 'running' && !run.startedAt) run.startedAt = Date.now();
    if (['completed', 'failed', 'cancelled'].includes(status) && !run.endedAt) run.endedAt = Date.now();

    await orgStorageService.saveData(ORG_ROUTED_RUNS_KEY, JSON.stringify(runs));
    return run;
  }

  /** List all runs */
  async listRuns(): Promise<OrgRoutedRun[]> {
    const data = await orgStorageService.loadData(ORG_ROUTED_RUNS_KEY);
    if (!data) return [];
    try {
      return JSON.parse(data) as OrgRoutedRun[];
    } catch {
      return [];
    }
  }
}

/** Run dispatch tracking */
export class OrgRunDispatchService {
  /** Create a new dispatch record */
  async createDispatch(runId: string, agentId: string): Promise<OrgRunDispatch> {
    const now = Date.now();
    const dispatch: OrgRunDispatch = {
      id: randomUUID(),
      runId,
      agentId,
      status: 'queued',
      dispatchedAt: now,
      startedAt: null,
      completedAt: null,
      error: null,
    };

    const dispatches = await this.listDispatches();
    dispatches.push(dispatch);
    await orgStorageService.saveData(ORG_RUN_DISPATCH_KEY, JSON.stringify(dispatches));

    return dispatch;
  }

  /** Get dispatch by ID */
  async getDispatch(dispatchId: string): Promise<OrgRunDispatch | null> {
    const dispatches = await this.listDispatches();
    return dispatches.find((d) => d.id === dispatchId) ?? null;
  }

  /** Get dispatches by run ID */
  async getDispatchesByRun(runId: string): Promise<OrgRunDispatch[]> {
    const dispatches = await this.listDispatches();
    return dispatches.filter((d) => d.runId === runId);
  }

  /** Update dispatch status */
  async updateDispatchStatus(
    dispatchId: string,
    status: OrgRunDispatchStatus,
    error?: string
  ): Promise<OrgRunDispatch | null> {
    const dispatches = await this.listDispatches();
    const dispatch = dispatches.find((d) => d.id === dispatchId);
    if (!dispatch) return null;

    dispatch.status = status;
    if (error !== undefined) dispatch.error = error;
    if (status === 'started' && !dispatch.startedAt) dispatch.startedAt = Date.now();
    if (['completed', 'failed', 'cancelled'].includes(status) && !dispatch.completedAt)
      dispatch.completedAt = Date.now();

    await orgStorageService.saveData(ORG_RUN_DISPATCH_KEY, JSON.stringify(dispatches));
    return dispatch;
  }

  /** List all dispatches */
  async listDispatches(): Promise<OrgRunDispatch[]> {
    const data = await orgStorageService.loadData(ORG_RUN_DISPATCH_KEY);
    if (!data) return [];
    try {
      return JSON.parse(data) as OrgRunDispatch[];
    } catch {
      return [];
    }
  }
}

// Singleton instances
export const orgTeamService = new OrgTeamService();
export const orgContractService = new OrgContractService();
export const orgRoutedRunService = new OrgRoutedRunService();
export const orgRunDispatchService = new OrgRunDispatchService();
