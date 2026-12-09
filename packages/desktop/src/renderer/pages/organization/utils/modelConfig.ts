import { ipcBridge } from '@/common';
import type { IProvider } from '@/common/config/storage';
import type { OrgAgentModelConfig } from '@/types/organization';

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

function getAvailableModels(provider: IProvider): string[] {
  return provider.models?.filter((m) => m && m.trim() !== '') ?? [];
}

export async function getDefaultModelFromSettings(): Promise<OrgAgentModelConfig | undefined> {
  if (cachedDefaultModel) {
    return cachedDefaultModel;
  }

  const providers = await fetchProviders();
  for (const provider of providers) {
    const models = getAvailableModels(provider);
    if (models.length > 0) {
      cachedDefaultModel = {
        providerId: provider.id,
        modelId: models[0],
        modelName: provider.name + ' - ' + models[0],
      };
      return cachedDefaultModel;
    }
  }
  return undefined;
}

export function getDefaultModelSync(): OrgAgentModelConfig | undefined {
  return cachedDefaultModel;
}

export function clearDefaultModelCache(): void {
  cachedDefaultModel = undefined;
  providersCache = undefined;
}
