import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { Agent, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, parse, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { windowsHost } from './windowsHost';
import { confinedRun, requestRun, type ConfinedRun } from './pipeClient';
import { openRunBridge, type RunBridgeOptions } from './runBridge';

type LaunchOptions = Omit<RunBridgeOptions, 'token'> & {
  exe: string;
  resources: string;
  script: string;
  team: string;
  teamId: string;
  runId: string;
};

async function firstLine(child: ChildProcessWithoutNullStreams, timeout: number): Promise<string> {
  const reader = createInterface({ input: child.stdout });
  let diagnostics = '';
  child.stderr.on('data', (chunk: Buffer) => {
    diagnostics = (diagnostics + chunk.toString()).slice(-1000);
  });
  try {
    const result = await Promise.race([
      once(reader, 'line', { signal: AbortSignal.timeout(timeout) }),
      once(child, 'exit').then(() => {
        throw new Error('Confined host exited: ' + diagnostics);
      }),
      once(child, 'error').then(([error]) => {
        throw error;
      }),
    ]);
    return String(result[0]);
  } finally {
    reader.close();
  }
}

/** Start an ephemeral backend for an already authorized, persisted team root. */
export async function withRunBackend<T>(options: LaunchOptions, work: () => Promise<T>): Promise<T> {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Unsupported confinement platform');
  const team = await realpath(options.team);
  if (
    !options.models.length ||
    !options.teamId ||
    !options.runId ||
    options.scope.teamId !== options.teamId ||
    options.scope.runId !== options.runId ||
    !/^[a-z]:\\/i.test(team) ||
    team === parse(team).root ||
    team.toLowerCase() !== resolve(options.team).toLowerCase() ||
    !(await lstat(team)).isDirectory()
  )
    throw new Error('Invalid confined run scope');
  const manifest = JSON.parse(await readFile(join(options.resources, 'manifest.json'), 'utf8')) as {
    node?: { root: string; executable: string };
  };
  if (
    !manifest.node ||
    !/^node\/node-v[0-9.]+-win-x64$/.test(manifest.node.root) ||
    manifest.node.executable !== 'node.exe'
  )
    throw new Error('Invalid managed Node runtime');
  const root = await mkdtemp(join(tmpdir(), 'aion-team-'));
  const runtime = join(root, 'runtime');
  const data = join(root, 'data');
  const id = randomBytes(16).toString('hex');
  const prefix = '\\\\.\\pipe\\';
  const modelPipe = prefix + 'aion-model-' + id;
  const run: ConfinedRun = {
    teamId: options.teamId,
    team,
    runId: options.runId,
    agent: new Agent({ keepAlive: true, maxSockets: 1 }),
    pipe: prefix + 'aion-control-' + id,
    orgPipe: prefix + 'aion-org-' + id,
    script: join(runtime, 'org.cjs'),
    node: join(runtime, 'managed-resources', manifest.node.root, manifest.node.executable),
    token: randomBytes(32).toString('hex'),
  };
  const servers: Server[] = [];
  const relays: ChildProcessWithoutNullStreams[] = [];
  let host: ChildProcessWithoutNullStreams | undefined;
  let launched = false;
  try {
    await mkdir(runtime);
    await mkdir(data);
    await copyFile(options.exe, join(runtime, 'aioncore.exe'));
    await copyFile(options.script, run.script);
    // Keep transport credentials in the read-only runtime. MCP session snapshots
    // can omit environment entries. The Node CLI refuses a missing env file.
    await writeFile(
      run.script + '.env',
      'AIONUI_ORG_BRIDGE_PIPE=' + run.orgPipe + '\nAIONUI_ORG_BRIDGE_TOKEN=' + run.token + '\n',
      { flag: 'wx' }
    );
    await cp(options.resources, join(runtime, 'managed-resources'), {
      recursive: true,
      filter: async (file) => {
        if ((await lstat(file)).isSymbolicLink()) throw new Error('Unexpected managed resource link');
        return true;
      },
    });
    const system = process.env.SystemRoot;
    if (!system) throw new Error('Missing Windows directory');
    const env = {
      SystemRoot: system,
      windir: system,
      TEMP: root,
      TMP: root,
      PATHEXT: '.EXE;.COM;.CMD;.BAT',
      PATH: join(system, 'System32'),
      ComSpec: join(system, 'System32', 'cmd.exe'),
    };
    // Windows PowerShell exits without running commands in a detached console.
    // Use the managed Node runtime to give it ordinary redirected handles.
    // Keep the supervisor executable and working directory outside the staging
    // tree so Windows can release the entire tree on an abrupt desktop exit.
    const supervisor = resolve(options.resources, manifest.node.root, manifest.node.executable);
    host = spawn(
      supervisor,
      [
        '-e',
        "const r=require('node:child_process').spawnSync(process.argv[1],process.argv.slice(2),{windowsHide:true});process.exitCode=r.status??1",
        join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'try { & ([scriptblock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:AION_HOST)))) } catch { [IO.File]::WriteAllText((Join-Path $env:TEMP failed), $_.Exception.Message); exit 1 }',
      ],
      // Windows otherwise kills the supervisor with Node's job before its
      // finally block can revoke the profile. Monitor the parent by handle.
      {
        windowsHide: true,
        detached: true,
        cwd: system,
        env: {
          ...env,
          AION_HOST: Buffer.from(windowsHost).toString('base64'),
          AION_CONFIG: JSON.stringify({
            staging: root,
            runtime,
            data,
            id,
            team,
            modelPipe,
            pipe: run.pipe,
            parentPid: process.pid,
          }),
        },
      }
    );
    let spawnError: Error | undefined;
    host.on('error', (error) => {
      spawnError = error;
    });
    const deadline = Date.now() + 45000;
    let ready = '';
    while (!ready) {
      if (spawnError) throw spawnError;
      if (host.exitCode !== null || Date.now() >= deadline)
        throw new Error(await readFile(join(root, 'failed'), 'utf8').catch(() => 'Confined host unavailable'));
      await delay(50);
      ready = await readFile(join(root, 'ready'), 'utf8').catch(() => '');
    }
    const sid = ready.split(' ')[0];
    if (!/^S-1-15-2-\d+(-\d+){6}$/.test(sid)) throw new Error('AppContainer launch failed');
    launched = true;
    for (const kind of ['model', 'org'] as const) {
      const pipe = kind === 'model' ? modelPipe : run.orgPipe;
      const bridge = await openRunBridge({ ...options, token: run.token }, kind);
      servers.push(bridge.server);
      const child = spawn(
        options.exe,
        [
          '--data-dir',
          join(root, kind),
          'gateway-relay',
          '--pipe',
          pipe,
          '--profile-sid',
          sid,
          '--forward',
          '127.0.0.1:' + bridge.port,
          '--parent-pid',
          String(process.pid),
        ],
        { windowsHide: true, cwd: root, env }
      );
      relays.push(child);
      if ((await firstLine(child, 15000)) !== 'AIONCORE_ORG_RELAY_LISTENING ' + pipe)
        throw new Error('Relay startup failed');
    }
    if (!(await requestRun(run, '/health')).ok) throw new Error('Confined backend unhealthy');
    const provider = await requestRun(run, '/api/providers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'aionui-native-gateway',
        name: 'Model Provider Hub (Gateway)',
        platform: 'custom',
        base_url: 'http://aion-model.invalid/v1',
        api_key: run.token,
        models: options.models,
        enabled: true,
        capabilities: [{ type: 'text' }, { type: 'function_calling' }],
      }),
    });
    if (!provider.ok) throw new Error('Confined model setup failed');
    if (
      relays.length !== 2 ||
      relays.some((child) => child.exitCode !== null) ||
      host.exitCode !== null ||
      servers.some((server) => !server.listening)
    )
      throw new Error('A confined channel is unavailable');
    return await confinedRun.run(run, work);
  } finally {
    await cleanup();
  }

  async function cleanup(): Promise<void> {
    run.agent.destroy();
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    for (const child of relays) child.kill();
    if (host && host.exitCode === null && host.pid) {
      const ended = once(host, 'exit', { signal: AbortSignal.timeout(15000) });
      await writeFile(join(root, 'stop'), 'stop');
      try {
        await ended;
      } catch (error) {
        host.kill();
        throw error;
      }
    }
    if (launched && host?.exitCode !== 0) throw new Error('Confined host cleanup failed');
    await rm(root, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
  }
}
