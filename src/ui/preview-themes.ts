// The colours Orca gives a panel in its own light and dark themes, and in one custom theme.
const THEMES: Record<string, { dark: boolean; colours: Record<string, string> }> = {
  light: {
    dark: false,
    colours: { background: '#ffffff', foreground: '#0a0a0a', popover: '#ffffff', 'popover-foreground': '#0a0a0a', primary: '#171717', 'primary-foreground': '#fafafa', 'muted-foreground': '#696969', border: '#e5e5e5', input: '#e5e5e5', ring: '#a1a1a1' }
  },
  dark: {
    dark: true,
    colours: { background: '#0a0a0a', foreground: '#f0f0f0', popover: '#171717', 'popover-foreground': '#f0f0f0', primary: '#e5e5e5', 'primary-foreground': '#171717', 'muted-foreground': '#acacac', border: 'rgb(255 255 255 / 0.07)', input: 'rgb(255 255 255 / 0.15)', ring: '#737373' }
  },
  dusk: {
    dark: true,
    colours: { background: '#262733', foreground: '#f4f4f6', popover: '#2c2d3b', 'popover-foreground': '#f4f4f6', primary: '#b28cff', 'primary-foreground': '#1a1626', 'muted-foreground': '#a6a8c2', border: '#3a3b4a', input: '#454658', ring: '#7a7d96' }
  }
}

/** Paints the preview page as Orca would. */
export function applyTheme(name: string): void {
  const theme = THEMES[name] ?? THEMES.dark!
  document.documentElement.classList.add(theme.dark ? 'dark' : 'light')
  for (const [token, value] of Object.entries(theme.colours)) document.documentElement.style.setProperty(`--orca-${token}`, value)
}
