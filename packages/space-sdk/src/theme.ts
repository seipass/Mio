/**
 * Unified Mio Space Design System helpers & CSS generator.
 * Derived strictly from DEFAULT_LIGHT_TOKENS / DEFAULT_DARK_TOKENS in @mio/shared.
 */

import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  type MioDesignTokens,
} from '@mio/shared';

export type MioThemeMode = 'light' | 'dark';

export interface CssVarMap {
  [name: string]: string;
}

/**
 * Converts a MioDesignTokens object into a flat dictionary of `--mio-*` CSS custom properties.
 */
export function tokensToCssVars(tokens: MioDesignTokens): CssVarMap {
  const isDark = tokens.mode === 'dark';
  return {
    '--mio-bg': tokens.colors.bg,
    '--mio-surface': tokens.colors.surface,
    '--mio-surface-elevated': tokens.colors.surfaceElevated,
    '--mio-surface-muted': tokens.colors.surfaceMuted,
    '--mio-border': tokens.colors.border,
    '--mio-border-strong': tokens.colors.borderStrong,
    '--mio-text': tokens.colors.text,
    '--mio-text-secondary': tokens.colors.textSecondary,
    '--mio-text-muted': tokens.colors.textMuted,
    '--mio-ink': tokens.colors.ink ?? (isDark ? '#F0F2EF' : '#161816'),
    '--mio-ink-hover': tokens.colors.inkHover ?? (isDark ? '#DCE0DB' : '#2A2E2A'),
    '--mio-ink-foreground':
      tokens.colors.inkForeground ?? (isDark ? '#111312' : '#FFFFFF'),
    '--mio-accent': tokens.colors.accent,
    '--mio-accent-hover': tokens.colors.accentHover,
    '--mio-accent-soft': tokens.colors.accentSoft,
    '--mio-accent-foreground': tokens.colors.accentForeground,
    '--mio-success': tokens.colors.success,
    '--mio-warning': tokens.colors.warning,
    '--mio-danger': tokens.colors.danger,
    '--mio-radius-sm': tokens.radius.sm,
    '--mio-radius-md': tokens.radius.md,
    '--mio-radius-lg': tokens.radius.lg,
    '--mio-radius-xl': tokens.radius.xl,
    '--mio-radius-full': tokens.radius.full,
    '--mio-font-sans': tokens.typography.fontSans,
    '--mio-font-mono': tokens.typography.fontMono,
    '--mio-font-size-base': tokens.typography.baseSize,
    '--mio-text-sm': '13px',
    '--mio-text-body': '15px',
    '--mio-text-heading': '18px',
    '--mio-ease-out': 'cubic-bezier(0.23, 1, 0.32, 1)',
    '--mio-ease-in-out': 'cubic-bezier(0.77, 0, 0.175, 1)',
    '--mio-shadow-sm': tokens.shadow.sm,
    '--mio-shadow-md': tokens.shadow.md,
    '--mio-shadow-lg': tokens.shadow.lg,
  };
}

/**
 * Applies Mio design tokens and `data-mio-theme` attribute to a target root element
 * (defaults to `document.documentElement` in browsers).
 */
export function applyThemeTokens(
  tokens: MioDesignTokens,
  root?: HTMLElement | null,
): void {
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!target) return;

  target.setAttribute('data-mio-theme', tokens.mode);
  const vars = tokensToCssVars(tokens);
  const keys = Object.keys(vars);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === undefined) continue;
    const value = vars[key];
    if (value !== undefined) {
      target.style.setProperty(key, value);
    }
  }
}

export function getDefaultTokens(mode: MioThemeMode): MioDesignTokens {
  return mode === 'dark' ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS;
}

function formatCssVarsBlock(tokens: MioDesignTokens): string {
  const vars = tokensToCssVars(tokens);
  return Object.entries(vars)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join('\n');
}

/**
 * Generates the standalone unified Mio Space CSS stylesheet (`mio-space-theme.css`).
 */
export function generateThemeCss(
  light: MioDesignTokens = DEFAULT_LIGHT_TOKENS,
  dark: MioDesignTokens = DEFAULT_DARK_TOKENS,
): string {
  return `/* MioSpaceSDK Unified Design System — auto-generated from @mio/shared */

:root,
[data-mio-theme="light"] {
  color-scheme: light;
${formatCssVarsBlock(light)}
}

[data-mio-theme="dark"] {
  color-scheme: dark;
${formatCssVarsBlock(dark)}
}

@media (prefers-color-scheme: dark) {
  :root:not([data-mio-theme="light"]) {
    color-scheme: dark;
${formatCssVarsBlock(dark)
  .split('\n')
  .map((line) => `  ${line}`)
  .join('\n')}
  }
}

/* Base Reset & Typography */
*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: var(--mio-bg);
  color: var(--mio-text);
  font-family: var(--mio-font-sans);
  font-size: var(--mio-text-body, var(--mio-font-size-base));
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* Layout Helpers */
.mio-container {
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  padding: 24px 20px 40px;
}

.mio-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
  flex-wrap: wrap;
}

.mio-title {
  margin: 0;
  font-size: 1.375rem;
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.25;
  color: var(--mio-text);
}

.mio-heading {
  margin: 0;
  font-size: var(--mio-text-heading);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.35;
  color: var(--mio-text);
}

.mio-subtitle {
  margin: 4px 0 0;
  font-size: var(--mio-text-sm);
  color: var(--mio-text-muted);
  line-height: 1.45;
}

.mio-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mio-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.mio-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.mio-divider {
  height: 1px;
  border: 0;
  margin: 16px 0;
  background: var(--mio-border);
}

/* Card — restrained flat hairline surfaces */
.mio-card {
  background: var(--mio-surface);
  border: 1px solid var(--mio-border);
  border-radius: var(--mio-radius-lg);
  padding: 16px;
  box-shadow: none;
  transition: border-color 160ms var(--mio-ease-out), background-color 160ms var(--mio-ease-out);
}

.mio-card-elevated {
  background: var(--mio-surface-elevated);
  border-color: var(--mio-border);
  box-shadow: var(--mio-shadow-sm);
}

.mio-card-muted {
  background: var(--mio-surface-muted);
  border-color: transparent;
  box-shadow: none;
}

/* Hairline-Divided List (preferred alternative to card-in-card cages) */
.mio-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mio-list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 4px;
  transition: background-color 140ms var(--mio-ease-out), color 140ms var(--mio-ease-out);
}

.mio-list-row + .mio-list-row {
  border-top: 1px solid var(--mio-border);
}

.mio-list-row-interactive {
  cursor: pointer;
  padding: 12px 10px;
}

.mio-list-row-interactive:first-child {
  border-top-left-radius: var(--mio-radius-sm);
  border-top-right-radius: var(--mio-radius-sm);
}

.mio-list-row-interactive:last-child {
  border-bottom-left-radius: var(--mio-radius-sm);
  border-bottom-right-radius: var(--mio-radius-sm);
}

/* Segmented Control (connected mode/filter toggle) */
.mio-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--mio-radius-md);
  background: var(--mio-surface-muted);
  border: 1px solid var(--mio-border);
}

.mio-segmented-item,
.mio-segmented > button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 30px;
  padding: 4px 12px;
  border: 0;
  border-radius: calc(var(--mio-radius-md) - 3px);
  background: transparent;
  color: var(--mio-text-secondary);
  font-family: inherit;
  font-size: var(--mio-text-sm);
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: transform 140ms var(--mio-ease-out), background-color 140ms var(--mio-ease-out), color 140ms var(--mio-ease-out);
}

.mio-segmented-item:active:not(:disabled),
.mio-segmented > button:active:not(:disabled) {
  transform: scale(0.97);
}

.mio-segmented-item.is-active,
.mio-segmented-item[aria-pressed="true"],
.mio-segmented-item[aria-selected="true"],
.mio-segmented-item[data-active="true"],
.mio-segmented > button.is-active,
.mio-segmented > button[aria-pressed="true"],
.mio-segmented > button[aria-selected="true"],
.mio-segmented > button[data-active="true"] {
  background: var(--mio-surface);
  color: var(--mio-text);
  box-shadow: var(--mio-shadow-sm);
}

.mio-segmented-item:focus-visible,
.mio-segmented > button:focus-visible {
  outline: 2px solid var(--mio-accent);
  outline-offset: 1px;
}

/* Buttons */
.mio-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 38px;
  padding: 8px 14px;
  border-radius: var(--mio-radius-md);
  border: 1px solid var(--mio-border);
  background: var(--mio-surface);
  color: var(--mio-text);
  font-family: inherit;
  font-size: var(--mio-text-sm);
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: transform 140ms var(--mio-ease-out), background-color 140ms var(--mio-ease-out), border-color 140ms var(--mio-ease-out), color 140ms var(--mio-ease-out);
}

.mio-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.mio-btn:focus-visible {
  outline: 2px solid var(--mio-accent);
  outline-offset: 2px;
}

.mio-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Architectural ink primary button */
.mio-btn-primary {
  background: var(--mio-ink);
  border-color: var(--mio-ink);
  color: var(--mio-ink-foreground);
}

/* Mineral pine / jade emphasis button */
.mio-btn-accent {
  background: var(--mio-accent);
  border-color: var(--mio-accent);
  color: var(--mio-accent-foreground);
}

.mio-btn-soft {
  background: var(--mio-accent-soft);
  border-color: transparent;
  color: var(--mio-accent);
}

.mio-btn-danger {
  background: transparent;
  border-color: color-mix(in srgb, var(--mio-danger) 55%, transparent);
  color: var(--mio-danger);
}

.mio-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--mio-text-secondary);
}

.mio-btn-sm {
  min-height: 32px;
  padding: 5px 11px;
  font-size: var(--mio-text-sm);
  border-radius: var(--mio-radius-sm);
}

/* Inputs */
.mio-label {
  display: block;
  margin-bottom: 6px;
  font-size: var(--mio-text-sm);
  font-weight: 500;
  color: var(--mio-text-secondary);
}

.mio-input,
.mio-select,
.mio-textarea {
  width: 100%;
  min-height: 38px;
  padding: 8px 12px;
  border-radius: var(--mio-radius-md);
  border: 1px solid var(--mio-border);
  background: var(--mio-surface);
  color: var(--mio-text);
  font-family: inherit;
  font-size: var(--mio-text-body);
  line-height: 1.4;
  outline: none;
  transition: border-color 140ms var(--mio-ease-out), background-color 140ms var(--mio-ease-out), color 140ms var(--mio-ease-out);
}

.mio-textarea {
  min-height: 88px;
  resize: vertical;
}

.mio-input::placeholder,
.mio-textarea::placeholder {
  color: var(--mio-text-muted);
}

.mio-input:focus,
.mio-select:focus,
.mio-textarea:focus {
  border-color: var(--mio-accent);
  box-shadow: 0 0 0 3px var(--mio-accent-soft);
}

/* Badges — minimal functional labels (not loud neon capsules) */
.mio-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--mio-radius-sm);
  border: 1px solid var(--mio-border);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  letter-spacing: 0.01em;
  background: var(--mio-surface-muted);
  color: var(--mio-text-secondary);
  white-space: nowrap;
}

.mio-badge-accent {
  background: var(--mio-accent-soft);
  border-color: transparent;
  color: var(--mio-accent);
}

.mio-badge-success {
  background: color-mix(in srgb, var(--mio-success) 12%, transparent);
  border-color: transparent;
  color: var(--mio-success);
}

.mio-badge-warning {
  background: color-mix(in srgb, var(--mio-warning) 12%, transparent);
  border-color: transparent;
  color: var(--mio-warning);
}

.mio-badge-danger {
  background: color-mix(in srgb, var(--mio-danger) 12%, transparent);
  border-color: transparent;
  color: var(--mio-danger);
}

/* Table */
.mio-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--mio-border);
  border-radius: var(--mio-radius-md);
  background: var(--mio-surface);
}

.mio-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--mio-text-sm);
  font-variant-numeric: tabular-nums;
}

.mio-table th,
.mio-table td {
  padding: 10px 14px;
  text-align: left;
  border-bottom: 1px solid var(--mio-border);
}

.mio-table th.mio-num,
.mio-table td.mio-num {
  text-align: right;
}

.mio-table th {
  font-size: 12px;
  font-weight: 500;
  color: var(--mio-text-muted);
  background: var(--mio-bg);
  white-space: nowrap;
}

.mio-table tbody tr {
  transition: background-color 140ms var(--mio-ease-out);
}

.mio-table tr:last-child td {
  border-bottom: none;
}

/* Empty State */
.mio-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  padding: 36px 20px;
  color: var(--mio-text-muted);
  border: 1px dashed var(--mio-border-strong);
  border-radius: var(--mio-radius-lg);
  background: transparent;
}

/* Stat */
.mio-stat-label {
  font-size: var(--mio-text-sm);
  color: var(--mio-text-muted);
  font-weight: 500;
}

.mio-stat-value {
  font-size: 1.625rem;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--mio-text);
  margin-top: 4px;
  font-variant-numeric: tabular-nums;
}

/* Text & numeric utilities */
.mio-muted {
  color: var(--mio-text-muted);
}

.mio-mono {
  font-family: var(--mio-font-mono);
}

.mio-num {
  font-variant-numeric: tabular-nums;
}

/* Pointer-only hover states (prevents sticky hover on touch devices) */
@media (hover: hover) and (pointer: fine) {
  .mio-btn:hover:not(:disabled) {
    background: var(--mio-surface-muted);
    border-color: var(--mio-border-strong);
  }

  .mio-btn-primary:hover:not(:disabled) {
    background: var(--mio-ink-hover);
    border-color: var(--mio-ink-hover);
  }

  .mio-btn-accent:hover:not(:disabled) {
    background: var(--mio-accent-hover);
    border-color: var(--mio-accent-hover);
  }

  .mio-btn-soft:hover:not(:disabled) {
    background: color-mix(in srgb, var(--mio-accent) 14%, transparent);
    border-color: transparent;
  }

  .mio-btn-danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--mio-danger) 10%, transparent);
    border-color: var(--mio-danger);
  }

  .mio-btn-ghost:hover:not(:disabled) {
    background: var(--mio-surface-muted);
    border-color: transparent;
    color: var(--mio-text);
  }

  .mio-segmented-item:hover:not(:disabled):not(.is-active):not([aria-pressed="true"]):not([aria-selected="true"]):not([data-active="true"]),
  .mio-segmented > button:hover:not(:disabled):not(.is-active):not([aria-pressed="true"]):not([aria-selected="true"]):not([data-active="true"]) {
    color: var(--mio-text);
  }

  .mio-list-row-interactive:hover {
    background: var(--mio-surface-muted);
  }

  .mio-table tbody tr:hover {
    background: var(--mio-surface-muted);
  }
}

/* Reduced Motion — remove transform motion while keeping opacity/color feedback */
@media (prefers-reduced-motion: reduce) {
  .mio-card,
  .mio-list-row,
  .mio-table tbody tr,
  .mio-input,
  .mio-select,
  .mio-textarea {
    transition: background-color 140ms var(--mio-ease-out), border-color 140ms var(--mio-ease-out), color 140ms var(--mio-ease-out), opacity 140ms var(--mio-ease-out);
  }

  .mio-btn,
  .mio-segmented-item,
  .mio-segmented > button {
    transition: background-color 140ms var(--mio-ease-out), border-color 140ms var(--mio-ease-out), color 140ms var(--mio-ease-out), opacity 140ms var(--mio-ease-out);
  }

  .mio-btn:active:not(:disabled),
  .mio-segmented-item:active:not(:disabled),
  .mio-segmented > button:active:not(:disabled) {
    transform: none;
  }
}

/* Responsive */
@media (max-width: 640px) {
  .mio-container {
    padding: 16px 14px 32px;
  }

  .mio-btn {
    min-height: 44px;
  }

  .mio-segmented-item,
  .mio-segmented > button {
    min-height: 36px;
  }

  .mio-input,
  .mio-select {
    min-height: 44px;
  }

  .mio-card {
    padding: 14px;
    border-radius: var(--mio-radius-md);
  }
}
`;
}
