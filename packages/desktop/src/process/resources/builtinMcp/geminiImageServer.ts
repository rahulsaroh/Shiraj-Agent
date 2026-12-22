/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in MCP server for Gemini image generation & editing ("aionui-gemini-image").
 * Runs as a standalone stdio process spawned by the MCP client.
 *
 * Reads configuration from environment variables:
 *   - GEMINI_API_KEY (or GOOGLE_API_KEY): Required Google AI Studio / Gemini API key
 *   - GEMINI_IMAGE_MODEL: Optional default model (default: "gemini-2.5-flash-image")
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { BUILTIN_GEMINI_IMAGE_NAME } from './constants';

const DEFAULT_MODEL = 'gemini-2.5-flash-image';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

type GeminiPart =
  | { text: string }
  | {
      inlineData: {
        mimeType: string;
        data: string;
      };
    };

type GeminiGenerateResponse = {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
};

function logDiagnostic(message: string): void {
  process.stderr.write(`[builtin-mcp-gemini-image] ${message}\n`);
}

function getApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  return key || undefined;
}

function resolveSafeWorkspacePath(inputPath: string, workspaceDir: string): string {
  const resolvedRoot = path.resolve(workspaceDir);
  const resolvedTarget = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(resolvedRoot, inputPath);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Path "${inputPath}" escapes the workspace directory.`);
  }
  return resolvedTarget;
}

function sanitizeOutputFilename(name: string, ext: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]+/g, '_');
  if (!base) return `gemini_image_${Date.now()}${ext}`;
  return path.extname(base) ? base : `${base}${ext}`;
}

async function main() {
  const server = new McpServer({
    name: BUILTIN_GEMINI_IMAGE_NAME,
    version: '1.0.0',
  });

  server.tool(
    'gemini_generate_image',
    'Generates or edits images using Google Gemini native image generation models (e.g. gemini-2.5-flash-image). Saves generated image files directly into the current workspace directory and returns their absolute paths.',
    {
      prompt: z.string().min(1).describe('Detailed prompt describing the image to generate or the edit to apply.'),
      model: z
        .string()
        .optional()
        .describe(
          `Optional Gemini image model override (defaults to GEMINI_IMAGE_MODEL env or "${DEFAULT_MODEL}").`
        ),
      image_paths: z
        .array(z.string())
        .optional()
        .describe(
          'Optional list of reference or source image paths inside the workspace to edit or guide generation.'
        ),
      output_filename: z
        .string()
        .optional()
        .describe('Optional output filename (saved inside the current workspace directory).'),
    },
    async ({ prompt, model, image_paths, output_filename }) => {
      const apiKey = getApiKey();
      if (!apiKey) {
        return {
          content: [
            {
              type: 'text' as const,
              text: 'Error: GEMINI_API_KEY is not configured. Open Settings → Tools → aionui-gemini-image and set GEMINI_API_KEY in the server env.',
            },
          ],
          isError: true,
        };
      }

      const workspaceDir = process.cwd();
      const targetModel = model?.trim() || process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_MODEL;
      const parts: GeminiPart[] = [];

      if (image_paths?.length) {
        for (const rawPath of image_paths) {
          try {
            const safePath = resolveSafeWorkspacePath(rawPath, workspaceDir);
            const buf = await fs.readFile(safePath);
            const ext = path.extname(safePath).toLowerCase();
            const mimeType = MIME_BY_EXT[ext] || 'image/png';
            parts.push({
              inlineData: {
                mimeType,
                data: buf.toString('base64'),
              },
            });
          } catch (err) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `Error reading input image "${rawPath}": ${err instanceof Error ? err.message : String(err)}`,
                },
              ],
              isError: true,
            };
          }
        }
      }

      parts.push({ text: prompt });

      const url = `${GEMINI_API_BASE}/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              responseModalities: ['TEXT', 'IMAGE'],
            },
          }),
        });
      } catch (err) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Error calling Gemini API: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        };
      }

      const payload = (await response.json().catch((): null => null)) as GeminiGenerateResponse | null;
      if (!response.ok || payload?.error) {
        const message = payload?.error?.message || `HTTP ${response.status} ${response.statusText}`;
        return {
          content: [{ type: 'text' as const, text: `Gemini API error (${targetModel}): ${message}` }],
          isError: true,
        };
      }

      const responseParts = payload?.candidates?.[0]?.content?.parts ?? [];
      const savedPaths: string[] = [];
      const notes: string[] = [];
      let imageIndex = 0;

      for (const part of responseParts) {
        if ('text' in part && part.text) {
          notes.push(part.text);
        } else if ('inlineData' in part && part.inlineData?.data) {
          imageIndex += 1;
          const mimeType = part.inlineData.mimeType || 'image/png';
          const ext = EXT_BY_MIME[mimeType] || '.png';
          const filename =
            output_filename && imageIndex === 1
              ? sanitizeOutputFilename(output_filename, ext)
              : `gemini_image_${Date.now()}_${imageIndex}${ext}`;
          const targetPath = path.join(workspaceDir, filename);
          await fs.writeFile(targetPath, Buffer.from(part.inlineData.data, 'base64'));
          savedPaths.push(targetPath);
        }
      }

      if (savedPaths.length === 0) {
        return {
          content: [
            {
              type: 'text' as const,
              text: `Gemini (${targetModel}) returned no image data.${notes.length ? `\n\nModel notes:\n${notes.join('\n')}` : ''}`,
            },
          ],
          isError: true,
        };
      }

      const lines = [
        `Generated ${savedPaths.length} image(s) with ${targetModel}:`,
        ...savedPaths.map((p) => `- ${p}`),
      ];
      if (notes.length > 0) {
        lines.push('', notes.join('\n'));
      }

      return {
        content: [{ type: 'text' as const, text: lines.join('\n') }],
      };
    }
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDiagnostic('Connected and ready.');
}

main().catch((error) => {
  logDiagnostic(`Fatal error: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
});
