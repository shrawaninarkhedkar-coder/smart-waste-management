const net = require('net');
const EventEmitter = require('events');

/**
 * Minimal zero-dependency MQTT 3.1.1 TCP broker so local ESP32 PubSubClient
 * devices or MQTT clients can publish directly to `smartbin/{id}/data`.
 */
class MiniMqttBroker extends EventEmitter {
  constructor() {
    super();
    this.server = null;
    this.subscriptions = new Map(); // socket -> Set<topicFilter>
  }

  start(port = 1883, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => this._handleClient(socket));
      this.server.on('error', (err) => {
        if (!this.server.listening) {
          reject(err);
        } else {
          this.emit('error', err);
        }
      });
      this.server.listen(port, host, () => {
        const addr = this.server.address();
        resolve(addr.port);
      });
    });
  }

  stop() {
    return new Promise((resolve) => {
      for (const socket of this.subscriptions.keys()) {
        socket.destroy();
      }
      this.subscriptions.clear();
      if (!this.server) return resolve();
      this.server.close(() => resolve());
    });
  }

  _handleClient(socket) {
    this.subscriptions.set(socket, new Set());
    let buffer = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const headerByte = buffer[0];
        const packetType = (headerByte >> 4) & 0x0f;
        const decoded = decodeRemainingLength(buffer, 1);
        if (!decoded) break; // wait for more bytes

        const { value: remainingLength, bytesUsed } = decoded;
        const totalLength = 1 + bytesUsed + remainingLength;
        if (buffer.length < totalLength) break;

        const payloadBuf = buffer.subarray(1 + bytesUsed, totalLength);
        buffer = buffer.subarray(totalLength);

        this._processPacket(socket, packetType, headerByte & 0x0f, payloadBuf);
      }
    });

    const cleanup = () => {
      this.subscriptions.delete(socket);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  _processPacket(socket, packetType, flags, body) {
    switch (packetType) {
      case 1: {
        // CONNECT -> send CONNACK (0x20, 0x02, 0x00, 0x00)
        socket.write(Buffer.from([0x20, 0x02, 0x00, 0x00]));
        break;
      }
      case 3: {
        // PUBLISH
        let offset = 0;
        if (body.length < 2) return;
        const topicLen = body.readUInt16BE(offset);
        offset += 2;
        if (body.length < offset + topicLen) return;
        const topic = body.subarray(offset, offset + topicLen).toString('utf8');
        offset += topicLen;

        const qos = (flags >> 1) & 0x03;
        let packetId = null;
        if (qos > 0) {
          if (body.length < offset + 2) return;
          packetId = body.readUInt16BE(offset);
          offset += 2;
          if (qos === 1) {
            const puback = Buffer.alloc(4);
            puback[0] = 0x40;
            puback[1] = 0x02;
            puback.writeUInt16BE(packetId, 2);
            socket.write(puback);
          }
        }

        const message = body.subarray(offset).toString('utf8');
        this.emit('publish', { topic, message });
        this._fanout(topic, message);
        break;
      }
      case 8: {
        // SUBSCRIBE
        if (body.length < 2) return;
        const packetId = body.readUInt16BE(0);
        let offset = 2;
        const returnCodes = [];
        const subs = this.subscriptions.get(socket);

        while (offset + 2 <= body.length) {
          const filterLen = body.readUInt16BE(offset);
          offset += 2;
          if (offset + filterLen + 1 > body.length) break;
          const filter = body.subarray(offset, offset + filterLen).toString('utf8');
          offset += filterLen + 1; // skip QoS byte
          if (subs) subs.add(filter);
          returnCodes.push(0x00);
        }

        const suback = Buffer.alloc(4 + returnCodes.length);
        suback[0] = 0x90;
        suback[1] = 2 + returnCodes.length;
        suback.writeUInt16BE(packetId, 2);
        returnCodes.forEach((code, idx) => {
          suback[4 + idx] = code;
        });
        socket.write(suback);
        break;
      }
      case 12: {
        // PINGREQ -> PINGRESP
        socket.write(Buffer.from([0xd0, 0x00]));
        break;
      }
      case 14: {
        // DISCONNECT
        socket.end();
        break;
      }
      default:
        break;
    }
  }

  _fanout(topic, message) {
    const topicBuf = Buffer.from(topic, 'utf8');
    const msgBuf = Buffer.from(message, 'utf8');
    const remainingLength = 2 + topicBuf.length + msgBuf.length;
    const header = Buffer.concat([
      Buffer.from([0x30]),
      encodeRemainingLength(remainingLength),
    ]);
    const topicLenBuf = Buffer.alloc(2);
    topicLenBuf.writeUInt16BE(topicBuf.length, 0);
    const packet = Buffer.concat([header, topicLenBuf, topicBuf, msgBuf]);

    for (const [socket, filters] of this.subscriptions.entries()) {
      for (const filter of filters) {
        if (topicMatchesFilter(topic, filter)) {
          if (!socket.destroyed) socket.write(packet);
          break;
        }
      }
    }
  }
}

function decodeRemainingLength(buf, startOffset) {
  let multiplier = 1;
  let value = 0;
  let bytesUsed = 0;
  while (startOffset + bytesUsed < buf.length) {
    const encodedByte = buf[startOffset + bytesUsed];
    bytesUsed += 1;
    value += (encodedByte & 127) * multiplier;
    if ((encodedByte & 128) === 0) {
      return { value, bytesUsed };
    }
    multiplier *= 128;
    if (bytesUsed > 4) return null;
  }
  return null;
}

function encodeRemainingLength(length) {
  const bytes = [];
  let x = length;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 128;
    bytes.push(encoded);
  } while (x > 0);
  return Buffer.from(bytes);
}

function topicMatchesFilter(topic, filter) {
  if (filter === '#') return true;
  const topicParts = topic.split('/');
  const filterParts = filter.split('/');
  for (let i = 0; i < filterParts.length; i++) {
    if (filterParts[i] === '#') return true;
    if (i >= topicParts.length) return false;
    if (filterParts[i] !== '+' && filterParts[i] !== topicParts[i]) return false;
  }
  return topicParts.length === filterParts.length;
}

module.exports = { MiniMqttBroker, topicMatchesFilter };
