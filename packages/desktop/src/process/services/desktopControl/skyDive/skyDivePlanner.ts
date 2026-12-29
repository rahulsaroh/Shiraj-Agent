/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { z } from 'zod';
import type {
  DesktopOverlayBounds,
  DesktopScreenshotResult,
  DesktopUiElement,
  DesktopWindowInfo,
  SkyDiveAction,
  SkyDiveStepRecord,
  SkyDiveVisionModelOption,
} from '@/common/desktopControl';
import { getGatewayService } from '@process/services/gateway';
import { getVoiceMemoryService } from '@process/services/voice';
import { sanitizeSpokenNarration } from './skyDiveSafety';

const MAX_HISTORY_IMAGES = 2;
const THUMBNAIL_MAX_WIDTH = 360;
const PLANNER_TIMEOUT_MS = 45_000;

export type PreparedScreenshot = {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  resizedWidth: number;
  resizedHeight: number;
  physicalWidth: number;
  physicalHeight: number;
  displayOriginX: number;
  displayOriginY: number;
  scaleX: number;
  scaleY: number;
  thumbnailBase64: string;
};

export type PlannerHistoryFrame = {
  stepIndex: number;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
};

export type SkyDivePlanInput = {
  goal: string;
  stepIndex: number;
  maxSteps: number;
  screenshot: PreparedScreenshot;
  windows: DesktopWindowInfo[];
  uiTree?: DesktopUiElement | null;
  overlayBounds: DesktopOverlayBounds[];
  priorSteps: SkyDiveStepRecord[];
  recentFrames: PlannerHistoryFrame[];
  userGuidance?: string;
  visionModel?: string;
  signal?: AbortSignal;
};

export type SkyDivePlanResult = {
  thought: string;
  narration: string;
  action: SkyDiveAction;
  modelUsed: string;
};

export type VisionCallMessage = {
  role: 'system' | 'user';
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } }
      >;
};

export type VisionModelInvoker = (params: {
  messages: VisionCallMessage[];
  preferredModel?: string;
  signal?: AbortSignal;
}) => Promise<{ text: string; modelUsed: string }>;

const SkyDiveActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('click'),
    x: z.number().finite(),
    y: z.number().finite(),
    button: z.enum(['left', 'right', 'middle']).optional(),
    clickCount: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    targetLabel: z.string().optional(),
  }),
  z.object({
    type: z.literal('move'),
    x: z.number().finite(),
    y: z.number().finite(),
    targetLabel: z.string().optional(),
  }),
  z.object({
    type: z.literal('drag'),
    fromX: z.number().finite(),
    fromY: z.number().finite(),
    toX: z.number().finite(),
    toY: z.number().finite(),
    button: z.enum(['left', 'right', 'middle']).optional(),
    durationMs: z.number().int().min(50).max(3000).optional(),
  }),
  z.object({
    type: z.literal('type'),
    text: z.string().min(1),
    pressEnter: z.boolean().optional(),
    targetLabel: z.string().optional(),
  }),
  z.object({
    type: z.literal('hotkey'),
    keys: z.array(z.string().min(1)).min(1).max(6),
  }),
  z.object({
    type: z.literal('scroll'),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    deltaX: z.number().finite().optional(),
    deltaY: z.number().finite(),
  }),
  z.object({
    type: z.literal('focus_window'),
    title: z.string().optional(),
    hwnd: z.string().optional(),
    pid: z.number().int().positive().optional(),
  }),
  z.object({
    type: z.literal('launch_app'),
    appName: z.string().min(1),
    args: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal('open_url'),
    url: z.string().min(1),
  }),
  z.object({
    type: z.literal('wait'),
    ms: z.number().int().min(100).max(10_000),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('ask_user'),
    question: z.string().min(1),
  }),
  z.object({
    type: z.literal('done'),
    summary: z.string().min(1),
  }),
]);

export const SkyDivePlanResponseSchema = z.object({
  thought: z.string().default(''),
  narration: z.string().default(''),
  action: SkyDiveActionSchema,
});

/**
 * Downscale and JPEG-compress a desktop screenshot via `sharp` for vision LLM tokens,
 * and generate a small live-feed thumbnail for the mini-bot HUD.
 */
export async function prepareScreenshotForPlanner(
  screenshot: DesktopScreenshotResult,
  maxWidth = 1280
): Promise<PreparedScreenshot> {
  const activeDisplay = screenshot.displays.find((d) => d.index === screenshot.displayIndex) ?? screenshot.displays[0];
  const displayOriginX = activeDisplay?.bounds.x ?? 0;
  const displayOriginY = activeDisplay?.bounds.y ?? 0;
  const physicalWidth = screenshot.width || activeDisplay?.bounds.width || 1920;
  const physicalHeight = screenshot.height || activeDisplay?.bounds.height || 1080;

  const targetMaxW = Math.max(640, Math.min(1920, Math.round(maxWidth)));

  try {
    const sharp: typeof import('sharp') = (await import('sharp')).default;
    const rawBuf = Buffer.from(screenshot.base64, 'base64');
    const resizedInfo = await sharp(rawBuf)
      .resize({ width: targetMaxW, withoutEnlargement: true })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });

    const thumbBuf = await sharp(rawBuf)
      .resize({ width: THUMBNAIL_MAX_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: 60 })
      .toBuffer();

    const resizedWidth = resizedInfo.info.width || physicalWidth;
    const resizedHeight = resizedInfo.info.height || physicalHeight;

    return {
      imageBase64: resizedInfo.data.toString('base64'),
      mimeType: 'image/jpeg',
      resizedWidth,
      resizedHeight,
      physicalWidth,
      physicalHeight,
      displayOriginX,
      displayOriginY,
      scaleX: physicalWidth / resizedWidth,
      scaleY: physicalHeight / resizedHeight,
      thumbnailBase64: thumbBuf.toString('base64'),
    };
  } catch {
    // Use the original screenshot when Sharp is unavailable or cannot decode it.
    return {
      imageBase64: screenshot.base64,
      mimeType: screenshot.mimeType,
      resizedWidth: physicalWidth,
      resizedHeight: physicalHeight,
      physicalWidth,
      physicalHeight,
      displayOriginX,
      displayOriginY,
      scaleX: 1,
      scaleY: 1,
      thumbnailBase64: screenshot.base64,
    };
  }
}

/**
 * Map coordinates returned by the VLM in resized screenshot space to physical screen pixels,
 * offset by the target display's virtual desktop origin and clamped within display bounds.
 */
export function mapModelPointToPhysical(
  modelX: number,
  modelY: number,
  meta: Pick<
    PreparedScreenshot,
    'scaleX' | 'scaleY' | 'displayOriginX' | 'displayOriginY' | 'physicalWidth' | 'physicalHeight'
  >
): { x: number; y: number } {
  const scaledX = Math.round(modelX * meta.scaleX) + meta.displayOriginX;
  const scaledY = Math.round(modelY * meta.scaleY) + meta.displayOriginY;
  const minX = meta.displayOriginX;
  const minY = meta.displayOriginY;
  const maxX = meta.displayOriginX + Math.max(0, meta.physicalWidth - 1);
  const maxY = meta.displayOriginY + Math.max(0, meta.physicalHeight - 1);
  return {
    x: Math.max(minX, Math.min(maxX, scaledX)),
    y: Math.max(minY, Math.min(maxY, scaledY)),
  };
}

/**
 * Map all coordinate fields of a planned SkyDiveAction from image space to physical display coordinates.
 */
export function mapActionCoordinatesToPhysical(
  action: SkyDiveAction,
  meta: Pick<
    PreparedScreenshot,
    'scaleX' | 'scaleY' | 'displayOriginX' | 'displayOriginY' | 'physicalWidth' | 'physicalHeight'
  >
): SkyDiveAction {
  switch (action.type) {
    case 'click': {
      const pt = mapModelPointToPhysical(action.x, action.y, meta);
      return { ...action, x: pt.x, y: pt.y };
    }
    case 'move': {
      const pt = mapModelPointToPhysical(action.x, action.y, meta);
      return { ...action, x: pt.x, y: pt.y };
    }
    case 'drag': {
      const from = mapModelPointToPhysical(action.fromX, action.fromY, meta);
      const to = mapModelPointToPhysical(action.toX, action.toY, meta);
      return { ...action, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y };
    }
    case 'scroll': {
      if (action.x !== undefined && action.y !== undefined) {
        const pt = mapModelPointToPhysical(action.x, action.y, meta);
        return { ...action, x: pt.x, y: pt.y };
      }
      return action;
    }
    default:
      return action;
  }
}

/**
 * Extract, validate, and sanitize a JSON planner response from raw VLM output.
 */
export function parsePlannerOutput(rawText: string): {
  thought: string;
  narration: string;
  action: SkyDiveAction;
} {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error('Vision planner returned an empty response.');
  }

  let candidate = trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    candidate = fenced[1].trim();
  } else {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidate = trimmed.slice(firstBrace, lastBrace + 1);
    }
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(candidate);
  } catch (err) {
    throw new Error(`Vision planner returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }

  const validated = SkyDivePlanResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    const issues = validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Vision planner action schema error: ${issues}`);
  }

  const action = validated.data.action as SkyDiveAction;
  const fallbackNarration =
    action.type === 'done' ? action.summary : action.type === 'ask_user' ? action.question : validated.data.thought;

  return {
    thought: validated.data.thought.trim(),
    narration: sanitizeSpokenNarration(validated.data.narration || fallbackNarration),
    action,
  };
}

function summarizeUiTree(root: DesktopUiElement | null | undefined, maxItems = 45): string {
  if (!root) return 'Unavailable';
  const lines: string[] = [];
  const walk = (node: DesktopUiElement, depth: number) => {
    if (lines.length >= maxItems) return;
    if (node.name || node.value) {
      const val = node.value ? ` val="${node.value.slice(0, 40)}"` : '';
      lines.push(
        `${'  '.repeat(Math.min(depth, 3))}${node.controlType} "${node.name.slice(0, 60)}"${val} @(${node.center.x},${node.center.y})`
      );
    }
    if (node.children) {
      for (const child of node.children) {
        if (lines.length >= maxItems) break;
        walk(child, depth + 1);
      }
    }
  };
  walk(root, 0);
  return lines.length > 0 ? lines.join('\n') : 'Empty';
}

const SYSTEM_PROMPT = `You are Sky Dive, an OS-level desktop computer-use assistant controlling the user's computer step by step.
Inspect the current screenshot and context, then choose ONE concrete next action to advance the user's goal.

Return ONLY a valid JSON object matching this exact schema (no markdown, no extra text):
{
  "thought": "Brief internal reasoning about what is on screen and why this action is next",
  "narration": "One short natural spoken status sentence with NO parentheses, NO square brackets, and NO curly braces",
  "action": { ... }
}

Supported action objects:
- { "type": "click", "x": number, "y": number, "button"?: "left"|"right"|"middle", "clickCount"?: 1|2|3, "targetLabel"?: string }
- { "type": "move", "x": number, "y": number, "targetLabel"?: string }
- { "type": "drag", "fromX": number, "fromY": number, "toX": number, "toY": number, "button"?: "left"|"right"|"middle", "durationMs"?: number }
- { "type": "type", "text": string, "pressEnter"?: boolean, "targetLabel"?: string }
- { "type": "hotkey", "keys": string[] }
- { "type": "scroll", "x"?: number, "y"?: number, "deltaX"?: number, "deltaY": number }
- { "type": "focus_window", "title"?: string, "hwnd"?: string, "pid"?: number }
- { "type": "launch_app", "appName": string, "args"?: string[] }
- { "type": "open_url", "url": string }
- { "type": "wait", "ms": number, "reason"?: string }
- { "type": "ask_user", "question": string }
- { "type": "done", "summary": string }

Critical rules:
1. All x and y coordinates MUST be in the coordinate space of the CURRENT screenshot image (width x height stated below).
2. NEVER click inside any excluded floating mini-bot overlay bounds listed in the prompt.
3. Prefer launch_app, open_url, or focus_window instead of hunting through menus when opening known apps/websites.
4. Before typing into a field, make sure the field is focused. Set "targetLabel" descriptively so safety checks understand what you are clicking.
5. If a previous action was denied or failed, adapt cleanly or use "ask_user".
6. Once the user's goal is visually verified on screen, return { "type": "done", "summary": "..." }.
7. Keep "narration" concise, warm, and strictly free of brackets or parentheses.`;

export function buildPlannerMessages(input: SkyDivePlanInput): VisionCallMessage[] {
  const windowSummary = input.windows
    .slice(0, 16)
    .map(
      (w) =>
        `${w.isForeground ? '[FOREGROUND] ' : ''}"${w.title}" (${w.processName}, pid=${w.pid}, hwnd=${w.hwnd}, minimized=${w.isMinimized})`
    )
    .join('\n');

  const excludedSummary =
    input.overlayBounds.length > 0
      ? input.overlayBounds
          .map((b) => {
            const imgX = Math.round((b.x - input.screenshot.displayOriginX) / input.screenshot.scaleX);
            const imgY = Math.round((b.y - input.screenshot.displayOriginY) / input.screenshot.scaleY);
            const imgW = Math.round(b.width / input.screenshot.scaleX);
            const imgH = Math.round(b.height / input.screenshot.scaleY);
            return `x=${imgX}..${imgX + imgW}, y=${imgY}..${imgY + imgH}`;
          })
          .join('; ')
      : 'None';

  const historyLines = input.priorSteps
    .slice(-12)
    .map(
      (s) =>
        `Step ${s.stepIndex}: ${s.action.type} (${s.status})${s.error ? ` error="${s.error}"` : ''} — ${s.narration || s.thought}`
    )
    .join('\n');

  const userText = [
    `Goal: ${input.goal}`,
    `Progress: step ${input.stepIndex} of ${input.maxSteps}`,
    `Current screenshot dimensions: ${input.screenshot.resizedWidth}x${input.screenshot.resizedHeight} (physical ${input.screenshot.physicalWidth}x${input.screenshot.physicalHeight})`,
    `Excluded mini-bot overlay regions in image coordinates (DO NOT CLICK): ${excludedSummary}`,
    input.userGuidance ? `Additional user guidance: ${input.userGuidance}` : '',
    `Visible windows:\n${windowSummary || 'None'}`,
    input.uiTree ? `Foreground UI Automation tree (physical coords):\n${summarizeUiTree(input.uiTree)}` : '',
    historyLines ? `Previous steps:\n${historyLines}` : 'Previous steps: none yet',
  ]
    .filter(Boolean)
    .join('\n\n');

  const parts: Array<
    { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } }
  > = [{ type: 'text', text: userText }];

  // Sliding history window: at most (MAX_HISTORY_IMAGES - 1) prior frames + current frame = MAX_HISTORY_IMAGES total
  const priorFrames = input.recentFrames.slice(-(MAX_HISTORY_IMAGES - 1));
  for (const frame of priorFrames) {
    parts.push({ type: 'text', text: `Previous screenshot from step ${frame.stepIndex}:` });
    parts.push({
      type: 'image_url',
      image_url: {
        url: `data:${frame.mimeType};base64,${frame.imageBase64}`,
        detail: 'low',
      },
    });
  }

  parts.push({ type: 'text', text: `Current screenshot for step ${input.stepIndex}:` });
  parts.push({
    type: 'image_url',
    image_url: {
      url: `data:${input.screenshot.mimeType};base64,${input.screenshot.imageBase64}`,
      detail: 'high',
    },
  });

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: parts },
  ];
}

const VISION_MODEL_HINT_REGEX =
  /(?:gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku|gemini|qwen.*vl|llava|pixtral|vision|internvl|minicpm-v)/i;

type BackendProviderRecord = {
  id: string;
  name?: string;
  platform?: string;
  base_url?: string;
  api_key?: string;
  models?: string[];
  enabled?: boolean;
};

async function fetchAionCoreProviders(): Promise<BackendProviderRecord[]> {
  const port = (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
  if (!port) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`http://127.0.0.1:${port}/api/providers`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const parsed = (await res.json()) as { data?: BackendProviderRecord[] } | BackendProviderRecord[];
    const list = Array.isArray(parsed) ? parsed : parsed?.data;
    return Array.isArray(list) ? list.filter((p) => p.enabled !== false) : [];
  } catch {
    return [];
  }
}

export async function listAvailableVisionModels(): Promise<SkyDiveVisionModelOption[]> {
  const options: SkyDiveVisionModelOption[] = [];
  const seen = new Set<string>();

  const pushOption = (opt: SkyDiveVisionModelOption) => {
    if (seen.has(opt.id)) return;
    seen.add(opt.id);
    options.push(opt);
  };

  try {
    const gateway = getGatewayService();
    const status = gateway.getStatus();
    if (status.running) {
      const store = gateway.getStore();
      for (const combo of store.getCombos().filter((c) => c.enabled)) {
        pushOption({ id: combo.name, label: `${combo.name} (Gateway Combo)`, source: 'gateway_combo' });
      }
      for (const acc of store.getAccounts().filter((a) => a.enabled)) {
        for (const model of acc.models) {
          if (VISION_MODEL_HINT_REGEX.test(model)) {
            pushOption({ id: model, label: `${model} (${acc.name})`, source: 'gateway_account' });
          }
        }
      }
    }
  } catch {
    // Gateway may not be initialized in tests
  }

  const providers = await fetchAionCoreProviders();
  for (const provider of providers) {
    if (provider.id === 'aionui-native-gateway' || !provider.api_key || !provider.models) continue;
    for (const model of provider.models) {
      if (VISION_MODEL_HINT_REGEX.test(model)) {
        pushOption({
          id: `${provider.id}::${model}`,
          label: `${model} (${provider.name || provider.id})`,
          source: 'aioncore_provider',
        });
      }
    }
  }

  let geminiKey: string | undefined;
  try {
    geminiKey = getVoiceMemoryService().getSettings().geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  } catch {
    geminiKey = process.env.GEMINI_API_KEY?.trim();
  }
  if (geminiKey) {
    pushOption({
      id: 'gemini-direct::gemini-2.5-flash',
      label: 'gemini-2.5-flash (Gemini Direct)',
      source: 'gemini_direct',
    });
  }

  return options;
}

function combineAbortSignals(
  external?: AbortSignal,
  timeoutMs = PLANNER_TIMEOUT_MS
): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Vision planner timed out.')), timeoutMs);
  const onExternalAbort = () => controller.abort(external?.reason ?? new Error('Aborted'));
  if (external) {
    if (external.aborted) {
      clearTimeout(timer);
      controller.abort(external.reason ?? new Error('Aborted'));
    } else {
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function callOpenAiCompatibleChat(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: VisionCallMessage[];
  signal?: AbortSignal;
}): Promise<string> {
  const url = `${params.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const { signal, cleanup } = combineAbortSignals(params.signal);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        messages: params.messages,
        temperature: 0.1,
        max_tokens: 600,
        stream: false,
      }),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Vision API HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((c) => (typeof c.text === 'string' ? c.text : ''))
        .filter(Boolean)
        .join('\n');
    }
    throw new Error('Vision API response missing message content.');
  } finally {
    cleanup();
  }
}

async function callGeminiDirect(params: {
  apiKey: string;
  model: string;
  messages: VisionCallMessage[];
  signal?: AbortSignal;
}): Promise<string> {
  if (params.signal?.aborted) {
    const err = new Error('Vision planner aborted.');
    err.name = 'AbortError';
    throw err;
  }
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey: params.apiKey });

  const systemText = params.messages
    .filter((m) => m.role === 'system')
    .map((m) => (typeof m.content === 'string' ? m.content : ''))
    .join('\n');

  const userParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  for (const msg of params.messages.filter((m) => m.role === 'user')) {
    if (typeof msg.content === 'string') {
      userParts.push({ text: msg.content });
    } else {
      for (const part of msg.content) {
        if (part.type === 'text') {
          userParts.push({ text: part.text });
        } else if (part.type === 'image_url') {
          const match = part.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
          if (match) {
            userParts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          }
        }
      }
    }
  }

  const response = await ai.models.generateContent({
    model: params.model,
    config: {
      systemInstruction: systemText,
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
    contents: [{ role: 'user', parts: userParts }],
  });

  if (params.signal?.aborted) {
    const err = new Error('Vision planner aborted.');
    err.name = 'AbortError';
    throw err;
  }

  return (response.text ?? '').trim();
}

export const defaultVisionModelInvoker: VisionModelInvoker = async ({ messages, preferredModel, signal }) => {
  const options = await listAvailableVisionModels();
  const normalizedPref = preferredModel?.trim();
  const selected =
    normalizedPref && normalizedPref !== 'auto'
      ? (options.find((o) => o.id === normalizedPref) ?? {
          id: normalizedPref,
          label: normalizedPref,
          source: normalizedPref.startsWith('gemini-direct::')
            ? ('gemini_direct' as const)
            : normalizedPref.includes('::')
              ? ('aioncore_provider' as const)
              : ('gateway_account' as const),
        })
      : options[0];

  if (!selected) {
    throw new Error(
      'No vision-capable LLM model is configured. Add a vision model in Model Provider Hub or configure a Gemini API key.'
    );
  }

  if (selected.source === 'gateway_combo' || selected.source === 'gateway_account') {
    const gateway = getGatewayService();
    const status = gateway.getStatus();
    if (!status.running) {
      throw new Error('Local Model Provider Hub Gateway is not running.');
    }
    const text = await callOpenAiCompatibleChat({
      baseUrl: `http://127.0.0.1:${status.port}/v1`,
      apiKey: 'sk-aionui-gateway',
      model: selected.id,
      messages,
      signal,
    });
    return { text, modelUsed: selected.id };
  }

  if (selected.source === 'aioncore_provider') {
    const [providerId, ...modelParts] = selected.id.split('::');
    const modelName = modelParts.join('::');
    const providers = await fetchAionCoreProviders();
    const provider = providers.find((p) => p.id === providerId);
    if (!provider || !provider.api_key) {
      throw new Error(`Configured provider "${providerId}" is unavailable or missing an API key.`);
    }
    if (provider.platform === 'gemini' || provider.base_url?.includes('generativelanguage.googleapis.com')) {
      const text = await callGeminiDirect({
        apiKey: provider.api_key,
        model: modelName,
        messages,
        signal,
      });
      return { text, modelUsed: modelName };
    }
    const baseUrl = provider.base_url || 'https://api.openai.com/v1';
    const text = await callOpenAiCompatibleChat({
      baseUrl,
      apiKey: provider.api_key,
      model: modelName,
      messages,
      signal,
    });
    return { text, modelUsed: modelName };
  }

  // gemini_direct
  const geminiKey = getVoiceMemoryService().getSettings().geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    throw new Error('Gemini API key is missing for direct vision fallback.');
  }
  const modelName = selected.id.replace(/^gemini-direct::/, '') || 'gemini-2.5-flash';
  const text = await callGeminiDirect({
    apiKey: geminiKey,
    model: modelName,
    messages,
    signal,
  });
  return { text, modelUsed: modelName };
};

export class SkyDivePlanner {
  private readonly invokeModel: VisionModelInvoker;
  private readonly listModelsFn: () => Promise<SkyDiveVisionModelOption[]>;

  constructor(deps?: { invokeModel?: VisionModelInvoker; listModels?: () => Promise<SkyDiveVisionModelOption[]> }) {
    this.invokeModel = deps?.invokeModel ?? defaultVisionModelInvoker;
    this.listModelsFn = deps?.listModels ?? listAvailableVisionModels;
  }

  public async listVisionModels(): Promise<SkyDiveVisionModelOption[]> {
    return await this.listModelsFn();
  }

  public async planNextStep(input: SkyDivePlanInput): Promise<SkyDivePlanResult> {
    const messages = buildPlannerMessages(input);

    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (input.signal?.aborted) {
        const err = new Error('Sky Dive planning aborted.');
        err.name = 'AbortError';
        throw err;
      }

      const attemptMessages: VisionCallMessage[] =
        attempt === 0
          ? messages
          : [
              ...messages,
              {
                role: 'user',
                content: `Your previous output could not be parsed (${lastError?.message ?? 'invalid JSON'}). Return ONLY a single valid JSON object matching the required schema.`,
              },
            ];

      const { text, modelUsed } = await this.invokeModel({
        messages: attemptMessages,
        preferredModel: input.visionModel,
        signal: input.signal,
      });

      try {
        const parsed = parsePlannerOutput(text);
        const mappedAction = mapActionCoordinatesToPhysical(parsed.action, input.screenshot);
        return {
          thought: parsed.thought,
          narration: parsed.narration,
          action: mappedAction,
          modelUsed,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    throw lastError ?? new Error('Vision planner failed to produce a valid action.');
  }
}
