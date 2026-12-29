/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { DesktopScreenshotResult } from '@/common/desktopControl';
import {
  buildPlannerMessages,
  mapActionCoordinatesToPhysical,
  mapModelPointToPhysical,
  parsePlannerOutput,
  prepareScreenshotForPlanner,
  SkyDivePlanner,
} from '@process/services/desktopControl/skyDive/skyDivePlanner';

describe('skyDivePlanner', () => {
  it('downscales screenshots via sharp and computes exact coordinate scale factors and thumbnail', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 2560,
        height: 1440,
        channels: 4,
        background: { r: 20, g: 30, b: 40, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const screenshot: DesktopScreenshotResult = {
      base64: pngBuffer.toString('base64'),
      mimeType: 'image/png',
      width: 2560,
      height: 1440,
      scaleFactor: 1.5,
      displayId: 2,
      displayIndex: 1,
      displays: [
        {
          id: 1,
          index: 0,
          label: 'Primary',
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          scaleFactor: 1,
          isPrimary: true,
        },
        {
          id: 2,
          index: 1,
          label: 'Secondary',
          bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
          scaleFactor: 1.5,
          isPrimary: false,
        },
      ],
    };

    const prepared = await prepareScreenshotForPlanner(screenshot, 1280);
    expect(prepared.mimeType).toBe('image/jpeg');
    expect(prepared.resizedWidth).toBe(1280);
    expect(prepared.resizedHeight).toBe(720);
    expect(prepared.scaleX).toBe(2);
    expect(prepared.scaleY).toBe(2);
    expect(prepared.displayOriginX).toBe(1920);
    expect(prepared.thumbnailBase64.length).toBeGreaterThan(20);

    const mapped = mapModelPointToPhysical(640, 360, prepared);
    expect(mapped).toEqual({ x: 1920 + 1280, y: 720 });

    const clamped = mapModelPointToPhysical(5000, -100, prepared);
    expect(clamped).toEqual({ x: 1920 + 2559, y: 0 });
  });

  it('uses the original screenshot when Sharp cannot decode it', async () => {
    const prepared = await prepareScreenshotForPlanner({
      base64: Buffer.from('not-a-valid-image').toString('base64'),
      mimeType: 'image/png',
      width: 10,
      height: 20,
      scaleFactor: 1,
      displayId: 1,
      displayIndex: 0,
      displays: [],
    });
    expect(prepared).toMatchObject({
      imageBase64: Buffer.from('not-a-valid-image').toString('base64'),
      mimeType: 'image/png',
      scaleX: 1,
      scaleY: 1,
    });
  });

  it('parses valid JSON and fenced JSON, validates zod schema, and strips brackets from narration', () => {
    const raw = [
      '```json',
      JSON.stringify({
        thought: 'Search bar is visible at top',
        narration: 'Clicking the search bar (x=400, y=50) [now] {step 1}',
        action: { type: 'click', x: 400, y: 50, targetLabel: 'Search bar' },
      }),
      '```',
    ].join('\n');

    const parsed = parsePlannerOutput(raw);
    expect(parsed.action).toEqual({ type: 'click', x: 400, y: 50, targetLabel: 'Search bar' });
    expect(parsed.narration).toBe('Clicking the search bar');
    expect(parsed.narration).not.toMatch(/[()[\]{}]/);

    expect(() => parsePlannerOutput('not json at all')).toThrow(/invalid JSON/i);
    expect(() =>
      parsePlannerOutput(JSON.stringify({ thought: 'bad', narration: 'bad', action: { type: 'unknown' } }))
    ).toThrow(/schema/i);
  });

  it('maps drag and scroll coordinates to physical pixels', () => {
    const meta = {
      scaleX: 2,
      scaleY: 2,
      displayOriginX: 100,
      displayOriginY: 50,
      physicalWidth: 1920,
      physicalHeight: 1080,
    };

    const drag = mapActionCoordinatesToPhysical({ type: 'drag', fromX: 10, fromY: 20, toX: 100, toY: 200 }, meta);
    expect(drag).toEqual({ type: 'drag', fromX: 120, fromY: 90, toX: 300, toY: 450 });

    const scroll = mapActionCoordinatesToPhysical({ type: 'scroll', x: 50, y: 60, deltaY: -360 }, meta);
    expect(scroll).toEqual({ type: 'scroll', x: 200, y: 170, deltaY: -360 });
  });

  it('keeps at most 2 screenshots in the sliding planner message window and retries malformed output once', async () => {
    const invokeModel = vi
      .fn()
      .mockResolvedValueOnce({ text: 'invalid output without json', modelUsed: 'gpt-4o' })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          thought: 'Click button',
          narration: 'Clicking OK [confirmed]',
          action: { type: 'click', x: 200, y: 100, targetLabel: 'OK' },
        }),
        modelUsed: 'gpt-4o',
      });

    const planner = new SkyDivePlanner({ invokeModel });
    const prepared = {
      imageBase64: 'Y3VycmVudA==',
      mimeType: 'image/jpeg' as const,
      resizedWidth: 1000,
      resizedHeight: 500,
      physicalWidth: 2000,
      physicalHeight: 1000,
      displayOriginX: 0,
      displayOriginY: 0,
      scaleX: 2,
      scaleY: 2,
      thumbnailBase64: 'dGh1bWI=',
    };

    const recentFrames = [
      { stepIndex: 1, imageBase64: 'ZjE=', mimeType: 'image/jpeg' as const },
      { stepIndex: 2, imageBase64: 'ZjI=', mimeType: 'image/jpeg' as const },
      { stepIndex: 3, imageBase64: 'ZjM=', mimeType: 'image/jpeg' as const },
    ];

    const msgs = buildPlannerMessages({
      goal: 'Click OK',
      stepIndex: 4,
      maxSteps: 10,
      screenshot: prepared,
      windows: [],
      overlayBounds: [],
      priorSteps: [],
      recentFrames,
    });
    const userParts = Array.isArray(msgs[1].content) ? msgs[1].content : [];
    const imageParts = userParts.filter((p) => p.type === 'image_url');
    expect(imageParts).toHaveLength(2);

    const plan = await planner.planNextStep({
      goal: 'Click OK',
      stepIndex: 4,
      maxSteps: 10,
      screenshot: prepared,
      windows: [],
      overlayBounds: [],
      priorSteps: [],
      recentFrames,
    });

    expect(invokeModel).toHaveBeenCalledTimes(2);
    expect(plan.action).toEqual({ type: 'click', x: 400, y: 200, targetLabel: 'OK' });
    expect(plan.narration).toBe('Clicking OK');
  });
});
