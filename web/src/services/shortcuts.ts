const appleKeyboard = typeof navigator !== 'undefined' && /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform);

export function shortcutLabel(label: string): string {
  return appleKeyboard ? label.replace(/Ctrl\+Shift\+/g, '⇧⌘').replace(/Ctrl\+/g, '⌘') : label;
}
