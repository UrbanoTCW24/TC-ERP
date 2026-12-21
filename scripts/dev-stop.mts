/**
 * Detiene solo la instancia TC-ERP en :3000. No cierra procesos ajenos.
 */
import { stopTcErpDevServer } from '../src/lib/dev-env/devServerProcess.ts';

const result = await stopTcErpDevServer(process.cwd());
if (result.ok) {
  console.log(result.message);
} else {
  console.error(result.message);
}
process.exit(result.code);
