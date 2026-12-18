const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const {
  calculateFillLevel,
  classifyStatus,
  estimateTimeToFullMinutes,
  optimizePickupRoute,
} = require('../server/analytics');
const { createApp } = require('../server/index');

test('calculateFillLevel calibrates empty, half, full, and clamps outliers', () => {
  assert.equal(calculateFillLevel(30, 30, 2), 0);
  assert.equal(calculateFillLevel(16, 30, 2), 50);
  assert.equal(calculateFillLevel(2, 30, 2), 100);
  assert.equal(calculateFillLevel(1, 30, 2), 100);
  assert.equal(calculateFillLevel(45, 30, 2), 0);
  assert.equal(calculateFillLevel(-1, 30, 2), null);
});

test('classifyStatus matches green/yellow/red thresholds', () => {
  assert.equal(classifyStatus(49.9), 'normal');
  assert.equal(classifyStatus(50), 'warning');
  assert.equal(classifyStatus(80), 'warning');
  assert.equal(classifyStatus(80.1), 'critical');
});

test('estimateTimeToFullMinutes calculates ETA after latest collection drop', () => {
  const t0 = 1_700_000_000_000;
  const history = [
    { timestamp: t0, level: 90 },
    { timestamp: t0 + 60_000, level: 10 }, // collection happened
    { timestamp: t0 + 120_000, level: 20 },
    { timestamp: t0 + 180_000, level: 30 },
  ];
  // 10% per minute from 30% -> 7 minutes left to reach 100%
  assert.equal(estimateTimeToFullMinutes(history), 7);
});

test('optimizePickupRoute orders stops and builds Google Maps URL', () => {
  const depot = { lat: 18.52, lon: 73.856 };
  const bins = [
    { id: 'a', name: 'A', zone: 'Z1', level: 30, lat: 18.521, lon: 73.857 },
    { id: 'b', name: 'B', zone: 'Z2', level: 85, lat: 18.522, lon: 73.858 },
    { id: 'c', name: 'C', zone: 'Z3', level: 60, lat: 18.523, lon: 73.859 },
  ];

  const route = optimizePickupRoute(bins, depot, 50);
  assert.equal(route.stops.length, 2);
  assert.equal(route.stops[0].id, 'b');
  assert.ok(route.totalDistanceKm > 0);
  assert.match(route.googleMapsUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
});

test('HTTP API ingests ultrasonic telemetry, triggers alert, acknowledges, and collects bin', async () => {
  const app = createApp({ enableSimulator: false });
  const { httpPort } = await app.start({ httpPort: 0, mqttPort: null });
  const baseUrl = `http://127.0.0.1:${httpPort}`;

  try {
    const initialRes = await fetch(`${baseUrl}/api/bins`);
    assert.equal(initialRes.status, 200);
    const initial = await initialRes.json();
    assert.equal(initial.bins.length, 5);

    // Push critical distance (4.8 cm -> 90% full) for node3
    const postRes = await fetch(`${baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ binId: 'node3', distanceCm: 4.8, temp: 30.2, hum: 62, gas: 260 }),
    });
    assert.equal(postRes.status, 200);
    const postJson = await postRes.json();
    assert.equal(postJson.bin.level, 90);
    assert.equal(postJson.bin.status, 'critical');

    const afterRes = await fetch(`${baseUrl}/api/bins`);
    const after = await afterRes.json();
    const alert = after.alerts.find((a) => a.binId === 'node3' && !a.acknowledged);
    assert.ok(alert, 'Expected unacknowledged alert for node3');

    const ackRes = await fetch(`${baseUrl}/api/alerts/${alert.id}/ack`, { method: 'POST' });
    assert.equal(ackRes.status, 200);

    const collectRes = await fetch(`${baseUrl}/api/bins/node3/collect`, { method: 'POST' });
    assert.equal(collectRes.status, 200);
    const collected = await collectRes.json();
    assert.equal(collected.bin.level, 0);
    assert.equal(collected.bin.status, 'normal');
  } finally {
    await app.stop();
  }
});

test('Embedded MQTT broker accepts CONNECT and PUBLISH packets from ESP32-style client', async () => {
  const app = createApp({ enableSimulator: false });
  const { httpPort, mqttPort } = await app.start({ httpPort: 0, mqttPort: 0 });
  const baseUrl = `http://127.0.0.1:${httpPort}`;

  try {
    await new Promise((resolve, reject) => {
      const socket = net.createConnection({ port: mqttPort, host: '127.0.0.1' }, () => {
        // Minimal MQTT 3.1.1 CONNECT packet (clientId = "esp32")
        const connectPacket = Buffer.from([
          0x10, 0x11, // CONNECT, remaining len 17
          0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
          0x04, // Protocol level 4 (3.1.1)
          0x02, // Clean session
          0x00, 0x3c, // Keepalive 60s
          0x00, 0x05, 0x65, 0x73, 0x70, 0x33, 0x32, // "esp32"
        ]);
        socket.write(connectPacket);
      });

      socket.once('data', (chunk) => {
        try {
          // Expect CONNACK: 0x20 0x02 0x00 0x00
          assert.equal(chunk[0], 0x20);
          assert.equal(chunk[3], 0x00);

          const topic = Buffer.from('smartbin/node9/data', 'utf8');
          const payload = Buffer.from(
            JSON.stringify({ level: 84.5, temp: 29.1, hum: 59.0, gas: 230 }),
            'utf8'
          );
          const remLen = 2 + topic.length + payload.length;
          const pubPacket = Buffer.alloc(2 + remLen);
          pubPacket[0] = 0x30; // PUBLISH QoS 0
          pubPacket[1] = remLen;
          pubPacket.writeUInt16BE(topic.length, 2);
          topic.copy(pubPacket, 4);
          payload.copy(pubPacket, 4 + topic.length);

          socket.write(pubPacket, () => {
            setTimeout(() => {
              socket.end();
              resolve();
            }, 60);
          });
        } catch (err) {
          reject(err);
        }
      });

      socket.on('error', reject);
    });

    const res = await fetch(`${baseUrl}/api/bins`);
    const snapshot = await res.json();
    const node9 = snapshot.bins.find((b) => b.id === 'node9');
    assert.ok(node9, 'Expected node9 published over MQTT to appear in store');
    assert.equal(node9.level, 84.5);
    assert.equal(node9.source, 'mqtt');
    assert.equal(node9.status, 'critical');
  } finally {
    await app.stop();
  }
});
