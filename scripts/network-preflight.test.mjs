import { describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { isPrivateIpv4, candidates, parseArgs, createProbe } from './network-preflight.mjs';

const interfaces = {
  wlan: [{ address: '192.168.43.20', family: 'IPv4', internal: false }],
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  public: [{ address: '8.8.8.8', family: 'IPv4', internal: false }],
};

describe('F-29 temporary peer probe', () => {
  it('selects only assigned RFC1918 IPv4 addresses', () => {
    expect(candidates(interfaces)).toEqual([{ name: 'wlan', address: '192.168.43.20' }]);
    expect(isPrivateIpv4('172.31.1.1')).toBe(true);
    for (const addr of ['172.32.1.1', '0.0.0.0', '127.0.0.1', '8.8.8.8', '::1', '192.168.1.999']) {
      expect(isPrivateIpv4(addr)).toBe(false);
      expect(() => parseArgs(['--bind', addr], interfaces)).toThrow();
    }
    expect(() => parseArgs(['--bind', '10.1.2.3'], interfaces)).toThrow();
    expect(parseArgs(['--bind', '192.168.43.20', '--seconds', '30'], interfaces))
      .toEqual({ address: '192.168.43.20', seconds: 30 });
    expect(() => parseArgs(['--bind', '192.168.43.20', '--seconds', '601'], interfaces)).toThrow();
    expect(parseArgs(['--list'], interfaces)).toEqual({ list: true });
  });

  it('serves only the probe and never treats loopback or forwarded headers as remote evidence', async () => {
    const { server, peerCount } = createProbe({ token: 'test', localAddresses: ['127.0.0.1'] });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = server.address().port;
      const get = (path, method = 'GET') => new Promise((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, path, method,
          headers: { 'X-Forwarded-For': '192.168.43.42' } }, (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { body += chunk; });
          res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.end();
      });
      expect(await get('/probe/test')).toMatchObject({ status: 200, body: expect.stringContaining('local probe') });
      expect((await get('/probe/test?x=1')).status).toBe(404);
      expect((await get('/dashboard')).status).toBe(404);
      expect((await get('/probe/test', 'POST')).status).toBe(404);
      expect(peerCount()).toBe(0);
    } finally {
      await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    }
  });
});
