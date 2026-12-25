/**
 * Generates standalone zero-import browser assets from compiled @mio/space-sdk output:
 * - dist/mio-space-theme.css
 * - dist/mio-space-sdk.browser.js (self-contained IIFE attaching window.MioSpace)
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  SPACE_RPC_CHANNEL,
  SPACE_SDK_VERSION,
} from '@mio/shared';
import { generateThemeCss } from '../dist/theme.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');

function stripModuleSyntax(code) {
  return code
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|class|async\s+function)\b)/gm, '')
    .replace(/^export\s*\{[^}]*\};?\s*$/gm, '')
    .replace(/\/\/# sourceMappingURL=.*$/gm, '')
    .trim();
}

async function main() {
  // 1. Write unified Mio Space CSS theme stylesheet
  const themeCss = generateThemeCss(DEFAULT_LIGHT_TOKENS, DEFAULT_DARK_TOKENS);
  await writeFile(path.join(distDir, 'mio-space-theme.css'), themeCss, 'utf8');

  // 2. Build self-contained IIFE browser bundle from compiled theme.js + client.js
  const [themeJsRaw, clientJsRaw] = await Promise.all([
    readFile(path.join(distDir, 'theme.js'), 'utf8'),
    readFile(path.join(distDir, 'client.js'), 'utf8'),
  ]);

  const themeBody = stripModuleSyntax(themeJsRaw);
  const clientBody = stripModuleSyntax(clientJsRaw);

  const bundle = `/* MioSpaceSDK Browser Bundle v${SPACE_SDK_VERSION} — self-contained, zero imports */
(function (globalScope) {
  'use strict';

  var DEFAULT_LIGHT_TOKENS = ${JSON.stringify(DEFAULT_LIGHT_TOKENS)};
  var DEFAULT_DARK_TOKENS = ${JSON.stringify(DEFAULT_DARK_TOKENS)};
  var SPACE_RPC_CHANNEL = ${JSON.stringify(SPACE_RPC_CHANNEL)};
  var SPACE_SDK_VERSION = ${JSON.stringify(SPACE_SDK_VERSION)};

  // --- theme ---
${themeBody}

  // --- client ---
${clientBody}

  var api = {
    version: SPACE_SDK_VERSION,
    channel: SPACE_RPC_CHANNEL,
    DEFAULT_LIGHT_TOKENS: DEFAULT_LIGHT_TOKENS,
    DEFAULT_DARK_TOKENS: DEFAULT_DARK_TOKENS,
    MioSpaceRpcError: MioSpaceRpcError,
    createMioSpaceClient: createMioSpaceClient,
    tokensToCssVars: tokensToCssVars,
    applyThemeTokens: applyThemeTokens,
    getDefaultTokens: getDefaultTokens,
    generateThemeCss: generateThemeCss,
  };

  if (typeof globalScope !== 'undefined' && globalScope) {
    globalScope.MioSpaceSDK = api;
    if (!globalScope.MioSpace) {
      globalScope.MioSpace = createMioSpaceClient();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
`;

  await writeFile(
    path.join(distDir, 'mio-space-sdk.browser.js'),
    bundle,
    'utf8',
  );

  console.log(
    'Generated dist/mio-space-theme.css and dist/mio-space-sdk.browser.js',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
