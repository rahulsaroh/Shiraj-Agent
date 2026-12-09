import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, TouchableOpacity, View, RefreshControl } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from '../../../src/hooks/useThemeColor';
import { ThemedText } from '../../../src/components/ui/ThemedText';
import { useOrg } from '../../../src/context/OrgContext';
import { useConnection } from '../../../src/context/ConnectionContext';

export default function OrganizationTabScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const background = useThemeColor({}, 'background');
  const borderColor = useThemeColor({}, 'border');
  const textColor = useThemeColor({}, 'text');
  const tint = useThemeColor({}, 'tint');
  const { approvals, runningTasks, isLoading, refresh } = useOrg();
  const { connectionState } = useConnection();

  const isConnected = connectionState === 'connected';

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void refresh()} />}
      >
        {/* Connection Status */}
        <View
          style={[
            styles.statusBanner,
            { borderColor, backgroundColor: isConnected ? 'rgba(34, 197, 94, 0.1)' : 'rgba(245, 158, 11, 0.1)' },
          ]}
        >
          <Ionicons
            name={isConnected ? 'cloud-done-outline' : 'cloud-offline-outline'}
            size={20}
            color={isConnected ? '#22c55e' : '#f59e0b'}
          />
          <ThemedText style={styles.statusText}>
            {isConnected ? t('organization.online') : t('organization.offline')}
            {approvals.length > 0 && ` • ${approvals.length} ${t('organization.approvalsInbox').toLowerCase()}`}
          </ThemedText>
        </View>

        <View style={[styles.section, { borderColor }]}>
          <ThemedText type='title' style={styles.sectionTitle}>
            {t('organization.title')}
          </ThemedText>
          <ThemedText style={styles.sectionDescription}>{t('organization.description')}</ThemedText>
        </View>

        <View style={[styles.section, { borderColor }]}>
          <ThemedText type='title' style={styles.sectionTitle}>
            {t('organization.quickActions')}
          </ThemedText>
          <View style={styles.actionGrid}>
            <TouchableOpacity
              style={[styles.actionCard, { borderColor }]}
              onPress={() => router.push('/(tabs)/organization/approvals')}
            >
              <View style={styles.actionCardHeader}>
                <Ionicons name='shield-checkmark-outline' size={24} color={tint} />
                {approvals.length > 0 && (
                  <View style={styles.badge}>
                    <ThemedText style={styles.badgeText}>{approvals.length}</ThemedText>
                  </View>
                )}
              </View>
              <ThemedText type='title' style={styles.actionCardTitle}>
                {t('organization.approvalsInbox')}
              </ThemedText>
              <ThemedText style={styles.actionCardDescription}>{t('organization.approvalsInboxDesc')}</ThemedText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.actionCard, { borderColor }]}
              onPress={() => router.push('/(tabs)/organization/status')}
            >
              <View style={styles.actionCardHeader}>
                <Ionicons name='analytics-outline' size={24} color={tint} />
              </View>
              <ThemedText type='title' style={styles.actionCardTitle}>
                {t('organization.status')}
              </ThemedText>
              <ThemedText style={styles.actionCardDescription}>{t('organization.statusDesc')}</ThemedText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.actionCard, { borderColor }]}
              onPress={() => router.push('/(tabs)/organization/create-task')}
            >
              <View style={styles.actionCardHeader}>
                <Ionicons name='send-outline' size={24} color={tint} />
              </View>
              <ThemedText type='title' style={styles.actionCardTitle}>
                {t('organization.createTask')}
              </ThemedText>
              <ThemedText style={styles.actionCardDescription}>{t('organization.createTaskDesc')}</ThemedText>
            </TouchableOpacity>
          </View>
        </View>

        <View style={[styles.section, { borderColor }]}>
          <View style={styles.sectionHeader}>
            <Ionicons name='play-circle-outline' size={20} color={textColor} />
            <ThemedText type='title' style={styles.sectionTitle}>
              {t('organization.runningTasks')} ({runningTasks.length})
            </ThemedText>
          </View>
          {runningTasks.length === 0 ? (
            <ThemedText style={styles.emptyState}>{t('organization.noRunningTasks')}</ThemedText>
          ) : (
            runningTasks.slice(0, 3).map((task) => (
              <View key={task.runId} style={[styles.taskPreview, { borderColor }]}>
                <View style={[styles.statusDot, { backgroundColor: '#22c55e' }]} />
                <View style={styles.taskPreviewInfo}>
                  <ThemedText style={styles.taskPreviewText} numberOfLines={1}>
                    {task.directive}
                  </ThemedText>
                  <ThemedText style={styles.taskPreviewMeta}>
                    {task.status} • Depth {task.depth}
                  </ThemedText>
                </View>
              </View>
            ))
          )}
          {runningTasks.length > 3 && (
            <TouchableOpacity onPress={() => router.push('/(tabs)/organization/status')}>
              <ThemedText style={[styles.viewAllText, { color: tint }]}>
                View all {runningTasks.length} tasks →
              </ThemedText>
            </TouchableOpacity>
          )}
        </View>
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
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderWidth: 1,
    borderRadius: 10,
    marginBottom: 16,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '500',
  },
  section: {
    marginBottom: 16,
    padding: 16,
    borderWidth: 1,
    borderRadius: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  sectionTitle: {
    marginBottom: 8,
  },
  sectionDescription: {
    opacity: 0.7,
    lineHeight: 22,
  },
  actionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 8,
  },
  actionCard: {
    flex: 1,
    minWidth: '45%',
    padding: 16,
    borderWidth: 1,
    borderRadius: 10,
  },
  actionCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  badge: {
    backgroundColor: '#ef4444',
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  badgeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  actionCardTitle: {
    marginBottom: 4,
  },
  actionCardDescription: {
    opacity: 0.7,
    fontSize: 13,
    lineHeight: 18,
  },
  emptyState: {
    textAlign: 'center',
    opacity: 0.5,
    paddingVertical: 24,
  },
  taskPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  taskPreviewInfo: {
    flex: 1,
  },
  taskPreviewText: {
    fontSize: 14,
    fontWeight: '500',
  },
  taskPreviewMeta: {
    fontSize: 12,
    opacity: 0.6,
    marginTop: 2,
  },
  viewAllText: {
    textAlign: 'center',
    marginTop: 12,
    fontSize: 14,
    fontWeight: '500',
  },
});
