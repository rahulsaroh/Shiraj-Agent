/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublishRequest } from '@/common/types/pipeline/pipelineTypes';
import { InstagramGraphPublisher } from '../connectors/instagramConnector';
import { YouTubeDraftPublisher } from '../connectors/youtubeConnector';
import type { ISqliteDriver } from '../database/drivers/ISqliteDriver';
import { PipelineRepository } from './pipelineRepository';
import { PipelineRunService } from './pipelineRunService';
import { PublishService, type PlatformPublisher } from './publishService';

export * from './artifactHasher';
export * from './pipelineRepository';
export * from './pipelineRunService';
export * from './publishService';
export * from './pipelineMcpTools';
export * from './pipelineCli';

const platformPublisherRegistry = new Map<string, PlatformPublisher>([
  ['youtube', YouTubeDraftPublisher],
  ['instagram', InstagramGraphPublisher],
]);

/** Register or override a platform publisher used by shared `PublishService` instances. */
export function registerPlatformPublisher(platform: string, publisher: PlatformPublisher): void {
  platformPublisherRegistry.set(platform.toLowerCase().trim(), publisher);
}

/** Retrieve a registered platform publisher by normalized platform key. */
export function getRegisteredPlatformPublisher(platform: string): PlatformPublisher | undefined {
  return platformPublisherRegistry.get(platform.toLowerCase().trim());
}

/** List all platforms currently registered in the default `PublishService` router. */
export function listRegisteredPublishPlatforms(): string[] {
  return Array.from(platformPublisherRegistry.keys());
}

/** Creates a platform-routing `PlatformPublisher` dispatching to registered adapters (YouTube, Instagram, etc.). */
export function createPlatformPublisherRouter(overrides?: Record<string, PlatformPublisher>): PlatformPublisher {
  return async (request: PublishRequest) => {
    const key = request.platform.toLowerCase().trim();
    const publisher = overrides?.[key] ?? platformPublisherRegistry.get(key);
    if (!publisher) {
      throw new Error(`No publisher implementation available for platform: ${request.platform}`);
    }
    return publisher(request);
  };
}

let sharedRepo: PipelineRepository | null = null;
let sharedRunService: PipelineRunService | null = null;
let sharedPublishService: PublishService | null = null;

export function setSharedPipelineServices(services: {
  repo: PipelineRepository;
  runService: PipelineRunService;
  publishService: PublishService;
}): void {
  sharedRepo = services.repo;
  sharedRunService = services.runService;
  sharedPublishService = services.publishService;
}

export async function getPipelineServices(customDb?: ISqliteDriver): Promise<{
  repo: PipelineRepository;
  runService: PipelineRunService;
  publishService: PublishService;
}> {
  if (customDb) {
    const repo = new PipelineRepository(customDb);
    const runService = new PipelineRunService(repo);
    const publishService = new PublishService(repo, createPlatformPublisherRouter());
    return { repo, runService, publishService };
  }

  if (sharedRepo && sharedRunService && sharedPublishService) {
    return { repo: sharedRepo, runService: sharedRunService, publishService: sharedPublishService };
  }

  const { getDataPath } = await import('@/process/utils');
  const path = await import('path');
  const dbPath = path.join(getDataPath(), 'aionui.db');

  let driver: ISqliteDriver;
  try {
    const { BetterSqlite3Driver } = await import('@process/services/database/drivers/BetterSqlite3Driver');
    driver = new BetterSqlite3Driver(dbPath);
  } catch {
    throw new Error('BetterSqlite3Driver failed to load. This is required for production use.');
  }

  const { initSchema } = await import('../database/schema');
  initSchema(driver);

  sharedRepo = new PipelineRepository(driver);
  sharedRunService = new PipelineRunService(sharedRepo);
  sharedPublishService = new PublishService(sharedRepo, createPlatformPublisherRouter());

  return { repo: sharedRepo, runService: sharedRunService, publishService: sharedPublishService };
}
