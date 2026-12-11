import { ipcBridge } from '@/common';
import type { IProvider } from '@/common/config/storage';
import type { OrgAgentModelConfig } from '@/types/organization';
import { hasSpecificModelCapability } from '@/common/utils/modelCapabilities';

let cachedDefaultModel: OrgAgentModelConfig | undefined;
let providersCache: IProvider[] | undefined;

async function fetchProviders(): Promise<IProvider[]> {
  if (providersCache) {
    return providersCache;
  }
  try {
    const providers = (await ipcBridge.mode.listProviders.invoke()) ?? [];
    providersCache = providers;
    return providers;
  } catch {
    return [];
  }
}

export function getAvailableModels(provider: IProvider): string[] {
  if (provider.enabled === false) return [];
  return (provider.models ?? []).filter((model) => {
    if (!model || model.trim() === '') return false;
    if (provider.model_enabled?.[model] === false) return false;
    return hasSpecificModelCapability(provider, model, 'excludeFromPrimary') !== true;
  });
}

/** Every model actually configured in Settings, in provider order. */
export function getConfiguredOrgModels(providers: IProvider[]): OrgAgentModelConfig[] {
  const configured: OrgAgentModelConfig[] = [];
  for (const provider of providers) {
    for (const modelId of getAvailableModels(provider)) {
      configured.push({ providerId: provider.id, modelId, modelName: `${provider.name} - ${modelId}` });
    }
  }
  return configured;
}

export type OrgModelCapabilityBadge = 'vision' | 'tools' | 'reasoning' | 'image';

/** Capability badges shown next to a model in organization model pickers. */
export function getModelCapabilityBadges(provider: IProvider, modelName: string): OrgModelCapabilityBadge[] {
  const badges: OrgModelCapabilityBadge[] = [];
  if (hasSpecificModelCapability(provider, modelName, 'vision') === true) badges.push('vision');
  if (hasSpecificModelCapability(provider, modelName, 'function_calling') === true) badges.push('tools');
  if (hasSpecificModelCapability(provider, modelName, 'reasoning') === true) badges.push('reasoning');
  if (hasSpecificModelCapability(provider, modelName, 'image_generation') === true) badges.push('image');
  return badges;
}

/**
 * Returns the current model when it is still configured in Settings;
 * otherwise falls back to the same model id under another provider, then to
 * the first configured model. Returns undefined only when Settings has no
 * usable model at all.
 */
export function resolveAvailableOrgModel(
  current: OrgAgentModelConfig | undefined,
  providers: IProvider[]
): OrgAgentModelConfig | undefined {
  const configured = getConfiguredOrgModels(providers);
  if (configured.length === 0) return undefined;
  if (current?.modelId) {
    const exact = configured.find(
      (model) => model.modelId === current.modelId && (!current.providerId || model.providerId === current.providerId)
    );
    if (exact) return exact;
    const byModelId = configured.find((model) => model.modelId === current.modelId);
    if (byModelId) return byModelId;
  }
  return configured[0];
}

export async function getDefaultModelFromSettings(): Promise<OrgAgentModelConfig | undefined> {
  if (cachedDefaultModel) {
    return cachedDefaultModel;
  }

  const providers = await fetchProviders();
  cachedDefaultModel = resolveAvailableOrgModel(undefined, providers);
  return cachedDefaultModel;
}

export function getDefaultModelSync(): OrgAgentModelConfig | undefined {
  return cachedDefaultModel;
}

export function clearDefaultModelCache(): void {
  cachedDefaultModel = undefined;
  providersCache = undefined;
}
