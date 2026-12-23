import { describe, expect, it } from 'vitest';
import { withAutoPrintScript } from './printOntRunReport';

describe('withAutoPrintScript', () => {
  it('inyecta script antes de </body>', () => {
    const out = withAutoPrintScript('<html><body><p>x</p></body></html>');
    expect(out).toContain('window.print');
    expect(out.indexOf('window.print')).toBeLessThan(out.indexOf('</body>'));
  });

  it('no duplica si ya hay window.print', () => {
    const html = '<body><script>window.print();</script></body>';
    expect(withAutoPrintScript(html)).toBe(html);
  });
});