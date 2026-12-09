/**
 * Expo Notifications service for organization alerts.
 *
 * Handles push notifications for:
 * - Approval requests
 * - Task failures
 * - Budget alerts
 * - Task completions
 */

import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

// Configure notification behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type NotificationType = 'approval_request' | 'task_failed' | 'task_completed' | 'budget_alert' | 'general';

export interface OrgNotification {
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

class NotificationsService {
  private expoPushToken: string | null = null;
  private isInitialized = false;

  /**
   * Initialize notifications and request permissions.
   * Should be called on app startup.
   */
  async initialize(): Promise<boolean> {
    if (this.isInitialized) return true;

    try {
      // Check if running on a physical device
      if (!Device.isDevice) {
        console.warn('[Notifications] Push notifications only work on physical devices');
        return false;
      }

      // Request permissions (`granted`/`canAskAgain` are stable across SDKs,
      // unlike the legacy `status` field removed from newer permission types)
      const existing = await Notifications.getPermissionsAsync();
      let granted = existing.granted;

      if (!granted && existing.canAskAgain) {
        const requested = await Notifications.requestPermissionsAsync();
        granted = requested.granted;
      }

      if (!granted) {
        console.warn('[Notifications] Permission not granted');
        return false;
      }

      // Get Expo push token
      const token = await Notifications.getExpoPushTokenAsync({
        projectId: '34b66303-fd5c-4d86-a790-0665d55f2017', // From app.config.ts
      });
      this.expoPushToken = token.data;

      // Configure Android notification channel
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('org-alerts', {
          name: 'Organization Alerts',
          importance: Notifications.AndroidImportance.HIGH,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#FF231F7C',
        });
      }

      this.isInitialized = true;
      console.log('[Notifications] Initialized with token:', this.expoPushToken?.slice(0, 20) + '...');
      return true;
    } catch (error) {
      console.error('[Notifications] Failed to initialize:', error);
      return false;
    }
  }

  /**
   * Get the Expo push token for registration with the desktop server.
   */
  getPushToken(): string | null {
    return this.expoPushToken;
  }

  /**
   * Show a local notification (when app is in foreground or for testing).
   */
  async showLocalNotification(notification: OrgNotification): Promise<string | null> {
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: notification.title,
          body: notification.body,
          data: notification.data,
          sound: 'default',
        },
        trigger: null, // Show immediately
      });
      return id;
    } catch (error) {
      console.error('[Notifications] Failed to show local notification:', error);
      return null;
    }
  }

  /**
   * Notify about an approval request.
   */
  async notifyApprovalRequest(projectId: string, kind: string, reason: string): Promise<void> {
    await this.showLocalNotification({
      type: 'approval_request',
      title: 'Approval Requested',
      body: `${kind} approval needed for project ${projectId}: ${reason}`,
      data: { type: 'approval_request', projectId, kind },
    });
  }

  /**
   * Notify about a task failure.
   */
  async notifyTaskFailed(directive: string, error?: string): Promise<void> {
    await this.showLocalNotification({
      type: 'task_failed',
      title: 'Task Failed',
      body: error ? `${directive}: ${error}` : directive,
      data: { type: 'task_failed', directive },
    });
  }

  /**
   * Notify about a task completion.
   */
  async notifyTaskCompleted(directive: string): Promise<void> {
    await this.showLocalNotification({
      type: 'task_completed',
      title: 'Task Completed',
      body: directive,
      data: { type: 'task_completed', directive },
    });
  }

  /**
   * Notify about a budget alert.
   */
  async notifyBudgetAlert(scope: string, percentage: number): Promise<void> {
    await this.showLocalNotification({
      type: 'budget_alert',
      title: 'Budget Alert',
      body: `${scope} has reached ${percentage.toFixed(0)}% of budget limit`,
      data: { type: 'budget_alert', scope, percentage },
    });
  }

  /**
   * Clear all delivered notifications.
   */
  async clearAll(): Promise<void> {
    await Notifications.dismissAllNotificationsAsync();
  }

  /**
   * Get the current badge count.
   */
  async getBadgeCount(): Promise<number> {
    return await Notifications.getBadgeCountAsync();
  }

  /**
   * Set the badge count.
   */
  async setBadgeCount(count: number): Promise<void> {
    await Notifications.setBadgeCountAsync(count);
  }
}

// Singleton instance
export const notificationsService = new NotificationsService();
