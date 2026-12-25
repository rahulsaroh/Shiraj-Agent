import {
  isJarvisRouteAllowed,
  resolveJarvisCommand,
  resolveNamedTarget,
  resolveRecentChatFallback,
  stripWakeWord,
} from '@/renderer/pages/jarvis/capabilities';
import { describe, expect, it } from 'vitest';

describe('Jarvis capabilities', () => {
  describe('stripWakeWord', () => {
    it('strips Hey Jarvis and Jarvis prefixes cleanly', () => {
      expect(stripWakeWord('Hey Jarvis, edit Button.tsx')).toEqual({
        matched: true,
        command: 'edit Button.tsx',
      });
      expect(stripWakeWord('Jarvis open workplace')).toEqual({
        matched: true,
        command: 'open workplace',
      });
      expect(stripWakeWord('Okay Jarvis: run the tests')).toEqual({
        matched: true,
        command: 'run the tests',
      });
      expect(stripWakeWord('हे जार्विस, रूट सीईओ का चैट खोलो')).toEqual({
        matched: true,
        command: 'रूट सीईओ का चैट खोलो',
      });
    });

    it('returns matched=false when wake word is absent', () => {
      expect(stripWakeWord('edit Button.tsx')).toEqual({
        matched: false,
        command: 'edit Button.tsx',
      });
      expect(stripWakeWord('')).toEqual({
        matched: false,
        command: '',
      });
    });
  });

  describe('isJarvisRouteAllowed', () => {
    it('allows Jarvis across both Workplace and Organization routes', () => {
      expect(isJarvisRouteAllowed('/jarvis', 'organization')).toBe(true);
      expect(isJarvisRouteAllowed('/guid', 'workplace')).toBe(true);
      expect(isJarvisRouteAllowed('/conversation/abc-123', 'workplace')).toBe(true);
      expect(isJarvisRouteAllowed('/organization', 'organization')).toBe(true);
      expect(isJarvisRouteAllowed('/settings/model', 'workplace')).toBe(true);
      expect(isJarvisRouteAllowed('/automation', 'organization')).toBe(true);
    });

    it('blocks unauthenticated or unknown routes', () => {
      expect(isJarvisRouteAllowed('/login', 'workplace')).toBe(false);
    });
  });

  describe('resolveJarvisCommand', () => {
    it('resolves voice control, approval, and session commands', () => {
      expect(resolveJarvisCommand('stop')).toEqual({ kind: 'stop' });
      expect(resolveJarvisCommand('Hey Jarvis, cancel')).toEqual({ kind: 'stop' });
      expect(resolveJarvisCommand('approve')).toEqual({ kind: 'approve', always: false });
      expect(resolveJarvisCommand('allow always')).toEqual({ kind: 'approve', always: true });
      expect(resolveJarvisCommand('deny')).toEqual({ kind: 'deny' });
      expect(resolveJarvisCommand('new session')).toEqual({ kind: 'clearSession' });
    });

    it('resolves mode switching, workspace selection, and workplace navigation', () => {
      expect(resolveJarvisCommand('switch to agent mode')).toEqual({ kind: 'setMode', mode: 'agent' });
      expect(resolveJarvisCommand('switch to organization mode')).toEqual({ kind: 'setMode', mode: 'organization' });
      expect(resolveJarvisCommand('pick workspace')).toEqual({ kind: 'pickWorkspace' });
      expect(resolveJarvisCommand('set workspace to C:\\Projects\\App')).toEqual({
        kind: 'pickWorkspace',
        path: 'C:\\Projects\\App',
      });
      expect(resolveJarvisCommand('open workplace')).toEqual({ kind: 'navigate', destination: 'workplace' });
    });

    it('resolves desktop control voice commands', () => {
      expect(resolveJarvisCommand('enable desktop control')).toEqual({ kind: 'desktopControl', action: 'enable' });
      expect(resolveJarvisCommand('Hey Jarvis, turn on pc control')).toEqual({
        kind: 'desktopControl',
        action: 'enable',
      });
      expect(resolveJarvisCommand('disable desktop control')).toEqual({ kind: 'desktopControl', action: 'disable' });
      expect(resolveJarvisCommand('pause pc control')).toEqual({ kind: 'desktopControl', action: 'stop' });
      expect(resolveJarvisCommand('resume computer control')).toEqual({ kind: 'desktopControl', action: 'resume' });
      expect(resolveJarvisCommand('is desktop control on')).toEqual({ kind: 'desktopControl', action: 'status' });
    });

    it('supports natural turn on/off phrasing for settings', () => {
      expect(resolveJarvisCommand('turn on notifications')).toEqual({
        kind: 'setSetting',
        setting: 'notifications',
        enabled: true,
      });
      expect(resolveJarvisCommand('turn off keep awake')).toEqual({
        kind: 'setSetting',
        setting: 'keep awake',
        enabled: false,
      });
    });

    it('returns null for open-ended coding/agent requests so Autonomous Agent handles them', () => {
      expect(resolveJarvisCommand('Edit Button.tsx to add a loading spinner and run unit tests')).toBeNull();
      expect(resolveJarvisCommand('Refactor the login hook to support refresh tokens')).toBeNull();
      expect(resolveRecentChatFallback('Edit Button.tsx to fix the chat modal')).toBeNull();
      expect(resolveRecentChatFallback('show me the chat component')).toBeNull();
    });

    it('resolves Root CEO chat commands in English, Hinglish, and Hindi', () => {
      expect(resolveJarvisCommand('open CEO')).toEqual({ kind: 'openCeo' });
      expect(resolveJarvisCommand('open recent chat with Root CEO')).toEqual({ kind: 'openCeo' });
      expect(resolveJarvisCommand('open my latest chat with the CEO and ask about sales')).toEqual({
        kind: 'openCeo',
        directive: 'about sales',
      });
      expect(resolveJarvisCommand('Root CEO ka recent chat kholo')).toEqual({ kind: 'openCeo' });
      expect(resolveJarvisCommand('CEO chat dikhao')).toEqual({ kind: 'openCeo' });
      expect(resolveJarvisCommand('रूट सीईओ का चैट खोलो')).toEqual({ kind: 'openCeo' });
      expect(resolveJarvisCommand('सीईओ के साथ पिछली चैट खोलो')).toEqual({ kind: 'openCeo' });
    });

    it('resolves generic recent chat commands across scopes and Hindi/Hinglish phrasing', () => {
      expect(resolveJarvisCommand('open my last chat')).toEqual({ kind: 'openRecentChat', scope: 'any' });
      expect(resolveJarvisCommand('open recent chat with any project')).toEqual({
        kind: 'openRecentChat',
        scope: 'project',
      });
      expect(resolveJarvisCommand('open latest project chat')).toEqual({
        kind: 'openRecentChat',
        scope: 'project',
      });
      expect(resolveJarvisCommand('open recent department chat')).toEqual({
        kind: 'openRecentChat',
        scope: 'department',
      });
      expect(resolveJarvisCommand('open recent chat with any team')).toEqual({
        kind: 'openRecentChat',
        scope: 'team',
      });
      expect(resolveJarvisCommand('pichla chat kholo')).toEqual({ kind: 'openRecentChat', scope: 'any' });
      expect(resolveJarvisCommand('kisi bhi project ka recent chat kholo')).toEqual({
        kind: 'openRecentChat',
        scope: 'project',
      });
      expect(resolveJarvisCommand('पिछली चैट खोलो')).toEqual({ kind: 'openRecentChat', scope: 'any' });
    });

    it('resolves explicit typed targets with natural phrasing, heads, and Hindi/Hinglish verbs', () => {
      expect(resolveJarvisCommand('Testing department kholo')).toEqual({
        kind: 'organization',
        target: 'department_head',
        name: 'Testing',
      });
      expect(resolveJarvisCommand('open recent chat with project Animated Children')).toEqual({
        kind: 'organization',
        target: 'project_head',
        name: 'Animated Children',
      });
      expect(resolveJarvisCommand('open project head of Animated Children')).toEqual({
        kind: 'organization',
        target: 'project_head',
        name: 'Animated Children',
      });
      expect(resolveJarvisCommand('open Youtube department head')).toEqual({
        kind: 'organization',
        target: 'department_head',
        name: 'Youtube',
      });
      expect(resolveJarvisCommand('open organization task Weekly Brief')).toEqual({
        kind: 'openTask',
        name: 'Weekly Brief',
      });
    });
  });

  describe('resolveNamedTarget', () => {
    it('resolves unique org entities, partial names, Hindi/Hinglish phrasing, and flags ambiguous names', () => {
      const entities = [
        { id: 'd1', name: 'Engineering', type: 'department_head' as const },
        { id: 'd2', name: 'YouTube', type: 'department_head' as const },
        { id: 'p1', name: 'Alpha', type: 'project_head' as const },
        { id: 't1', name: 'Alpha', type: 'team_lead' as const },
        { id: 'p2', name: 'Animated Children Video', type: 'project_head' as const },
      ];
      expect(resolveNamedTarget('open Engineering and work on PRs', entities)).toEqual({
        kind: 'organization',
        target: 'department_head',
        name: 'd1',
        directive: 'PRs',
      });
      expect(resolveNamedTarget('open recent chat with Animated Children', entities)).toEqual({
        kind: 'organization',
        target: 'project_head',
        name: 'p2',
      });
      expect(resolveNamedTarget('open Youtube head', entities)).toEqual({
        kind: 'organization',
        target: 'department_head',
        name: 'd2',
      });
      expect(resolveNamedTarget('Animated Children ka chat kholo', entities)).toEqual({
        kind: 'organization',
        target: 'project_head',
        name: 'p2',
      });
      expect(resolveNamedTarget('open Alpha', entities)).toEqual({
        kind: 'clarifyTarget',
        name: 'Alpha',
      });
      expect(resolveRecentChatFallback('open recent chat with Weekly Script')).toEqual({
        kind: 'openRecentChat',
        scope: 'any',
        query: 'Weekly Script',
      });
    });

    it('resolves natural voice requests to call the desktop MCP and use the desktop', () => {
      expect(resolveJarvisCommand('call the desktop mcp and use my desktop')).toEqual({
        kind: 'desktopControl',
        action: 'use',
        directive: 'use my desktop',
      });
      expect(resolveJarvisCommand('call desktop mcp to open notepad')).toEqual({
        kind: 'desktopControl',
        action: 'use',
        directive: 'open notepad',
      });
      expect(resolveJarvisCommand('use my desktop')).toEqual({
        kind: 'desktopControl',
        action: 'use',
      });
      expect(resolveJarvisCommand('take a screenshot of my screen')).toEqual({
        kind: 'desktopControl',
        action: 'use',
      });
      expect(resolveJarvisCommand('enable desktop control')).toEqual({
        kind: 'desktopControl',
        action: 'enable',
      });
    });
  });
});
