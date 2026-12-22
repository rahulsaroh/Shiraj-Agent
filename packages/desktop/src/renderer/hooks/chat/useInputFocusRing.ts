import { useThemeContext } from '@/renderer/hooks/context/ThemeContext';

export const useInputFocusRing = () => {
  const { theme } = useThemeContext();
  const isDarkTheme = theme === 'dark';

  return {
    activeBorderColor: isDarkTheme ? 'rgba(131, 206, 255, 0.55)' : 'var(--chatbox-3d-well-border)',
    inactiveBorderColor: 'var(--chatbox-3d-shell-border)',
    activeShadow: 'var(--chatbox-3d-shell-shadow)',
  };
};
