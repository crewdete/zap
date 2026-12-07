import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/publicUrl', async (orig) => ({
  ...(await orig<typeof import('../lib/publicUrl')>()),
  isDesktopApp: () => false,
}));

import { deepLinkPath } from './deepLink';
import { shouldOfferDesktop } from './DesktopDownload';
import { recoveryRedirectUrl } from '../lib/publicUrl';

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

describe('desktop deep links', () => {
  it('maps zappro:// links to the app screens, keeping the query', () => {
    expect(deepLinkPath('zappro://reset-password?token_hash=ab12&type=recovery')).toBe(
      '/reset-password?token_hash=ab12&type=recovery',
    );
    expect(deepLinkPath('zappro:///reset-password?type=invite&token_hash=x')).toBe(
      '/reset-password?type=invite&token_hash=x',
    );
    expect(deepLinkPath('zappro://login')).toBe('/login');
    expect(deepLinkPath('zappro://admin/occurrences/123')).toBe('/admin/occurrences/123');
    expect(deepLinkPath('zappro://app#frag')).toBe('/app');
  });
  it('ignores other schemes, unknown screens, credentials and traversal', () => {
    for (const bad of [
      'https://evil.example/reset-password',
      'zappro://q/AAAA',
      'zappro://evil.example/x',
      'zappro://user:pw@login',
      'javascript:alert(1)',
      'not a url',
    ])
      expect(deepLinkPath(bad), bad).toBeNull();
    // Dot segments are resolved by the URL parser: the result stays inside the app.
    expect(deepLinkPath('zappro://admin/../../etc')).toBe('/admin/etc');
  });
});

describe('desktop download entry', () => {
  it('only with an https installer URL, on Windows desktop browsers, outside the app', () => {
    const url = 'https://downloads.example/ZapProConnect_1.0.0_x64-setup.exe';
    expect(shouldOfferDesktop(url, WIN, false)).toBe(true);
    expect(shouldOfferDesktop('', WIN, false)).toBe(false);
    expect(shouldOfferDesktop('http://insecure.example/x.exe', WIN, false)).toBe(false);
    expect(shouldOfferDesktop(url, WIN, true)).toBe(false);
    expect(shouldOfferDesktop(url, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', false)).toBe(
      false,
    );
    expect(
      shouldOfferDesktop(url, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', false),
    ).toBe(false);
    expect(
      shouldOfferDesktop(
        url,
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile',
        false,
      ),
    ).toBe(false);
  });
});

describe('recovery redirect', () => {
  it('opens the desktop app via its scheme only inside the app', () => {
    expect(recoveryRedirectUrl(true)).toBe('zappro://reset-password');
  });
});
