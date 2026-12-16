import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'dark' | 'light';

export interface ColorPalette {
  bgDeep: string;
  bgElevated: string;
  glowViolet: string;
  glowCyan: string;
  surfaceGlass: string;
  surfaceGlassAlt: string;
  sidebarBg: string;
  mobileNavBg: string;
  controlBg: string;
  controlHoverBg: string;
  inputBg: string;
  canvasBg: string;
  canvasGrid: string;
  codeBg: string;
  codeText: string;
  cardShadow: string;
  borderGlass: string;
  borderGlow: string;
  textPrimary: string;
  textMuted: string;
  accentViolet: string;
  accentCyan: string;
  accentCyanHover: string;
  success: string;
  successText: string;
  warning: string;
  danger: string;
  dangerText: string;
}

/**
 * Central color palettes for the Speaker Companion UI.
 * Edit any hex/rgba value in darkPalette or lightPalette to restyle the app.
 */
export const darkPalette: ColorPalette = {
  bgDeep: '#070913',
  bgElevated: '#0d1024',
  glowViolet: 'rgba(124, 58, 237, 0.24)',
  glowCyan: 'rgba(56, 189, 248, 0.16)',
  surfaceGlass: 'rgba(18, 22, 44, 0.72)',
  surfaceGlassAlt: 'rgba(13, 17, 36, 0.82)',
  sidebarBg: 'rgba(10, 13, 28, 0.82)',
  mobileNavBg: 'rgba(10, 13, 28, 0.94)',
  controlBg: 'rgba(30, 41, 72, 0.7)',
  controlHoverBg: 'rgba(51, 65, 110, 0.85)',
  inputBg: 'rgba(7, 9, 19, 0.88)',
  canvasBg: '#070913',
  canvasGrid: '#1e293b',
  codeBg: 'rgba(7, 9, 19, 0.88)',
  codeText: '#cbd5e1',
  cardShadow: '0 8px 28px rgba(0, 0, 0, 0.28)',
  borderGlass: 'rgba(139, 92, 246, 0.22)',
  borderGlow: 'rgba(56, 189, 248, 0.45)',
  textPrimary: '#f8fafc',
  textMuted: '#94a3b8',
  accentViolet: '#7c3aed',
  accentCyan: '#38bdf8',
  accentCyanHover: '#0ea5e9',
  success: '#22c55e',
  successText: '#86efac',
  warning: '#f59e0b',
  danger: '#ef4444',
  dangerText: '#fca5a5'
};

export const lightPalette: ColorPalette = {
  bgDeep: '#f1f5f9',
  bgElevated: '#e2e8f0',
  glowViolet: 'rgba(124, 58, 237, 0.14)',
  glowCyan: 'rgba(14, 165, 233, 0.14)',
  surfaceGlass: 'rgba(255, 255, 255, 0.82)',
  surfaceGlassAlt: 'rgba(248, 250, 252, 0.92)',
  sidebarBg: 'rgba(255, 255, 255, 0.86)',
  mobileNavBg: 'rgba(255, 255, 255, 0.95)',
  controlBg: 'rgba(241, 245, 249, 0.95)',
  controlHoverBg: 'rgba(226, 232, 240, 0.98)',
  inputBg: '#ffffff',
  canvasBg: '#f8fafc',
  canvasGrid: '#cbd5e1',
  codeBg: '#f8fafc',
  codeText: '#1e293b',
  cardShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
  borderGlass: 'rgba(100, 116, 139, 0.24)',
  borderGlow: 'rgba(14, 165, 233, 0.45)',
  textPrimary: '#0f172a',
  textMuted: '#475569',
  accentViolet: '#7c3aed',
  accentCyan: '#0284c7',
  accentCyanHover: '#0369a1',
  success: '#16a34a',
  successText: '#15803d',
  warning: '#d97706',
  danger: '#dc2626',
  dangerText: '#b91c1c'
};

export const palettes: Record<ThemeMode, ColorPalette> = {
  dark: darkPalette,
  light: lightPalette
};

/** Default palette reference (dark) for backwards compatibility. */
export const palette: ColorPalette = darkPalette;

const STORAGE_KEY = 'sonora-theme-mode';

function getInitialThemeMode(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

export function applyPaletteToCssVars(p: ColorPalette = darkPalette, mode: ThemeMode = 'dark'): void {
  const root = document.documentElement.style;
  document.documentElement.dataset.theme = mode;
  root.colorScheme = mode;
  root.setProperty('--bg', p.bgDeep);
  root.setProperty('--bg-elevated', p.bgElevated);
  root.setProperty('--glow-violet', p.glowViolet);
  root.setProperty('--glow-cyan', p.glowCyan);
  root.setProperty('--panel', p.surfaceGlass);
  root.setProperty('--panel-alt', p.surfaceGlassAlt);
  root.setProperty('--sidebar-bg', p.sidebarBg);
  root.setProperty('--mobile-nav-bg', p.mobileNavBg);
  root.setProperty('--control-bg', p.controlBg);
  root.setProperty('--control-hover-bg', p.controlHoverBg);
  root.setProperty('--input-bg', p.inputBg);
  root.setProperty('--canvas-bg', p.canvasBg);
  root.setProperty('--canvas-grid', p.canvasGrid);
  root.setProperty('--code-bg', p.codeBg);
  root.setProperty('--code-text', p.codeText);
  root.setProperty('--card-shadow', p.cardShadow);
  root.setProperty('--border', p.borderGlass);
  root.setProperty('--border-glow', p.borderGlow);
  root.setProperty('--text', p.textPrimary);
  root.setProperty('--muted', p.textMuted);
  root.setProperty('--accent-violet', p.accentViolet);
  root.setProperty('--accent', p.accentCyan);
  root.setProperty('--accent-hover', p.accentCyanHover);
  root.setProperty('--success', p.success);
  root.setProperty('--success-text', p.successText);
  root.setProperty('--warning', p.warning);
  root.setProperty('--danger', p.danger);
  root.setProperty('--danger-text', p.dangerText);
}

interface ThemeContextValue {
  mode: ThemeMode;
  palette: ColorPalette;
  setMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemePaletteContext = createContext<ThemeContextValue>({
  mode: 'dark',
  palette: darkPalette,
  setMode: () => {},
  toggleTheme: () => {}
});

export const useThemePalette = (): ThemeContextValue => useContext(ThemePaletteContext);

export const ThemePaletteProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, setMode] = useState<ThemeMode>(getInitialThemeMode);
  const activePalette = palettes[mode];

  useEffect(() => {
    applyPaletteToCssVars(activePalette, mode);
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, [activePalette, mode]);

  const toggleTheme = () => setMode((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return (
    <ThemePaletteContext.Provider value={{ mode, palette: activePalette, setMode, toggleTheme }}>
      {children}
    </ThemePaletteContext.Provider>
  );
};
