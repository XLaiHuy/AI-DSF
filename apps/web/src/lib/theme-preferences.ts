export const themeKey = 'fincopilot.theme'
export const motionKey = 'fincopilot.motion'
export const darkPreference = '(prefers-color-scheme: dark)'
export const motionPreference = '(prefers-reduced-motion: reduce)'
export const lightThemeColor = '#FAF9F6'
export const darkThemeColor = '#111214'
const themeColorSelector = 'meta[name="theme-color"][data-fincopilot-theme-color="true"]'

export function syncThemeColor(theme: 'light' | 'dark') {
  document.querySelector<HTMLMetaElement>(themeColorSelector)?.setAttribute('content', theme === 'dark' ? darkThemeColor : lightThemeColor)
}

export const themeBootScript = `(() => {
  const root = document.documentElement;
  let theme, motion;
  try {
    theme = localStorage.getItem('${themeKey}');
    motion = localStorage.getItem('${motionKey}');
  } catch {}
  root.dataset.theme = theme === 'light' || theme === 'dark'
    ? theme : matchMedia('${darkPreference}').matches ? 'dark' : 'light';
  document.querySelector('${themeColorSelector}')?.setAttribute('content',
    root.dataset.theme === 'dark' ? '${darkThemeColor}' : '${lightThemeColor}');
  if (motion === 'off' || matchMedia('${motionPreference}').matches) root.dataset.motion = 'off';
})()`
