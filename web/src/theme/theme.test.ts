import { describe, expect, it } from 'vitest';
import { THEMES, applyTheme, parseTheme } from './theme';

function fakeRoot() {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
  } as unknown as HTMLElement & { attrs: Map<string, string> };
}

describe('theme', () => {
  it('offers System, Light and Dark, with System as the default', () => {
    expect(THEMES).toEqual(['system', 'light', 'dark']);
    expect(parseTheme(null)).toBe('system');
    expect(parseTheme('sepia')).toBe('system');
    expect(parseTheme('dark')).toBe('dark');
  });
  it('System leaves the choice to the operating system (no data-theme)', () => {
    const root = fakeRoot();
    applyTheme('dark', root);
    expect(root.attrs.get('data-theme')).toBe('dark');
    applyTheme('light', root);
    expect(root.attrs.get('data-theme')).toBe('light');
    applyTheme('system', root);
    expect(root.attrs.has('data-theme')).toBe(false);
  });
});
