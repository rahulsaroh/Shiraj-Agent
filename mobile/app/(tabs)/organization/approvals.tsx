import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from '../../../src/hooks/useThemeColor';
import { ThemedText } from '../../../src/components/ui/ThemedText';
import { useOrg, type ApprovalRequest } from '../../../src/context/OrgContext';

function ApprovalCard({
  approval,
  onRespond,
}: {
  approval: ApprovalRequest;
  onRespond: (decision: 'allow' | 'allow_always' | 'deny') => void;
}) {
  const { t } = useTranslation();
  const borderColor = useThemeColor({}, 'border');
  const tint = useThemeColor({}, 'tint');
  const textColor = useThemeColor({}, 'text');

  const getKindLabel = (kind: string) => {
    switch (kind) {
      case 'shell':
        return t('organization.shell');
      case 'file_read':
        return t('organization.fileRead');
      case 'file_write':
        return t('organization.fileWrite');
      default:
        return kind;
    }
  };

  const getKindIcon = (kind: string) => {
    switch (kind) {
      case 'shell':
        return 'terminal-outline';
      case 'file_read':
        return 'document-text-outline';
      case 'file_write':
        return 'document-outline';
      default:
        return 'help-outline';
    }
  };

  const now = Date.now();
  const isExpired = approval.expiresAt && approval.expiresAt < now;
  const timeRemaining = approval.expiresAt ? Math.max(0, Math.floor((approval.expiresAt - now) / 1000)) : null;

  if (isExpired) {
    return null;
  }

  return (
    <View style={[styles.card, { borderColor }]}>
      <View style={styles.cardHeader}>
        <View style={styles.kindBadge}>
          <Ionicons name={getKindIcon(approval.kind) as any} size={16} color={tint} />
          <ThemedText style={styles.kindText}>{getKindLabel(approval.kind)}</ThemedText>
        </View>
        {timeRemaining !== null && timeRemaining < 60 && (
          <ThemedText style={[styles.expiryWarning, { color: '#f59e0b' }]}>⏱ {timeRemaining}s</ThemedText>
        )}
      </View>

      <ThemedText style={styles.reason}>{approval.reason}</ThemedText>

      {approval.command && (
        <View style={[styles.commandBox, { backgroundColor: textColor === '#000' ? '#f3f4f6' : '#1f2937' }]}>
          <ThemedText style={[styles.commandText, { color: textColor === '#000' ? '#111827' : '#f9fafb' }]}>
            {approval.command}
          </ThemedText>
          {approval.cwd && <ThemedText style={styles.cwdText}>cwd: {approval.cwd}</ThemedText>}
        </View>
      )}

      {approval.filePath && <ThemedText style={styles.filePath}>{approval.filePath}</ThemedText>}

      <ThemedText style={styles.projectId}>
        {t('organization.project')}: {approval.projectId}
      </ThemedText>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.actionButton, styles.denyButton, { borderColor }]}
          onPress={() => onRespond('deny')}
        >
          <Ionicons name='close-outline' size={18} color='#ef4444' />
          <ThemedText style={[styles.actionText, { color: '#ef4444' }]}>{t('organization.deny')}</ThemedText>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionButton, styles.allowButton, { backgroundColor: tint }]}
          onPress={() => onRespond('allow')}
        >
          <Ionicons name='checkmark-outline' size={18} color='#fff' />
          <ThemedText style={[styles.actionText, { color: '#fff' }]}>{t('organization.approve')}</ThemedText>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export default function ApprovalsInboxScreen() {
  const { t } = useTranslation();
  const background = useThemeColor({}, 'background');
  const borderColor = useThemeColor({}, 'border');
  const { approvals, respondToApproval } = useOrg();

  const handleRespond = (requestId: string, decision: 'allow' | 'allow_always' | 'deny') => {
    respondToApproval(requestId, decision);
  };

  if (approvals.length === 0) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
        <View style={styles.emptyContainer}>
          <Ionicons name='checkmark-circle-outline' size={64} color={borderColor} />
          <ThemedText style={styles.emptyTitle}>{t('organization.approvalsInbox')}</ThemedText>
          <ThemedText style={styles.emptyText}>{t('organization.noApprovals')}</ThemedText>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <ThemedText type='title' style={styles.title}>
          {t('organization.approvalsInbox')} ({approvals.length})
        </ThemedText>
        {approvals.map((approval) => (
          <ApprovalCard
            key={approval.requestId}
            approval={approval}
            onRespond={(decision) => handleRespond(approval.requestId, decision)}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 100,
  },
  title: {
    marginBottom: 16,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  kindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kindText: {
    fontSize: 13,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  expiryWarning: {
    fontSize: 13,
    fontWeight: '600',
  },
  reason: {
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 12,
  },
  commandBox: {
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  commandText: {
    fontFamily: 'monospace',
    fontSize: 13,
    lineHeight: 18,
  },
  cwdText: {
    fontFamily: 'monospace',
    fontSize: 12,
    opacity: 0.6,
    marginTop: 6,
  },
  filePath: {
    fontFamily: 'monospace',
    fontSize: 13,
    marginBottom: 8,
  },
  projectId: {
    fontSize: 13,
    opacity: 0.6,
    marginBottom: 16,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  denyButton: {
    backgroundColor: 'transparent',
  },
  allowButton: {
    borderWidth: 0,
  },
  actionText: {
    fontSize: 15,
    fontWeight: '600',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    marginTop: 16,
    marginBottom: 8,
  },
  emptyText: {
    textAlign: 'center',
    opacity: 0.6,
    lineHeight: 22,
  },
});
