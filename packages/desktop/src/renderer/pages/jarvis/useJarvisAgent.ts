import { ipcBridge } from '@/common';
import type { IProvider, TProviderWithModel } from '@/common/config/storage';
import { assistantRuntimeKey, isAionrsAssistant, type Assistant } from '@/common/types/agent/assistantTypes';
import { useManagedAgentRuntimeCatalog } from '@/renderer/hooks/agent/useManagedAgents';
import { useConversationAssistants } from '@/renderer/pages/conversation/hooks/useConversationAssistants';
import { buildAgentRuntimeModelInfo } from '@/renderer/utils/model/agentRuntimeCatalog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type JarvisModelOption = {
  key: string;
  label: string;
  groupId: string;
  groupName: string;
  modelId: string;
  modelName: string;
  provider?: IProvider;
};

export type JarvisToolActivity = {
  id: string;
  name: string;
  status: string;
  detail?: string;
};

export type JarvisPendingConfirmation = {
  source: 'agent';
  conversationId: string;
  msgId: string;
  callId: string;
  title: string;
  detail?: string;
  allowKey: string;
  allowAlwaysKey?: string;
  denyKey: string;
};

const WORKSPACE_KEY = 'aion:jarvis:workspace';
const ASSISTANT_KEY = 'aion:jarvis:assistant';
const MODEL_KEY = 'aion:jarvis:model';
const CONVERSATION_KEY = 'aion:jarvis:agent-conversation';

const JARVIS_SYSTEM_PROMPT = [
  'You are JARVIS, an autonomous voice-first AI assistant and engineering agent.',
  'You have direct access to workspace files, code editing tools, and shell commands.',
  'Act proactively: inspect files, make requested edits, run verification commands, and report concise, clear spoken-friendly results.',
  'The user often speaks Hindi, Hinglish (mixed Hindi and English), or Indian-accented English; interpret intent generously even when speech-to-text has minor phonetic typos.',
  'Reply naturally in Hindi or Hinglish when spoken to in Hindi, and in English when spoken to in English.',
  'Keep responses crisp and natural for voice playback—avoid excessive markdown noise unless presenting code or structured findings.',
].join(' ');

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable in private sessions.
  }
}

function extractStreamChunk(data: unknown): string {
  if (typeof data === 'string') return data;
  if (typeof data === 'object' && data !== null && 'content' in data) {
    const content = (data as { content?: unknown }).content;
    return typeof content === 'string' ? content : '';
  }
  return '';
}

function parseToolActivities(data: unknown): {
  tools: JarvisToolActivity[];
  confirmation: Omit<JarvisPendingConfirmation, 'source' | 'conversationId' | 'msgId'> | null;
} {
  const items = Array.isArray(data) ? data : typeof data === 'object' && data !== null ? [data] : [];
  const tools: JarvisToolActivity[] = [];
  let confirmation: Omit<JarvisPendingConfirmation, 'source' | 'conversationId' | 'msgId'> | null = null;

  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    const id = String(item.callId ?? item.call_id ?? item.id ?? tools.length);
    const name = String(item.name ?? item.toolName ?? item.description ?? 'tool');
    const status = String(item.status ?? 'Executing');
    const detail =
      typeof item.description === 'string'
        ? item.description
        : typeof item.renderOutputAsMarkdown === 'string'
          ? item.renderOutputAsMarkdown
          : undefined;
    tools.push({ id, name, status, detail });

    if (status === 'Confirming' && item.confirmationDetails && typeof item.confirmationDetails === 'object') {
      const details = item.confirmationDetails as Record<string, unknown>;
      confirmation = {
        callId: id,
        title: typeof details.title === 'string' ? details.title : name,
        detail:
          typeof details.command === 'string'
            ? details.command
            : typeof details.fileName === 'string'
              ? details.fileName
              : detail,
        allowKey: 'proceed_once',
        allowAlwaysKey: 'proceed_always',
        denyKey: 'cancel',
      };
    }
  }
  return { tools, confirmation };
}

/** Manages Jarvis's dedicated autonomous AionCore agent session with workspace file/shell tools. */
export function useJarvisAgent() {
  const { presetAssistants } = useConversationAssistants();
  const runtimeCatalog = useManagedAgentRuntimeCatalog();
  const [workspace, setWorkspaceState] = useState<string>(() => readStorage(WORKSPACE_KEY));
  const [selectedAssistantId, setSelectedAssistantIdState] = useState<string>(() => readStorage(ASSISTANT_KEY));
  const [providerModels, setProviderModels] = useState<JarvisModelOption[]>([]);
  const [selectedModelKey, setSelectedModelKeyState] = useState<string>(() => readStorage(MODEL_KEY));
  const [conversationId, setConversationId] = useState<string>(() => readStorage(CONVERSATION_KEY));
  const [streamingText, setStreamingText] = useState<string>('');
  const [activeTools, setActiveTools] = useState<JarvisToolActivity[]>([]);
  const [pendingConfirmation, setPendingConfirmation] = useState<JarvisPendingConfirmation | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);

  const conversationIdRef = useRef<string>(conversationId);
  conversationIdRef.current = conversationId;
  const activeTurnRef = useRef<{
    turnId: string;
    resolve: (text: string) => void;
    reject: (err: Error) => void;
    buffer: string;
  } | null>(null);

  const availableAssistants = useMemo<Assistant[]>(() => {
    const cliOnly = presetAssistants.filter((assistant) => assistant.source === 'generated');
    return cliOnly.length > 0 ? cliOnly : presetAssistants;
  }, [presetAssistants]);

  useEffect(() => {
    if (availableAssistants.length === 0) return;
    setSelectedAssistantIdState((current) => {
      if (current && availableAssistants.some((assistant) => assistant.id === current)) return current;
      const preferred = availableAssistants.find((assistant) => isAionrsAssistant(assistant)) ?? availableAssistants[0];
      if (preferred?.id) writeStorage(ASSISTANT_KEY, preferred.id);
      return preferred?.id ?? '';
    });
  }, [availableAssistants]);

  const selectedAssistant = useMemo(
    () => availableAssistants.find((assistant) => assistant.id === selectedAssistantId) ?? null,
    [availableAssistants, selectedAssistantId]
  );
  const isAionrs = !selectedAssistant || isAionrsAssistant(selectedAssistant);
  const pinnedBackend = selectedAssistant ? assistantRuntimeKey(selectedAssistant) : undefined;
  const pinnedRuntime = useMemo(
    () =>
      runtimeCatalog.find(
        (agent) =>
          (selectedAssistant?.agent_id && agent.id === selectedAssistant.agent_id) ||
          (pinnedBackend && (agent.backend === pinnedBackend || agent.id === pinnedBackend))
      ),
    [runtimeCatalog, selectedAssistant?.agent_id, pinnedBackend]
  );
  const runtimeModelInfo = useMemo(
    () => (!isAionrs ? buildAgentRuntimeModelInfo(pinnedRuntime) : null),
    [isAionrs, pinnedRuntime]
  );

  const loadModels = useCallback(async () => {
    try {
      const providers = await ipcBridge.mode.listProviders.invoke();
      const options: JarvisModelOption[] = [];
      for (const provider of providers) {
        if (provider.enabled === false) continue;
        for (const modelName of provider.models ?? []) {
          if (provider.model_enabled?.[modelName] === false) continue;
          options.push({
            key: `${provider.id}::${modelName}`,
            label: `${provider.name} / ${modelName}`,
            groupId: provider.id,
            groupName: provider.name,
            modelId: modelName,
            modelName,
            provider,
          });
        }
      }
      setProviderModels(options);
    } catch {
      // Providers may not be configured yet.
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const availableModels = useMemo<JarvisModelOption[]>(() => {
    if (isAionrs) {
      const allowed = selectedAssistant?.models;
      if (allowed?.length) {
        const filtered = providerModels.filter((opt) => allowed.includes(opt.modelId));
        if (filtered.length > 0) return filtered;
      }
      return providerModels;
    }
    const models =
      runtimeModelInfo?.available_models ?? (selectedAssistant.models ?? []).map((id) => ({ id, label: id }));
    return models.map((model) => ({
      key: `cli::${model.id}`,
      label: `${selectedAssistant.name} / ${model.label || model.id}`,
      groupId: selectedAssistant.id,
      groupName: selectedAssistant.name,
      modelId: model.id,
      modelName: model.label || model.id,
    }));
  }, [isAionrs, providerModels, selectedAssistant, runtimeModelInfo]);

  useEffect(() => {
    if (availableModels.length === 0) return;
    setSelectedModelKeyState((current) => {
      if (current && availableModels.some((opt) => opt.key === current)) return current;
      const runtimeDefault =
        !isAionrs && runtimeModelInfo?.current_model_id
          ? availableModels.find((opt) => opt.modelId === runtimeModelInfo.current_model_id)?.key
          : undefined;
      const nextKey = runtimeDefault ?? availableModels[0]?.key ?? '';
      if (nextKey) writeStorage(MODEL_KEY, nextKey);
      return nextKey;
    });
  }, [availableModels, isAionrs, runtimeModelInfo?.current_model_id]);

  const setSelectedAssistantId = useCallback((id: string) => {
    setSelectedAssistantIdState(id);
    writeStorage(ASSISTANT_KEY, id);
    setSelectedModelKeyState('');
    writeStorage(MODEL_KEY, '');
    setConversationId('');
    writeStorage(CONVERSATION_KEY, '');
  }, []);

  const setSelectedModelKey = useCallback((key: string) => {
    setSelectedModelKeyState(key);
    writeStorage(MODEL_KEY, key);
    setConversationId('');
    writeStorage(CONVERSATION_KEY, '');
  }, []);

  const setWorkspacePath = useCallback((nextPath: string) => {
    const trimmed = nextPath.trim();
    setWorkspaceState(trimmed);
    writeStorage(WORKSPACE_KEY, trimmed);
    setConversationId('');
    writeStorage(CONVERSATION_KEY, '');
  }, []);

  const pickWorkspace = useCallback(async (): Promise<string | null> => {
    const paths = await ipcBridge.dialog.showOpen.invoke({ properties: ['openDirectory'] });
    const chosen = Array.isArray(paths) && paths.length > 0 ? paths[0] : null;
    if (chosen) {
      setWorkspacePath(chosen);
    }
    return chosen;
  }, [setWorkspacePath]);

  const resetSession = useCallback(() => {
    setConversationId('');
    writeStorage(CONVERSATION_KEY, '');
    setStreamingText('');
    setActiveTools([]);
    setPendingConfirmation(null);
  }, []);

  // Subscribe once on mount so Turn 1 events emitted right after creating a conversation
  // are never missed while React commits the new conversationId state.
  useEffect(() => {
    const handleStreamMessage = (message: {
      conversation_id?: string;
      msg_id?: string;
      type?: string;
      position?: string;
      data?: unknown;
    }) => {
      const activeConvId = conversationIdRef.current;
      if (!activeConvId || message.conversation_id !== activeConvId) return;
      if (message.position === 'right') return;

      if (message.type === 'content' || message.type === 'text') {
        const chunk = extractStreamChunk(message.data);
        if (chunk) {
          if (activeTurnRef.current) {
            activeTurnRef.current.buffer += chunk;
            setStreamingText(activeTurnRef.current.buffer);
          }
        }
      } else if (message.type === 'tool_group' || message.type === 'tool_call') {
        const { tools, confirmation } = parseToolActivities(message.data);
        if (tools.length > 0) setActiveTools(tools);
        if (confirmation) {
          setPendingConfirmation({
            source: 'agent',
            conversationId: activeConvId,
            msgId: message.msg_id || confirmation.callId,
            ...confirmation,
          });
        } else if (tools.every((tool) => tool.status !== 'Confirming')) {
          setPendingConfirmation((current) => (current?.conversationId === activeConvId ? null : current));
        }
      } else if (message.type === 'permission' || message.type === 'acp_permission') {
        const payload = (typeof message.data === 'object' && message.data !== null ? message.data : {}) as Record<
          string,
          unknown
        >;
        const rawOptions = Array.isArray(payload.options) ? payload.options : [];
        const optionKeys = rawOptions
          .map((opt) => {
            if (typeof opt !== 'object' || opt === null) return '';
            const rec = opt as Record<string, unknown>;
            return String(rec.value ?? rec.option_id ?? '');
          })
          .filter(Boolean);
        const allowKey =
          optionKeys.find((k) => /allow_once|proceed_once|allow|proceed|yes|approve/i.test(k)) ??
          optionKeys[0] ??
          'proceed_once';
        const allowAlwaysKey = optionKeys.find((k) => /always/i.test(k));
        const denyKey =
          optionKeys.find((k) => /reject|deny|cancel|no/i.test(k)) ?? optionKeys[optionKeys.length - 1] ?? 'cancel';
        const toolCall =
          typeof payload.tool_call === 'object' && payload.tool_call !== null
            ? (payload.tool_call as Record<string, unknown>)
            : null;
        const callId = String(payload.call_id ?? toolCall?.tool_call_id ?? message.msg_id ?? crypto.randomUUID());
        const title = String(payload.title ?? payload.description ?? toolCall?.title ?? 'Tool Permission Request');
        const detail =
          typeof payload.action === 'string'
            ? payload.action
            : typeof payload.description === 'string' && payload.description !== title
              ? payload.description
              : undefined;
        setPendingConfirmation({
          source: 'agent',
          conversationId: activeConvId,
          msgId: message.msg_id || callId,
          callId,
          title,
          detail,
          allowKey,
          allowAlwaysKey,
          denyKey,
        });
      } else if (message.type === 'finish') {
        setIsRunning(false);
        setActiveTools([]);
        setPendingConfirmation(null);
        const turn = activeTurnRef.current;
        if (turn) {
          activeTurnRef.current = null;
          setStreamingText('');
          const buffered = turn.buffer.trim();
          if (buffered) {
            turn.resolve(buffered);
          } else {
            void ipcBridge.database.getConversationMessages
              .invoke({ conversation_id: activeConvId, limit: 5 })
              .then((page) => {
                const latestLeft = [...(page?.items ?? [])]
                  .toReversed()
                  .find((item) => item.position === 'left' && item.type === 'text');
                const fallbackText = latestLeft ? extractStreamChunk(latestLeft.content).trim() : '';
                turn.resolve(fallbackText);
              })
              .catch(() => {
                turn.resolve('');
              });
          }
        }
      } else if (message.type === 'error') {
        setIsRunning(false);
        setActiveTools([]);
        setPendingConfirmation(null);
        const turn = activeTurnRef.current;
        const detail =
          typeof message.data === 'string'
            ? message.data
            : typeof message.data === 'object' && message.data !== null && 'content' in message.data
              ? String((message.data as { content?: unknown }).content ?? 'Agent execution error')
              : 'Agent execution error';
        if (turn) {
          activeTurnRef.current = null;
          setStreamingText('');
          turn.reject(new Error(detail));
        }
      }
    };

    const unsubMain = ipcBridge.conversation.responseStream.on(handleStreamMessage);
    const acpStream = ipcBridge.acpConversation?.responseStream;
    const unsubAcp =
      acpStream && acpStream !== ipcBridge.conversation.responseStream ? acpStream.on(handleStreamMessage) : undefined;
    return () => {
      unsubMain();
      unsubAcp?.();
    };
  }, []);

  const ensureConversation = useCallback(async (): Promise<string> => {
    if (conversationIdRef.current) {
      try {
        const existing = await ipcBridge.conversation.get.invoke({ id: conversationIdRef.current });
        if (existing?.id) return existing.id;
      } catch {
        // Stale conversation id; recreate cleanly below.
      }
    }

    const option = availableModels.find((item) => item.key === selectedModelKey) ?? availableModels[0];
    let created: { id?: string } | undefined;
    if (isAionrs) {
      const modelPayload: TProviderWithModel | undefined = option?.provider
        ? { ...option.provider, use_model: option.modelId }
        : undefined;
      created = await ipcBridge.conversation.create.invoke({
        type: 'aionrs',
        name: 'Jarvis',
        model: modelPayload,
        ...(selectedAssistant
          ? {
              assistant: {
                id: selectedAssistant.id,
                conversation_overrides: {
                  model: option?.modelId || undefined,
                },
              },
            }
          : {}),
        extra: {
          workspace: workspace || undefined,
          custom_workspace: Boolean(workspace),
          context: JARVIS_SYSTEM_PROMPT,
        },
      });
    } else {
      created = await ipcBridge.conversation.create.invoke({
        name: 'Jarvis',
        assistant: {
          id: selectedAssistant.id,
          conversation_overrides: {
            model: option?.modelId || undefined,
          },
        },
        extra: {
          workspace: workspace || undefined,
          custom_workspace: Boolean(workspace),
          context: JARVIS_SYSTEM_PROMPT,
        },
      });
    }
    if (!created?.id) {
      throw new Error('Failed to initialize Jarvis agent session');
    }
    conversationIdRef.current = created.id;
    setConversationId(created.id);
    writeStorage(CONVERSATION_KEY, created.id);
    return created.id;
  }, [availableModels, isAionrs, selectedAssistant, selectedModelKey, workspace]);

  const runPrompt = useCallback(
    async (prompt: string, context: { route: string; memoryContext?: string }): Promise<string> => {
      const convId = await ensureConversation();
      setIsRunning(true);
      setStreamingText('');
      setActiveTools([]);

      const contextLines: string[] = [];
      if (workspace) contextLines.push(`Active workspace: ${workspace}`);
      if (context.route) contextLines.push(`Current app screen: ${context.route}`);
      if (context.memoryContext) contextLines.push(context.memoryContext);
      const input = contextLines.length > 0 ? `[Context]\n${contextLines.join('\n')}\n\n${prompt}` : prompt;

      return await new Promise<string>((resolve, reject) => {
        activeTurnRef.current = { turnId: '', resolve, reject, buffer: '' };
        void ipcBridge.conversation.sendMessage
          .invoke({
            conversation_id: convId,
            input,
            loading_id: `jarvis_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          })
          .then((result) => {
            if (activeTurnRef.current) {
              activeTurnRef.current.turnId = result.turn_id;
            }
          })
          .catch((error: unknown) => {
            setIsRunning(false);
            setStreamingText('');
            const turn = activeTurnRef.current;
            activeTurnRef.current = null;
            turn?.reject(error instanceof Error ? error : new Error(String(error)));
          });
      });
    },
    [ensureConversation, workspace]
  );

  const cancelTurn = useCallback(async () => {
    const convId = conversationIdRef.current;
    const turn = activeTurnRef.current;
    if (convId && turn?.turnId) {
      await ipcBridge.conversation.stop
        .invoke({ conversation_id: convId, turn_id: turn.turnId })
        .catch((): undefined => undefined);
    }
    setIsRunning(false);
    setActiveTools([]);
    setPendingConfirmation(null);
    if (turn) {
      activeTurnRef.current = null;
      const partial = turn.buffer.trim();
      setStreamingText('');
      turn.resolve(partial);
    }
  }, []);

  const respondConfirmation = useCallback(
    async (allow: boolean, always = false): Promise<boolean> => {
      if (!pendingConfirmation) return false;
      const confirmKey = allow
        ? always && pendingConfirmation.allowAlwaysKey
          ? pendingConfirmation.allowAlwaysKey
          : pendingConfirmation.allowKey
        : pendingConfirmation.denyKey;
      await ipcBridge.conversation.confirmation.confirm.invoke({
        conversation_id: pendingConfirmation.conversationId,
        msg_id: pendingConfirmation.msgId,
        call_id: pendingConfirmation.callId,
        data: { value: confirmKey },
        always_allow: always || confirmKey === 'proceed_always' || confirmKey === 'allow_always',
      });
      setPendingConfirmation(null);
      return true;
    },
    [pendingConfirmation]
  );

  return {
    workspace,
    setWorkspacePath,
    pickWorkspace,
    availableAssistants,
    selectedAssistantId,
    selectedAssistant,
    setSelectedAssistantId,
    availableModels,
    selectedModelKey,
    setSelectedModelKey,
    conversationId,
    streamingText,
    activeTools,
    pendingConfirmation,
    isRunning,
    runPrompt,
    cancelTurn,
    respondConfirmation,
    resetSession,
  };
}
