'use strict';

const dgram = require('dgram');
const os = require('os');
const { getLanAddresses } = require('./stats');

const DISCOVERY_PORT = 8421;
const MAGIC_QUERY = 'STREAM_DECK_DISCOVER';

class DiscoveryResponder {
  constructor({ httpPort = 8420 } = {}) {
    this.httpPort = httpPort;
    this.socket = null;
    this.active = false;
  }

  start(actualPort) {
    if (actualPort) this.httpPort = actualPort;
    if (this.socket) return;

    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.socket = sock;

      sock.on('error', () => {
        // Non-fatal: e.g. port 8421 already bound by another instance
        this.active = false;
      });

      sock.on('message', (msg, rinfo) => {
        const text = msg.toString('utf8').trim();
        if (text === MAGIC_QUERY) {
          const payload = this._buildPayload();
          const buf = Buffer.from(JSON.stringify(payload), 'utf8');
          sock.send(buf, 0, buf.length, rinfo.port, rinfo.address, () => {});
        }
      });

      sock.bind(DISCOVERY_PORT, '0.0.0.0', () => {
        this.active = true;
        try {
          sock.setBroadcast(true);
        } catch (_) {}
      });
    } catch (_) {
      this.active = false;
    }
  }

  _buildPayload() {
    const lan = getLanAddresses(this.httpPort);
    return {
      service: 'stream-deck',
      hostname: os.hostname(),
      port: this.httpPort,
      primaryUrl: lan.length ? lan[0].url : `http://127.0.0.1:${this.httpPort}`,
      urls: lan.map((l) => l.url),
    };
  }

  stop() {
    if (this.socket) {
      try {
        this.socket.close();
      } catch (_) {}
      this.socket = null;
      this.active = false;
    }
  }
}

module.exports = { DiscoveryResponder, DISCOVERY_PORT, MAGIC_QUERY };
