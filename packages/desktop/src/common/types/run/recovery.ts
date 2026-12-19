export type OrgRecoveryScope = { workProjectId: string; rootPath: string; runId?: string };
export type OrgRecoveryCreate = OrgRecoveryScope & { selectedPaths: string[]; title?: string };
export type OrgRecoveryRestore = OrgRecoveryScope & {
  checkpointId: string;
  selectedPaths: string[];
  expectedCurrentDigests?: Readonly<Record<string, string>>;
  force?: boolean;
};
/** One file in a restore preview (see planManifestRestore in the main process). */
export type OrgRecoveryRestorePlanEntry = {
  path: string;
  currentDigest: string | null;
  checkpointDigest: string;
  size: number;
  conflict: boolean;
  /** First changed line present in the current file, when available. */
  conflictLine?: number;
};
export type OrgWorktreeInfo = { rootPath: string; branch?: string; head?: string; isMainWorktree?: boolean };
export type OrgWorktreeCreate = OrgRecoveryScope & { branch?: string };
export type OrgWorktreeRemove = OrgRecoveryScope & { worktreePath: string };
export type OrgRecoveryInfo = {
  checkpoints: string[];
  manifests: { checkpointId: string; title?: string; files: { path: string }[] }[];
  worktreeInfo: OrgWorktreeInfo | null;
};
