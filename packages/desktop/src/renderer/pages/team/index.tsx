import { ipcBridge } from '@/common';
import { Button, Result, Spin } from '@arco-design/web-react';
import React, { useLayoutEffect } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import TeamPage from './TeamPage';
import { useTeamList } from './hooks/useTeamList';
import { getOrganizationBackendTeamIds, useOrgStore } from '../organization/store/useOrgStore';
import { rememberWorkplaceRoute } from '@/renderer/utils/navigation';

const TeamIndex: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { teams } = useTeamList();
  const { activeScope, setActiveScope } = useOrgStore();
  const cachedTeam = id ? teams.find((item) => item.id === id) : undefined;

  const {
    data: team,
    isLoading,
    error,
    mutate,
  } = useSWR(id ? `team/${id}` : null, () => ipcBridge.team.get.invoke({ id: id! }), {
    fallbackData: cachedTeam,
    shouldRetryOnError: false,
  });

  const mode = team && (team.mode ?? (getOrganizationBackendTeamIds().has(team.id) ? 'organization' : 'workplace'));
  const requestedWorkplace = location.state?.requestedMode === 'workplace';
  const wrongReturn = requestedWorkplace && (mode === 'organization' || team === null);
  useLayoutEffect(() => {
    if (!mode || wrongReturn) return;
    setActiveScope(mode);
    if (mode === 'workplace') rememberWorkplaceRoute(`${location.pathname}${location.search}${location.hash}`);
  }, [mode, wrongReturn, setActiveScope, location.pathname, location.search, location.hash]);

  if (wrongReturn) return <Navigate to='/guid' replace />;
  if (!team && (isLoading || (!error && team === undefined))) return <Spin loading />;
  if (!team) {
    return (
      <Result
        status={error ? 'error' : '404'}
        title={t(error ? 'common.loadFailed' : 'team.routeNotFound')}
        extra={
          <div className='flex justify-center gap-8px'>
            {error && <Button onClick={() => void mutate()}>{t('common.retry')}</Button>}
            <Button
              type='primary'
              onClick={() => navigate(activeScope === 'organization' ? '/organization' : '/guid', { replace: true })}
            >
              {t('common.back')}
            </Button>
          </div>
        }
      />
    );
  }
  if (mode !== activeScope) return <Spin loading />;
  return <TeamPage key={team.id} team={team} />;
};

export default TeamIndex;
