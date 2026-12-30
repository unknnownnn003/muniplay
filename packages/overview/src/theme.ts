/** Colours and type of an embed. Lanes and notes keep their own colours, because the note art is baked onto them. */
export interface OverviewTheme {
  /** Buttons that are on, focus rings and links. */
  readonly accent?: string;
  /** Behind the chart, also in exported pictures. */
  readonly background?: string;
  /** Bars and the heading of exported pictures. */
  readonly surface?: string;
  /** Buttons, menus and cards. */
  readonly raised?: string;
  readonly hover?: string;
  readonly line?: string;
  readonly text?: string;
  readonly textMuted?: string;
  readonly textFaint?: string;
  readonly fontFamily?: string;
  /** Corner radius of buttons in CSS pixels. Cards use a little more. */
  readonly radius?: number;
  /** Sets the look of menus and scroll bars. */
  readonly colorScheme?: 'dark' | 'light';
}

/** What the canvas needs of a theme. */
export interface OverviewPalette {
  readonly page: string;
  readonly surface: string;
  readonly rule: string;
  readonly text: string;
  readonly textMuted: string;
  readonly textFaint: string;
}

export const DEFAULT_PALETTE: OverviewPalette = {
  page: '#0b0f17', surface: '#121824', rule: '#475368', text: '#eef2f9', textMuted: '#a4b1c6', textFaint: '#6d7c94',
};

let probe: CanvasRenderingContext2D | null | undefined;

/** The same colour at another opacity. `color-mix` is too new for the browsers an embed has to run in. */
export function withAlpha(color: string, alpha: number): string {
  probe ??= document.createElement('canvas').getContext('2d');
  if (!probe) return color;
  probe.fillStyle = '#000';
  probe.fillStyle = color;
  const channels = /^#(..)(..)(..)$/.exec(String(probe.fillStyle));
  return channels ? `rgba(${channels.slice(1).map((part) => Number.parseInt(part, 16)).join(', ')}, ${alpha})` : color;
}

export function themePalette(theme: OverviewTheme | undefined): OverviewPalette {
  if (!theme) return DEFAULT_PALETTE;
  const { background, surface, line, text, textMuted, textFaint } = theme;
  return {
    page: background ?? DEFAULT_PALETTE.page,
    surface: surface ?? DEFAULT_PALETTE.surface,
    rule: line ?? DEFAULT_PALETTE.rule,
    text: text ?? DEFAULT_PALETTE.text,
    textMuted: textMuted ?? DEFAULT_PALETTE.textMuted,
    textFaint: textFaint ?? DEFAULT_PALETTE.textFaint,
  };
}

/** The style variables of `theme.css` that a theme replaces. */
export function themeVariables(theme: OverviewTheme): Record<string, string | null> {
  const { accent, radius, line } = theme;
  const px = (value: number) => `${value}px`;
  return {
    '--studio-accent': accent ?? null,
    '--studio-accent-dim': accent ? withAlpha(accent, 0.15) : null,
    '--studio-accent-border': accent ? withAlpha(accent, 0.42) : null,
    '--hairline-focus': accent ? withAlpha(accent, 0.6) : null,
    '--stage-abyss': theme.background ?? null,
    '--rail-slate': theme.surface ?? null,
    '--deck-elevated': theme.raised ?? null,
    '--deck-hover': theme.hover ?? null,
    '--inset-well': theme.background ?? null,
    '--drawer-backdrop': theme.background ? withAlpha(theme.background, 0.88) : null,
    '--hairline': line ? withAlpha(line, 0.5) : null,
    '--hairline-strong': line ?? null,
    '--ink-primary': theme.text ?? null,
    '--ink-secondary': theme.textMuted ?? null,
    '--ink-tertiary': theme.textFaint ?? null,
    '--font-ui': theme.fontFamily ?? null,
    '--radius-xs': radius === undefined ? null : px(Math.min(radius, 4)),
    '--radius-sm': radius === undefined ? null : px(radius),
    '--radius-md': radius === undefined ? null : px(Math.round(radius * 1.6)),
    '--radius-lg': radius === undefined ? null : px(Math.round(radius * 2.2)),
    'color-scheme': theme.colorScheme ?? null,
  };
}

export function applyTheme(element: HTMLElement, theme: OverviewTheme | undefined): void {
  for (const [name, value] of Object.entries(themeVariables(theme ?? {}))) {
    if (value === null) element.style.removeProperty(name);
    else element.style.setProperty(name, value);
  }
}
