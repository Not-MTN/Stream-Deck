'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

function findCloudflared() {
  const candidates = [
    path.join(ROOT_DIR, 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

class TunnelManager {
  constructor() {
    this.proc = null;
    this.active = false;
    this.url = '';
    this.provider = '';
    this.lastError = '';
  }

  getStatus() {
    return {
      active: this.active && Boolean(this.url),
      connecting: Boolean(this.proc) && !this.url,
      url: this.url,
      provider: this.provider,
      error: this.lastError,
    };
  }

  start(port = 8420) {
    if (this.proc && this.url) {
      return Promise.resolve({ ok: true, ...this.getStatus() });
    }
    this.stop();
    this.lastError = '';

    const cfBin = findCloudflared();
    const useCloudflared = Boolean(cfBin);
    const bin = useCloudflared ? cfBin : 'ssh';
    const args = useCloudflared
      ? ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]
      : [
          '-T',
          '-o', 'StrictHostKeyChecking=no',
          '-o', 'UserKnownHostsFile=/dev/null',
          '-o', 'ExitOnForwardFailure=yes',
          '-o', 'ServerAliveInterval=30',
          '-o', 'ConnectTimeout=10',
          '-R', `80:127.0.0.1:${port}`,
          'nokey@localhost.run',
        ];
    this.provider = useCloudflared ? 'cloudflared' : 'localhost.run (SSH)';

    return new Promise((resolve) => {
      let settled = false;
      const done = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };

      try {
        const proc = spawn(bin, args, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        this.proc = proc;

        const onData = (chunk) => {
          const text = chunk.toString('utf8');
          const m = text.match(/https:\/\/[a-z0-9-]+\.(?:trycloudflare\.com|lhr\.life|localhost\.run)/i);
          if (m && !this.url) {
            this.url = m[0];
            this.active = true;
            this.lastError = '';
            done({ ok: true, ...this.getStatus() });
          }
        };

        proc.stdout.on('data', onData);
        proc.stderr.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          onData(chunk);
          if (/permission denied|connection refused|timed out|could not resolve/i.test(text)) {
            this.lastError = text.trim().split(/\r?\n/)[0];
          }
        });

        proc.on('error', (err) => {
          this.proc = null;
          this.active = false;
          this.lastError = `Tunnel tool (${bin}) unavailable: ${err.message}`;
          done({ ok: false, error: this.lastError, ...this.getStatus() });
        });

        proc.on('exit', (code) => {
          const wasUrl = this.url;
          this.proc = null;
          this.active = false;
          this.url = '';
          if (!wasUrl) {
            this.lastError = this.lastError || `Tunnel exited (code ${code})`;
            done({ ok: false, error: this.lastError, ...this.getStatus() });
          }
        });

        setTimeout(() => {
          if (!settled) {
            this.lastError = 'Timed out waiting for tunnel URL. Check internet connection or try PC Mobile Hotspot.';
            this.stop();
            done({ ok: false, error: this.lastError, ...this.getStatus() });
          }
        }, 12000);
      } catch (err) {
        this.lastError = err.message;
        done({ ok: false, error: err.message, ...this.getStatus() });
      }
    });
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch (_) {}
      this.proc = null;
    }
    this.active = false;
    this.url = '';
  }
}

module.exports = { TunnelManager };
