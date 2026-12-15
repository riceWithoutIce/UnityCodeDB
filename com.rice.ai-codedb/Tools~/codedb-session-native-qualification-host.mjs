// Fixed qualification executable entry. Import is inert; no ambient addon input.
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { encode, validateTrustedConsoleReceipt } from './codedb-console-qualification.mjs';

export function runNativeQualificationHost({ args, qualify, write }) {
  if (!Array.isArray(args) || args.length !== 0 || typeof qualify !== 'function' || typeof write !== 'function')
    throw TypeError('Fixed no-argument qualification only.');
  const receipt = validateTrustedConsoleReceipt(qualify());
  const bytes = Buffer.from(JSON.stringify(encode(receipt)) + '\n');
  if (bytes.length > 262144) throw Error('Qualification output exceeds capacity.');
  write(bytes);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 2) throw Error('Unexpected host arguments.');
    const addon = createRequire(import.meta.url)(fileURLToPath(new URL('../native/codedb-companion-qualification.node', import.meta.url)));
    if (!addon || Reflect.ownKeys(addon).length !== 1 || typeof addon.qualifyFixedConsoleFile !== 'function') throw Error('Invalid fixed qualifier.');
    runNativeQualificationHost({ args: [], qualify: addon.qualifyFixedConsoleFile, write: bytes => process.stdout.write(bytes) });
  } catch { process.exitCode = 1; }
}
