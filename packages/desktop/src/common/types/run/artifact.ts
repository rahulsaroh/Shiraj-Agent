type ArtifactMetadata = {
  id: string;
  runId: string;
  projectId: string;
  name: string;
  updatedAt: number;
  previewRoute?: string;
  checkpointId?: string;
};

export type WorkArtifact = ArtifactMetadata &
  ({ kind: 'file'; path: string; url?: never } | { kind: 'external'; url: string; path?: never });

/** Validate an opaque identifier without interpreting it as a filesystem path. */
export function isArtifactIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,255}$/.test(value);
}

/** Validate and copy only artifact metadata; filesystem authorization belongs to the main process. */
export function parseWorkArtifact(value: unknown): WorkArtifact {
  if (!value || typeof value !== 'object') throw new Error('Invalid artifact metadata');
  const { id, runId, projectId, name, updatedAt, previewRoute, checkpointId, kind, path, url } = value as Record<
    string,
    unknown
  >;
  if (
    !isArtifactIdentifier(id) ||
    !isArtifactIdentifier(runId) ||
    !isArtifactIdentifier(projectId) ||
    typeof name !== 'string' ||
    !name.trim() ||
    typeof updatedAt !== 'number' ||
    !Number.isSafeInteger(updatedAt) ||
    updatedAt < 0 ||
    (checkpointId !== undefined && !isArtifactIdentifier(checkpointId)) ||
    (previewRoute !== undefined && (typeof previewRoute !== 'string' || !/^\/(?!\/)[^\\\s]*$/.test(previewRoute)))
  ) {
    throw new Error('Invalid artifact metadata');
  }
  const metadata: ArtifactMetadata = { id, runId, projectId, name, updatedAt };
  if (typeof previewRoute === 'string') metadata.previewRoute = previewRoute;
  if (typeof checkpointId === 'string') metadata.checkpointId = checkpointId;
  if (kind === 'file' && typeof path === 'string' && path.trim() && !path.includes('\0') && url === undefined) {
    return { ...metadata, kind, path };
  }
  if (kind === 'external' && typeof url === 'string' && path === undefined && /^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (!parsed.username && !parsed.password) return { ...metadata, kind, url: parsed.href };
    } catch {
      // Reject invalid external URLs using the same error as other invalid locations.
    }
  }
  throw new Error('Invalid artifact location');
}

/** Build a legacy unregistered file descriptor. Use the main service for registration. */
export function createArtifact(runId: string, filePath: string, updatedAt = Date.now()) {
  const normalized = filePath.trim();
  return {
    id: `${runId}:${normalized}`,
    runId,
    path: normalized,
    name: normalized.split(/[\\/]/).at(-1) ?? normalized,
    kind: 'file' as const,
    updatedAt,
  };
}
