import { DEV_PORT, DEV_URL, inspectDevPort, readPidRecord } from '../src/lib/dev-env/devServerProcess.ts';

const cwd = process.cwd();
const inspection = await inspectDevPort(cwd, DEV_PORT);
const recorded = readPidRecord(cwd);

const payload = {
  url: DEV_URL,
  port: DEV_PORT,
  kind: inspection.kind,
  pids: inspection.pids,
  recordedPid: recorded?.pid ?? null,
  httpLooksLikeTcErp: inspection.httpLooksLikeTcErp,
};

console.log(JSON.stringify(payload, null, 2));
if (inspection.kind === 'tc-erp') {
  console.log(`TC-ERP en ejecución: ${DEV_URL}  PID ${inspection.pids[0]}`);
} else if (inspection.kind === 'foreign') {
  console.log(`Puerto ${DEV_PORT} ocupado por otra aplicación. PID ${inspection.pids[0]}`);
} else {
  console.log(`Puerto ${DEV_PORT} libre.`);
}
