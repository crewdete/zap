/// <reference types="vitest/config" />
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { publicUrlDefaults } from './src/config/officialUrl';

// Port 3000 matches supabase/config.jsonc (site_url and recovery redirect URLs).
// Demo mode (docs/DEMO_ENVIRONMENT.md) is decided at BUILD time and replaced by a literal, so a
// normal build contains no demo page, demo accounts or role buttons at all.

/**
 * Release identification (docs/RELEASES.md): version from package.json, release id = git
 * commit (Vercel / GitHub Actions provide it; local builds ask git), environment from
 * VITE_APP_ENV, else Vercel's VERCEL_ENV, else the Vite mode.
 */
function releaseInfo(mode: string, env: Record<string, string>) {
  const version = (
    JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
      version: string;
    }
  ).version;
  let commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || '';
  if (!commit) {
    try {
      commit = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim();
    } catch {
      commit = 'unknown';
    }
  }
  const environment = env.VITE_APP_ENV || process.env.VERCEL_ENV || mode;
  return { version, release: `${version}+${commit.slice(0, 12)}`, commit, environment };
}

function versionFile(info: ReturnType<typeof releaseInfo>): Plugin {
  return {
    name: 'zpc-version-json',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify({ ...info, builtAt: new Date().toISOString() }, null, 2)}\n`,
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const info = releaseInfo(mode, env);
  return {
    define: {
      // Official public URL for production builds only (docs/DEPLOYMENT.md § 2).
      ...publicUrlDefaults(process.env.VERCEL_ENV, mode, env),
      __DEMO_BUILD__: JSON.stringify(env.VITE_DEMO_MODE === 'true'),
      __APP_VERSION__: JSON.stringify(info.version),
      __APP_RELEASE__: JSON.stringify(info.release),
      __APP_ENV__: JSON.stringify(info.environment),
    },
    plugins: [react(), versionFile(info)],
    server: { host: '127.0.0.1', port: 3000, strictPort: true },
    preview: { host: '127.0.0.1', port: 3000, strictPort: true },
    build: { sourcemap: false },
    test: {
      include: ['src/**/*.test.ts'],
      environment: 'node',
    },
  };
});
