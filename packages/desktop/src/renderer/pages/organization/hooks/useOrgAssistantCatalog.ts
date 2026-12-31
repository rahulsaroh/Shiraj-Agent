import { useMemo } from 'react';
import { useConversationAssistants } from '@renderer/pages/conversation/hooks/useConversationAssistants';
import {
  assistantToOption,
  filterTeamSupportedAssistants,
  type TeamAssistantOption,
} from '@/renderer/pages/team/components/assistantSelectUtils';
import { resolveLocaleKey } from '@/common/utils';
import { isRuntimeVariantAssistant } from '@/common/team/assistantRuntimeResolver';

export function useOrgAssistantCatalog(locale = 'en-US'): {
  assistants: TeamAssistantOption[];
  loading: boolean;
  filterByQuery: (query: string) => TeamAssistantOption[];
  refresh: () => Promise<void>;
} {
  const result = useConversationAssistants();
  const localeKey = resolveLocaleKey(locale);
  const assistants = useMemo(
    () =>
      filterTeamSupportedAssistants(
        (result.presetAssistants ?? [])
          .filter((a) => a.enabled !== false && !isRuntimeVariantAssistant(a) && a.team_selectable !== false)
          .map((assistant) => assistantToOption(assistant, localeKey))
      ),
    [result.presetAssistants, localeKey]
  );
  const filterByQuery = useMemo(
    () => (query: string) => {
      const q = query.trim().toLowerCase();
      if (!q) return assistants;
      return assistants.filter((assistant) => assistant.name.toLowerCase().includes(q));
    },
    [assistants]
  );

  return {
    assistants,
    loading: result.isLoading,
    filterByQuery,
    refresh: result.refresh,
  };
}
