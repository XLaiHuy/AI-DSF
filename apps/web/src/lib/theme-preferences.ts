export const themeKey = 'fincopilot.theme'
export const motionKey = 'fincopilot.motion'
export const darkPreference = '(prefers-color-scheme: dark)'
export const motionPreference = '(prefers-reduced-motion: reduce)'

export const themeBootScript = `(() => {
  const root = document.documentElement;
  let theme, motion;
  try {
    theme = localStorage.getItem('${themeKey}');
    motion = localStorage.getItem('${motionKey}');
  } catch {}
  root.dataset.theme = theme === 'light' || theme === 'dark'
    ? theme : matchMedia('${darkPreference}').matches ? 'dark' : 'light';
  if (motion === 'off' || matchMedia('${motionPreference}').matches) root.dataset.motion = 'off';
})()`
