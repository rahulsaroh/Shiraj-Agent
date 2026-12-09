import React, { useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColor } from '../../../src/hooks/useThemeColor';
import { ThemedText } from '../../../src/components/ui/ThemedText';
import { useOrg } from '../../../src/context/OrgContext';
import { useConnection } from '../../../src/context/ConnectionContext';

export default function CreateTaskScreen() {
  const { t } = useTranslation();
  const background = useThemeColor({}, 'background');
  const textColor = useThemeColor({}, 'text');
  const borderColor = useThemeColor({}, 'border');
  const tint = useThemeColor({}, 'tint');
  const { sendDirective } = useOrg();
  const { connectionState } = useConnection();

  const [directive, setDirective] = useState('');
  const [isSending, setIsSending] = useState(false);

  const isConnected = connectionState === 'connected';

  const handleSend = async () => {
    if (!directive.trim()) {
      Alert.alert(t('common.error'), 'Please enter a directive');
      return;
    }

    if (!isConnected) {
      Alert.alert(t('common.error'), 'Not connected to desktop. Please reconnect.');
      return;
    }

    setIsSending(true);
    try {
      const success = await sendDirective(directive.trim());
      if (success) {
        Alert.alert(t('common.success'), t('organization.directiveSent'), [
          { text: t('common.ok'), onPress: () => setDirective('') },
        ]);
      } else {
        Alert.alert(t('common.error'), t('organization.directiveFailed'));
      }
    } catch (e) {
      Alert.alert(t('common.error'), t('organization.directiveFailed'));
    } finally {
      setIsSending(false);
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={[styles.section, { borderColor }]}>
            <View style={styles.sectionHeader}>
              <Ionicons name='send-outline' size={20} color={textColor} />
              <ThemedText type='title' style={styles.sectionTitle}>
                {t('organization.createTask')}
              </ThemedText>
            </View>

            <ThemedText style={styles.description}>
              Send a directive to the Root CEO. The CEO will delegate it to the appropriate department heads and teams.
            </ThemedText>

            {!isConnected && (
              <View style={styles.offlineWarning}>
                <Ionicons name='warning-outline' size={18} color='#f59e0b' />
                <ThemedText style={[styles.offlineText, { color: '#f59e0b' }]}>
                  You're offline. Directives will be queued and sent when reconnected.
                </ThemedText>
              </View>
            )}

            <TextInput
              style={[
                styles.input,
                {
                  color: textColor,
                  borderColor,
                  backgroundColor: textColor === '#000' ? '#f9fafb' : '#1f2937',
                },
              ]}
              placeholder={t('organization.directivePlaceholder')}
              placeholderTextColor='#9ca3af'
              value={directive}
              onChangeText={setDirective}
              multiline
              numberOfLines={4}
              textAlignVertical='top'
              editable={!isSending}
            />

            <TouchableOpacity
              style={[
                styles.sendButton,
                { backgroundColor: tint },
                (!directive.trim() || isSending) && styles.sendButtonDisabled,
              ]}
              onPress={handleSend}
              disabled={!directive.trim() || isSending}
            >
              {isSending ? (
                <ActivityIndicator color='#fff' size='small' />
              ) : (
                <>
                  <Ionicons name='send-outline' size={18} color='#fff' />
                  <ThemedText style={styles.sendButtonText}>{t('organization.sendDirective')}</ThemedText>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={[styles.section, { borderColor }]}>
            <ThemedText type='title' style={styles.sectionTitle}>
              Examples
            </ThemedText>
            <View style={styles.examples}>
              <TouchableOpacity
                style={[styles.exampleChip, { borderColor }]}
                onPress={() =>
                  setDirective('Analyze the YouTube Channel Factory folder and propose a department structure')
                }
              >
                <ThemedText style={styles.exampleText}>Analyze folder structure</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.exampleChip, { borderColor }]}
                onPress={() =>
                  setDirective('Create a new project for the mobile app in the App Builder Studio department')
                }
              >
                <ThemedText style={styles.exampleText}>Create new project</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.exampleChip, { borderColor }]}
                onPress={() => setDirective('Generate a weekly report for all departments')}
              >
                <ThemedText style={styles.exampleText}>Generate report</ThemedText>
              </TouchableOpacity>
            </View>
          </View>

          <View style={[styles.infoBox, { borderColor }]}>
            <Ionicons name='information-circle-outline' size={20} color={textColor} />
            <ThemedText style={styles.infoText}>
              Directives are sent to the Root CEO who will delegate them through the organization hierarchy. You'll
              receive notifications for approvals and completions.
            </ThemedText>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flex: {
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
  description: {
    opacity: 0.7,
    lineHeight: 22,
    marginBottom: 16,
  },
  offlineWarning: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderRadius: 8,
    marginBottom: 16,
  },
  offlineText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    fontSize: 15,
    lineHeight: 22,
    minHeight: 100,
    marginBottom: 16,
  },
  sendButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 10,
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  sendButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  examples: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  exampleChip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  exampleText: {
    fontSize: 13,
  },
  infoBox: {
    flexDirection: 'row',
    gap: 12,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
  },
  infoText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    opacity: 0.7,
  },
});
