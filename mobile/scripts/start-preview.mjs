import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import qrCode from 'qrcode-terminal';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const expoCli = require.resolve('expo/bin/cli');
const args = process.argv.slice(2);
const developmentClient = args.includes('--dev-client');
if (developmentClient && args.includes('--go')) throw new Error('Choose either Expo Go or the native development client.');
const portIndex = args.indexOf('--port');
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 8081;
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a valid preview port.');
const addresses = Object.values(networkInterfaces()).flat().filter(address => address?.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.'));
const host = process.env.REACT_NATIVE_PACKAGER_HOSTNAME || addresses[0]?.address;

console.log('Network-drive preview: file watching is disabled. Restart this command after code changes.');
if (host) {
  const url = developmentClient
    ? `stickmanhandyman://expo-development-client/?url=${encodeURIComponent(`http://${host}:${port}`)}`
    : `exp://${host}:${port}`;
  console.log(`iPhone preview: ${url}`);
  qrCode.generate(url, { small: true });
}
const forwardedArgs = portIndex < 0 ? args : args.filter((value, index) => index !== portIndex && index !== portIndex + 1);
const child = spawn(process.execPath, [expoCli, 'start', ...(developmentClient ? [] : ['--go']), '--lan', '--port', String(port), ...forwardedArgs], {
  cwd: root,
  env: { ...process.env, ...(host ? { REACT_NATIVE_PACKAGER_HOSTNAME: host } : {}), CI: '1' },
  stdio: 'inherit',
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));