'use strict';

const crypto = require('crypto');
const EventEmitter = require('events');
const net = require('net');
const tls = require('tls');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, payloadBuffer, masked) {
  const payload = Buffer.isBuffer(payloadBuffer)
    ? payloadBuffer
    : Buffer.from(String(payloadBuffer || ''), 'utf8');
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len < 65536) headerLen = 4;
  else if (len >= 65536) headerLen = 10;

  const maskLen = masked ? 4 : 0;
  const frame = Buffer.allocUnsafe(headerLen + maskLen + len);
  frame[0] = 0x80 | (opcode & 0x0f);

  const maskBit = masked ? 0x80 : 0x00;
  if (len < 126) {
    frame[1] = maskBit | len;
  } else if (len < 65536) {
    frame[1] = maskBit | 126;
    frame.writeUInt16BE(len, 2);
  } else {
    frame[1] = maskBit | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
  }

  let offset = headerLen;
  if (masked) {
    const maskKey = crypto.randomBytes(4);
    maskKey.copy(frame, offset);
    offset += 4;
    for (let i = 0; i < len; i++) {
      frame[offset + i] = payload[i] ^ maskKey[i & 3];
    }
  } else {
    payload.copy(frame, offset);
  }
  return frame;
}

function parseFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      const bigLen = buffer.readBigUInt64BE(cursor);
      if (bigLen > BigInt(16 * 1024 * 1024)) {
        throw new Error('WebSocket payload too large');
      }
      payloadLen = Number(bigLen);
      cursor += 8;
    }

    const maskSize = masked ? 4 : 0;
    if (cursor + maskSize + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
    }

    const data = Buffer.allocUnsafe(payloadLen);
    buffer.copy(data, 0, cursor, cursor + payloadLen);
    if (masked && maskKey) {
      for (let i = 0; i < payloadLen; i++) {
        data[i] ^= maskKey[i & 3];
      }
    }

    frames.push({ fin, opcode, data });
    offset = cursor + payloadLen;
  }

  return { frames, remaining: buffer.subarray(offset) };
}

class WSConnection extends EventEmitter {
  constructor(socket, req) {
    super();
    this.id = crypto.randomBytes(6).toString('hex');
    this.socket = socket;
    this.req = req;
    this.ip = (req && req.socket && req.socket.remoteAddress) || '';
    this.userAgent = (req && req.headers && req.headers['user-agent']) || '';
    this.role = 'unknown';
    this.deviceName = 'Browser';
    this.connectedAt = Date.now();
    this.lastSeen = Date.now();
    this.authenticated = false;
    this.closed = false;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = null;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._handleClose());
    socket.on('error', () => this._handleClose());
  }

  _onData(chunk) {
    this.lastSeen = Date.now();
    this._buffer = Buffer.concat([this._buffer, chunk]);
    let parsed;
    try {
      parsed = parseFrames(this._buffer);
    } catch (err) {
      this.close(1009, 'Message too big');
      return;
    }
    this._buffer = parsed.remaining;

    for (const frame of parsed.frames) {
      const { fin, opcode, data } = frame;
      if (opcode === 0x8) {
        // Close
        this.close();
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        this._writeRaw(encodeFrame(0x0a, data, false));
        continue;
      }
      if (opcode === 0x0a) {
        // Pong
        this.emit('pong', data);
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.emit('message', opcode === 0x1 ? data.toString('utf8') : data);
        } else {
          this._fragmentOpcode = opcode;
          this._fragments = [data];
        }
      } else if (opcode === 0x0) {
        if (this._fragmentOpcode !== null) {
          this._fragments.push(data);
          if (fin) {
            const joined = Buffer.concat(this._fragments);
            const op = this._fragmentOpcode;
            this._fragments = [];
            this._fragmentOpcode = null;
            this.emit('message', op === 0x1 ? joined.toString('utf8') : joined);
          }
        }
      }
    }
  }

  _writeRaw(buf) {
    if (this.closed || !this.socket || this.socket.destroyed) return false;
    try {
      this.socket.write(buf);
      return true;
    } catch (_) {
      return false;
    }
  }

  send(textOrObj) {
    const str = typeof textOrObj === 'string' ? textOrObj : JSON.stringify(textOrObj);
    return this._writeRaw(encodeFrame(0x1, Buffer.from(str, 'utf8'), false));
  }

  ping() {
    return this._writeRaw(encodeFrame(0x9, Buffer.from('hb'), false));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (this.socket && !this.socket.destroyed) {
        this.socket.end(encodeFrame(0x8, payload, false));
      }
    } catch (_) {}
    this.emit('close');
  }

  _handleClose() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }
}

class SimpleWSServer extends EventEmitter {
  constructor() {
    super();
    this.clients = new Set();
    this._heartbeat = setInterval(() => {
      const now = Date.now();
      for (const client of this.clients) {
        if (now - client.lastSeen > 65000) {
          client.close(1001, 'Timeout');
        } else {
          client.ping();
        }
      }
    }, 25000);
    if (this._heartbeat.unref) this._heartbeat.unref();
  }

  handleUpgrade(req, socket, head) {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ];
    socket.write(headers.join('\r\n'));

    const client = new WSConnection(socket, req);
    this.clients.add(client);
    client.on('close', () => {
      this.clients.delete(client);
      this.emit('disconnect', client);
    });
    this.emit('connection', client, req);
    if (head && head.length) {
      client._onData(head);
    }
  }

  broadcast(payload, filterFn) {
    const str = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const client of this.clients) {
      if (!filterFn || filterFn(client)) {
        client.send(str);
      }
    }
  }

  closeAll() {
    clearInterval(this._heartbeat);
    for (const client of this.clients) {
      client.close(1001, 'Server shutting down');
    }
    this.clients.clear();
  }
}

class SimpleWSClient extends EventEmitter {
  constructor(urlStr) {
    super();
    this.urlStr = urlStr;
    this.socket = null;
    this.connected = false;
    this._buffer = Buffer.alloc(0);
    this._upgraded = false;
    this._fragments = [];
    this._fragmentOpcode = null;
  }

  connect(timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(this.urlStr);
      } catch (err) {
        return reject(err);
      }

      const isSecure = parsed.protocol === 'wss:';
      const port = parsed.port ? parseInt(parsed.port, 10) : isSecure ? 443 : 80;
      const host = parsed.hostname;
      const path = (parsed.pathname || '/') + (parsed.search || '');
      const key = crypto.randomBytes(16).toString('base64');
      const expectedAccept = crypto
        .createHash('sha1')
        .update(key + WS_GUID)
        .digest('base64');

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.close();
          reject(new Error('WebSocket connect timeout'));
        }
      }, timeoutMs);

      const sock = isSecure
        ? tls.connect({ host, port, rejectUnauthorized: false })
        : net.connect({ host, port });

      this.socket = sock;
      sock.setNoDelay(true);

      sock.on('connect', () => {
        const reqLines = [
          `GET ${path} HTTP/1.1`,
          `Host: ${host}:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ];
        sock.write(reqLines.join('\r\n'));
      });

      sock.on('data', (chunk) => {
        this._buffer = Buffer.concat([this._buffer, chunk]);
        if (!this._upgraded) {
          const headerEnd = this._buffer.indexOf('\r\n\r\n');
          if (headerEnd === -1) return;
          const headerText = this._buffer.subarray(0, headerEnd).toString('utf8');
          const rest = this._buffer.subarray(headerEnd + 4);
          this._buffer = rest;

          const statusLine = headerText.split('\r\n')[0] || '';
          if (!statusLine.includes('101')) {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              reject(new Error(`Handshake failed: ${statusLine}`));
            }
            this.close();
            return;
          }
          if (!headerText.toLowerCase().includes(expectedAccept.toLowerCase())) {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              reject(new Error('Invalid Sec-WebSocket-Accept'));
            }
            this.close();
            return;
          }
          this._upgraded = true;
          this.connected = true;
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve();
          }
          this.emit('open');
        }
        if (this._upgraded && this._buffer.length > 0) {
          this._drainFrames();
        }
      });

      sock.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.emit('error', err);
      });

      sock.on('close', () => {
        clearTimeout(timer);
        const wasConnected = this.connected;
        this.connected = false;
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket closed before handshake'));
        }
        if (wasConnected) this.emit('close');
      });
    });
  }

  _drainFrames() {
    let parsed;
    try {
      parsed = parseFrames(this._buffer);
    } catch (_) {
      this.close();
      return;
    }
    this._buffer = parsed.remaining;
    for (const frame of parsed.frames) {
      const { fin, opcode, data } = frame;
      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        if (this.socket && !this.socket.destroyed) {
          this.socket.write(encodeFrame(0x0a, data, true));
        }
        continue;
      }
      if (opcode === 0x0a) continue;
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.emit('message', opcode === 0x1 ? data.toString('utf8') : data);
        } else {
          this._fragmentOpcode = opcode;
          this._fragments = [data];
        }
      } else if (opcode === 0x0 && this._fragmentOpcode !== null) {
        this._fragments.push(data);
        if (fin) {
          const joined = Buffer.concat(this._fragments);
          const op = this._fragmentOpcode;
          this._fragments = [];
          this._fragmentOpcode = null;
          this.emit('message', op === 0x1 ? joined.toString('utf8') : joined);
        }
      }
    }
  }

  send(data) {
    if (!this.connected || !this.socket || this.socket.destroyed) return false;
    const str = typeof data === 'string' ? data : JSON.stringify(data);
    this.socket.write(encodeFrame(0x1, Buffer.from(str, 'utf8'), true));
    return true;
  }

  close() {
    this.connected = false;
    if (this.socket && !this.socket.destroyed) {
      try {
        this.socket.destroy();
      } catch (_) {}
    }
  }
}

module.exports = {
  SimpleWSServer,
  SimpleWSClient,
};
