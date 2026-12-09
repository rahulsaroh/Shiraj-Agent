import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, TouchableOpacity, View, RefreshControl } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from '../../../src/hooks/useThemeColor';
import { ThemedText } from '../../../src/components/ui/ThemedText';
import { useOrg } from '../../../src/context/OrgContext';

export default function OrgStatusScreen() {
  const { t } = useTranslation();
  const background = useThemeColor({}, 'background');
  const borderColor = useThemeColor({}, 'border');
  const textColor = useThemeColor({}, 'text');
  const { departments, projects, runningTasks, isLoading, refresh } = useOrg();

  const formatTime = (timestamp: number) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString();
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'running':
        return '#22c55e';
      case 'interrupted':
        return '#f59e0b';
      case 'completed':
        return '#3b82f6';
      case 'failed':
        return '#ef4444';
      default:
        return '#6b7280';
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void refresh()} />}
      >
        {/* Departments */}
        <View style={[styles.section, { borderColor }]}>
          <View style={styles.sectionHeader}>
            <Ionicons name='business-outline' size={20} color={textColor} />
            <ThemedText type='title' style={styles.sectionTitle}>
              {t('organization.departments')} ({departments.length})
            </ThemedText>
          </View>
          {departments.length === 0 ? (
            <ThemedText style={styles.emptyText}>No departments configured</ThemedText>
          ) : (
            departments.map((dept) => (
              <View key={dept.id} style={[styles.itemRow, { borderColor }]}>
                <View style={styles.itemInfo}>
                  <ThemedText style={styles.itemName}>{dept.name}</ThemedText>
                  {dept.description && <ThemedText style={styles.itemDesc}>{dept.description}</ThemedText>}
                </View>
                <ThemedText style={styles.itemCount}>{dept.memberIds.length} members</ThemedText>
              </View>
            ))
          )}
        </View>

        {/* Projects */}
        <View style={[styles.section, { borderColor }]}>
          <View style={styles.sectionHeader}>
            <Ionicons name='folder-outline' size={20} color={textColor} />
            <ThemedText type='title' style={styles.sectionTitle}>
              {t('organization.projects')} ({projects.length})
            </ThemedText>
          </View>
          {projects.length === 0 ? (
            <ThemedText style={styles.emptyText}>No projects configured</ThemedText>
          ) : (
            projects.slice(0, 10).map((project) => (
              <View key={project.id} style={[styles.itemRow, { borderColor }]}>
                <View style={styles.itemInfo}>
                  <ThemedText style={styles.itemName}>{project.name}</ThemedText>
                  {project.workspacePath && (
                    <ThemedText style={styles.itemDesc} numberOfLines={1}>
                      {project.workspacePath}
                    </ThemedText>
                  )}
                </View>
              </View>
            ))
          )}
          {projects.length > 10 && <ThemedText style={styles.moreText}>+{projects.length - 10} more...</ThemedText>}
        </View>

        {/* Running Tasks */}
        <View style={[styles.section, { borderColor }]}>
          <View style={styles.sectionHeader}>
            <Ionicons name='play-circle-outline' size={20} color={textColor} />
            <ThemedText type='title' style={styles.sectionTitle}>
              {t('organization.runningTasks')} ({runningTasks.length})
            </ThemedText>
          </View>
          {runningTasks.length === 0 ? (
            <ThemedText style={styles.emptyText}>{t('organization.noRunningTasks')}</ThemedText>
          ) : (
            runningTasks.map((task) => (
              <View key={task.runId} style={[styles.taskCard, { borderColor }]}>
                <View style={styles.taskHeader}>
                  <View style={[styles.statusDot, { backgroundColor: getStatusColor(task.status) }]} />
                  <ThemedText style={styles.taskStatus}>{task.status.toUpperCase()}</ThemedText>
                  <ThemedText style={styles.taskTime}>{formatTime(task.startedAt)}</ThemedText>
                </View>
                <ThemedText style={styles.taskDirective} numberOfLines={2}>
                  {task.directive}
                </ThemedText>
                {task.projectId && <ThemedText style={styles.taskMeta}>Project: {task.projectId}</ThemedText>}
              </View>
            ))
          )}
        </View>

        {/* Budget */}
        <View style={[styles.section, { borderColor }]}>
          <View style={styles.sectionHeader}>
            <Ionicons name='wallet-outline' size={20} color={textColor} />
            <ThemedText type='title' style={styles.sectionTitle}>
              {t('organization.budget')}
            </ThemedText>
          </View>
          <ThemedText style={styles.emptyText}>Budget tracking coming soon</ThemedText>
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
  section: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptyText: {
    textAlign: 'center',
    opacity: 0.5,
    paddingVertical: 16,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  itemInfo: {
    flex: 1,
  },
  itemName: {
    fontSize: 15,
    fontWeight: '500',
  },
  itemDesc: {
    fontSize: 13,
    opacity: 0.6,
    marginTop: 2,
  },
  itemCount: {
    fontSize: 13,
    opacity: 0.6,
  },
  moreText: {
    textAlign: 'center',
    opacity: 0.5,
    marginTop: 8,
    fontSize: 13,
  },
  taskCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  taskHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  taskStatus: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  taskTime: {
    fontSize: 12,
    opacity: 0.6,
    marginLeft: 'auto',
  },
  taskDirective: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 4,
  },
  taskMeta: {
    fontSize: 12,
    opacity: 0.6,
  },
});
