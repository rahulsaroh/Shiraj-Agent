/**
 * Tests for NotificationsService
 */

// Mock expo modules (factories are re-evaluated after jest.resetModules())
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  dismissAllNotificationsAsync: jest.fn(),
  getBadgeCountAsync: jest.fn(),
  setBadgeCountAsync: jest.fn(),
  AndroidImportance: { HIGH: 4 },
}));

jest.mock('expo-device', () => ({
  isDevice: true,
}));

type NotificationsServiceInstance = typeof import('../../src/services/notifications').notificationsService;

describe('NotificationsService', () => {
  let notificationsService: NotificationsServiceInstance;
  let Notifications: Record<string, jest.Mock>;

  beforeEach(() => {
    jest.resetModules();
    Notifications = require('expo-notifications') as Record<string, jest.Mock>;
    notificationsService = (
      require('../../src/services/notifications') as typeof import('../../src/services/notifications')
    ).notificationsService;
  });

  it('should initialize successfully on physical device with permissions', async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: false });
    Notifications.getExpoPushTokenAsync.mockResolvedValue({ data: 'test-token' });

    const result = await notificationsService.initialize();

    expect(result).toBe(true);
    expect(notificationsService.getPushToken()).toBe('test-token');
  });

  it('should request permissions if not granted', async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    Notifications.requestPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: false });
    Notifications.getExpoPushTokenAsync.mockResolvedValue({ data: 'test-token' });

    const result = await notificationsService.initialize();

    expect(result).toBe(true);
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalled();
  });

  it('should return false if permissions denied', async () => {
    Notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    Notifications.requestPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });

    const result = await notificationsService.initialize();

    expect(result).toBe(false);
  });

  it('should show local notification', async () => {
    Notifications.scheduleNotificationAsync.mockResolvedValue('notification-id');

    const id = await notificationsService.showLocalNotification({
      type: 'general',
      title: 'Test',
      body: 'Test body',
    });

    expect(id).toBe('notification-id');
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      content: {
        title: 'Test',
        body: 'Test body',
        data: undefined,
        sound: 'default',
      },
      trigger: null,
    });
  });

  it('should notify approval request', async () => {
    Notifications.scheduleNotificationAsync.mockResolvedValue('notification-id');

    await notificationsService.notifyApprovalRequest('project-1', 'shell', 'Run command');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'Approval Requested',
          body: expect.stringContaining('shell approval needed'),
        }),
      })
    );
  });

  it('should notify task failed', async () => {
    Notifications.scheduleNotificationAsync.mockResolvedValue('notification-id');

    await notificationsService.notifyTaskFailed('Test task', 'Error occurred');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'Task Failed',
        }),
      })
    );
  });

  it('should notify task completed', async () => {
    Notifications.scheduleNotificationAsync.mockResolvedValue('notification-id');

    await notificationsService.notifyTaskCompleted('Test task completed');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'Task Completed',
        }),
      })
    );
  });

  it('should notify budget alert', async () => {
    Notifications.scheduleNotificationAsync.mockResolvedValue('notification-id');

    await notificationsService.notifyBudgetAlert('Department A', 85);

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'Budget Alert',
          body: expect.stringContaining('85%'),
        }),
      })
    );
  });

  it('should clear all notifications', async () => {
    Notifications.dismissAllNotificationsAsync.mockResolvedValue(undefined);

    await notificationsService.clearAll();
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalled();
  });

  it('should get and set badge count', async () => {
    Notifications.getBadgeCountAsync.mockResolvedValue(5);
    Notifications.setBadgeCountAsync.mockResolvedValue(undefined);

    const count = await notificationsService.getBadgeCount();
    expect(count).toBe(5);

    await notificationsService.setBadgeCount(3);
    expect(Notifications.setBadgeCountAsync).toHaveBeenCalledWith(3);
  });
});
