import { describe, expect, it } from 'vitest';
import {
  classifyPortOwner,
  commandLineLooksLikeTcErp,
  parseNetstatListenPids,
  shouldSpawnDetachedDevProcess,
} from './devServerProcess';

const ROOT = 'C:\\Users\\Usuario01\\TC-ERP';

describe('devServerProcess', () => {
  it('parsea PIDs en LISTENING del puerto 3000', () => {
    const sample = `
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       217780
  TCP    [::]:3000              [::]:0                 LISTENING       217780
  TCP    127.0.0.1:3000         127.0.0.1:54321        TIME_WAIT       0
  TCP    0.0.0.0:3001           0.0.0.0:0              LISTENING       111
`;
    expect(parseNetstatListenPids(sample, 3000)).toEqual([217780]);
  });

  it('reconoce la línea de comando de Next de este repo', () => {
    expect(
      commandLineLooksLikeTcErp(
        '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\Usuario01\\TC-ERP\\node_modules\\next\\dist\\server\\lib\\start-server.js',
        ROOT,
      ),
    ).toBe(true);
    expect(commandLineLooksLikeTcErp('C:\\OtherApp\\server.exe', ROOT)).toBe(false);
  });

  it('no clasifica como TC-ERP un listener ajeno', () => {
    expect(
      classifyPortOwner({
        pids: [99],
        commandLines: { 99: 'C:\\Tools\\other-server.exe' },
        repoRoot: ROOT,
        httpLooksLikeTcErp: false,
      }),
    ).toBe('foreign');
  });

  it('usa spawn detached solo en Unix', () => {
    if (process.platform === 'win32') {
      expect(shouldSpawnDetachedDevProcess()).toBe(false);
    } else {
      expect(shouldSpawnDetachedDevProcess()).toBe(true);
    }
  });

  it('clasifica TC-ERP por HTTP o PID registrado', () => {
    expect(
      classifyPortOwner({
        pids: [217780],
        commandLines: {},
        repoRoot: ROOT,
        httpLooksLikeTcErp: true,
      }),
    ).toBe('tc-erp');
    expect(
      classifyPortOwner({
        pids: [217780],
        commandLines: {},
        repoRoot: ROOT,
        httpLooksLikeTcErp: false,
        recordedPid: 217780,
      }),
    ).toBe('tc-erp');
  });
});
