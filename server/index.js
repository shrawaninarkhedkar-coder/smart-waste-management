const http = require('http');
const fs = require('fs');
const path = require('path');
const { BinStore } = require('./store');
const { BinSimulator } = require('./simulator');
const { MiniMqttBroker } = require('./mqttBroker');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Request payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function createApp({ enableSimulator = true, simIntervalMs = 5000 } = {}) {
  const store = new BinStore();
  const simulator = new BinSimulator(store, simIntervalMs);
  const mqttBroker = new MiniMqttBroker();
  const sseClients = new Set();

  mqttBroker.on('publish', ({ topic, message }) => {
    // Handle topics matching smartbin/<id>/data
    const match = /^smartbin\/([^/]+)\/data$/.exec(topic);
    if (!match) return;
    try {
      const parsed = JSON.parse(message);
      if (!parsed.binId) parsed.binId = match[1];
      store.ingestTelemetry(parsed, 'mqtt');
    } catch {
      // Ignore malformed MQTT messages from external clients
    }
  });

  const broadcast = (snapshot) => {
    const payload = `data: ${JSON.stringify({ ...snapshot, simulatorRunning: simulator.running })}\n\n`;
    for (const res of sseClients) {
      if (!res.destroyed) {
        res.write(payload);
      }
    }
  };

  store.on('update', broadcast);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // API Routes
      if (req.method === 'GET' && pathname === '/api/bins') {
        return sendJson(res, 200, {
          ...store.getSnapshot(),
          simulatorRunning: simulator.running,
        });
      }

      if (req.method === 'GET' && pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        sseClients.add(res);
        res.write(
          `data: ${JSON.stringify({ ...store.getSnapshot(), simulatorRunning: simulator.running })}\n\n`
        );
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/telemetry') {
        const body = await readJsonBody(req);
        const updated = store.ingestTelemetry(body, 'http');
        return sendJson(res, 200, { ok: true, bin: updated });
      }

      const collectMatch = /^\/api\/bins\/([^/]+)\/collect$/.exec(pathname);
      if (req.method === 'POST' && collectMatch) {
        const bin = store.collectBin(decodeURIComponent(collectMatch[1]));
        if (!bin) return sendJson(res, 404, { error: 'Bin not found' });
        return sendJson(res, 200, { ok: true, bin });
      }

      const fillMatch = /^\/api\/bins\/([^/]+)\/simulate-fill$/.exec(pathname);
      if (req.method === 'POST' && fillMatch) {
        const binId = decodeURIComponent(fillMatch[1]);
        const existing = store.bins.get(binId);
        if (!existing) return sendJson(res, 404, { error: 'Bin not found' });
        const body = await readJsonBody(req);
        const nextLevel =
          body.level !== undefined ? Number(body.level) : Math.min(100, existing.level + 15);
        const bin = store.ingestTelemetry({ binId, level: nextLevel }, 'manual-test');
        return sendJson(res, 200, { ok: true, bin });
      }

      const ackMatch = /^\/api\/alerts\/(\d+)\/ack$/.exec(pathname);
      if (req.method === 'POST' && ackMatch) {
        const alert = store.acknowledgeAlert(ackMatch[1]);
        if (!alert) return sendJson(res, 404, { error: 'Alert not found' });
        return sendJson(res, 200, { ok: true, alert });
      }

      if (req.method === 'POST' && pathname === '/api/simulator/toggle') {
        const running = simulator.toggle();
        broadcast(store.getSnapshot());
        return sendJson(res, 200, { ok: true, simulatorRunning: running });
      }

      if (req.method === 'POST' && pathname === '/api/simulator/step') {
        simulator.step();
        return sendJson(res, 200, { ok: true, simulatorRunning: simulator.running });
      }

      // Static Assets
      if (req.method === 'GET') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));
        if (!safePath.startsWith(PUBLIC_DIR)) {
          res.writeHead(403);
          return res.end('Forbidden');
        }
        if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
          const ext = path.extname(safePath);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          return fs.createReadStream(safePath).pipe(res);
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });

  async function start({ httpPort = 3000, mqttPort = 1883 } = {}) {
    await new Promise((resolve) => server.listen(httpPort, '127.0.0.1', resolve));
    const actualHttpPort = server.address().port;

    let actualMqttPort = null;
    if (mqttPort !== null) {
      try {
        actualMqttPort = await mqttBroker.start(mqttPort, '0.0.0.0');
      } catch (err) {
        console.warn(`MQTT broker skipped (${err.message})`);
      }
    }

    if (enableSimulator) {
      simulator.start();
    }

    return { httpPort: actualHttpPort, mqttPort: actualMqttPort };
  }

  async function stop() {
    simulator.stop();
    for (const res of sseClients) {
      res.end();
    }
    sseClients.clear();
    await mqttBroker.stop();
    await new Promise((resolve) => server.close(resolve));
  }

  return { server, store, simulator, mqttBroker, start, stop };
}

if (require.main === module) {
  const httpPort = Number(process.env.PORT || 3000);
  const mqttPort = process.env.MQTT_PORT === 'off' ? null : Number(process.env.MQTT_PORT || 1883);
  const app = createApp({ enableSimulator: true, simIntervalMs: 4000 });

  app.start({ httpPort, mqttPort }).then(({ httpPort: hp, mqttPort: mp }) => {
    console.log(`Smart Waste Dashboard running at http://localhost:${hp}`);
    if (mp !== null) {
      console.log(`Embedded MQTT 3.1.1 broker listening on mqtt://0.0.0.0:${mp}`);
    }
  });

  const shutdown = async () => {
    await app.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
