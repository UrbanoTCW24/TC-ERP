/**
 * Reinicia solo la instancia TC-ERP. No cierra procesos ajenos al puerto 3000.
 */
import { stopTcErpDevServer } from '../src/lib/dev-env/devServerProcess.ts';
import { startDevServer } from './dev.mts';

const stopped = await stopTcErpDevServer(process.cwd());
if (!stopped.ok) {
  console.error(stopped.message);
  process.exit(stopped.code);
}
console.log(stopped.message);
await startDevServer();
