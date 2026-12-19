import { isArtifactIdentifier, parseWorkArtifact, type WorkArtifact } from '@/common/types/run/artifact';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isSensitiveReadTarget } from './folderTools';

type ArtifactRegistration = {
  runId: string;
  projectId: string;
  name?: string;
  previewRoute?: string;
  checkpointId?: string;
} & ({ kind: 'file'; path: string; url?: never } | { kind: 'external'; url: string; path?: never });

type ArtifactScope = Pick<ArtifactRegistration, 'projectId' | 'runId'>;
type ProjectRoots = (projectId: string) => readonly string[];

function assertScope({ runId, projectId }: ArtifactScope): void {
  if (!isArtifactIdentifier(projectId) || !isArtifactIdentifier(runId)) throw new Error('Invalid artifact scope');
}

function inspectPath(target: string): fs.Stats {
  const { root } = path.parse(target);
  let current = root;
  let stat = fs.lstatSync(root);
  for (const segment of target.slice(root.length).split(path.sep).filter(Boolean)) {
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe artifact path');
    current = path.join(current, segment);
    stat = fs.lstatSync(current);
  }
  if (stat.isSymbolicLink()) throw new Error('Unsafe artifact path');
  return stat;
}

function isInside(root: string, target: string): boolean {
  return target !== root && target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

function resolveFile(file: string, roots: readonly string[]): string {
  if (
    typeof file !== 'string' ||
    !file.trim() ||
    file.includes('\0') ||
    file.split(/[\\/]/).includes('..') ||
    (process.platform === 'win32'
      ? /[:]/.test(file.replace(/^[a-z]:[\\/]/i, '')) ||
        /^[\\/]/.test(file) ||
        file.split(/[\\/]/).some((segment) => segment !== '.' && /[. ]$/.test(segment))
      : file.includes('\\'))
  ) {
    throw new Error('Invalid artifact path');
  }
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue;
    const base = path.resolve(root);
    const target = path.resolve(base, file);
    if (!isInside(base, target)) continue;
    try {
      if (inspectPath(base).isDirectory() && inspectPath(target).isFile()) {
        const canonical = fs.realpathSync.native(target);
        if (isInside(fs.realpathSync.native(base), canonical)) return canonical;
      }
    } catch {
      // Missing, unreadable, or linked paths never authorize registration.
    }
  }
  throw new Error('Artifact file is not inside an authorized project root');
}

/** Main-process metadata registry. Use one writer process and an app-owned storage path outside project roots. */
export class OrgArtifactService {
  constructor(
    private readonly metadataPath: string,
    private readonly getProjectRoots: ProjectRoots
  ) {}

  /** Register metadata only. External URLs are not fetched; local file contents are not read. */
  register(input: ArtifactRegistration): WorkArtifact {
    assertScope(input);
    const roots = this.getProjectRoots(input.projectId);
    if (!roots.length) throw new Error('Artifact project has no authorized roots');
    const location =
      input.kind === 'file'
        ? { path: resolveFile(input.path, roots), url: input.url }
        : { url: input.url, path: input.path };
    const artifact = parseWorkArtifact({
      ...input,
      ...location,
      id: randomUUID(),
      updatedAt: Date.now(),
      name: input.name ?? (location.path ? path.basename(location.path) : location.url),
    });
    const records = this.readMetadata();
    const directory = path.dirname(this.metadataPath);
    fs.mkdirSync(directory, { recursive: true });
    const temp = path.join(directory, `.org-artifacts-${randomUUID()}.tmp`);
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, JSON.stringify([...records, artifact]));
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temp, this.metadataPath);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    return artifact;
  }

  /**
   * Read a bounded text preview of a registered file artifact. The stored
   * path is re-resolved against current project roots (canonical, symlink-
   * free) and sensitive targets are refused — preview never reads secrets.
   */
  readPreview(scope: ArtifactScope & { artifactId: string }, maxBytes = 64 * 1024): string {
    assertScope(scope);
    if (!isArtifactIdentifier(scope.artifactId)) throw new Error('Invalid artifact id');
    const artifact = this.readMetadata().find(
      ({ id, projectId, runId, kind }) =>
        id === scope.artifactId && projectId === scope.projectId && runId === scope.runId && kind === 'file'
    );
    if (!artifact?.path) throw new Error('Artifact not found');
    if (isSensitiveReadTarget(artifact.path).isSensitive) throw new Error('Sensitive artifact preview refused');
    const canonical = resolveFile(artifact.path, this.getProjectRoots(scope.projectId));
    const stat = fs.statSync(canonical);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Artifact preview unavailable');
    return fs.readFileSync(canonical, 'utf8');
  }

  /** List a single project/run's metadata. File paths are not authorization to read or export. */
  list(scope: ArtifactScope): WorkArtifact[] {
    assertScope(scope);
    if (!this.getProjectRoots(scope.projectId).length) return [];
    return this.readMetadata().filter(({ projectId, runId }) => projectId === scope.projectId && runId === scope.runId);
  }

  private readMetadata(): WorkArtifact[] {
    let raw: string;
    try {
      raw = fs.readFileSync(this.metadataPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) throw new Error('Invalid artifact metadata store');
    return data.map(parseWorkArtifact);
  }
}
