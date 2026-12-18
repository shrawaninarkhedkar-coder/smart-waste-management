const EventEmitter = require('events');
const {
  calculateFillLevel,
  classifyStatus,
  estimateTimeToFullMinutes,
  optimizePickupRoute,
} = require('./analytics');

const DEPOT = {
  name: 'Campus Sanitation Depot',
  lat: 18.5200,
  lon: 73.8560,
};

const SEED_BINS = [
  {
    id: 'node1',
    name: 'Bin #1 — Main Gate',
    zone: 'North Entrance',
    lat: 18.5216,
    lon: 73.8569,
    binDepthCm: 30,
    sensorOffsetCm: 2,
    level: 74.0,
    temp: 27.4,
    hum: 58.0,
    gas: 165,
    batteryV: 4.08,
    solarCharging: true,
    fillRatePerTick: 2.1,
  },
  {
    id: 'node2',
    name: 'Bin #2 — Central Cafeteria',
    zone: 'Food Court',
    lat: 18.5228,
    lon: 73.8594,
    binDepthCm: 30,
    sensorOffsetCm: 2,
    level: 86.5,
    temp: 31.2,
    hum: 67.5,
    gas: 285,
    batteryV: 3.94,
    solarCharging: true,
    fillRatePerTick: 2.8,
  },
  {
    id: 'node3',
    name: 'Bin #3 — Library Quad',
    zone: 'Academic Block',
    lat: 18.5189,
    lon: 73.8548,
    binDepthCm: 30,
    sensorOffsetCm: 2,
    level: 34.0,
    temp: 25.1,
    hum: 52.0,
    gas: 112,
    batteryV: 4.15,
    solarCharging: true,
    fillRatePerTick: 1.2,
  },
  {
    id: 'node4',
    name: 'Bin #4 — Innovation Park',
    zone: 'Tech Wing',
    lat: 18.5236,
    lon: 73.8551,
    binDepthCm: 30,
    sensorOffsetCm: 2,
    level: 58.0,
    temp: 28.0,
    hum: 55.5,
    gas: 148,
    batteryV: 4.02,
    solarCharging: false,
    fillRatePerTick: 1.7,
  },
  {
    id: 'node5',
    name: 'Bin #5 — Sports Complex',
    zone: 'South Field',
    lat: 18.5177,
    lon: 73.8586,
    binDepthCm: 30,
    sensorOffsetCm: 2,
    level: 21.5,
    temp: 26.8,
    hum: 49.0,
    gas: 98,
    batteryV: 4.18,
    solarCharging: true,
    fillRatePerTick: 1.0,
  },
];

class BinStore extends EventEmitter {
  constructor() {
    super();
    this.bins = new Map();
    this.alerts = [];
    this.nextAlertId = 1;
    this._seed();
  }

  _seed() {
    const now = Date.now();
    for (const seed of SEED_BINS) {
      const history = [];
      // Seed 6 historical samples 2 minutes apart so "Time to Full" works immediately
      for (let i = 5; i >= 0; i--) {
        const histLevel = Math.max(2, Number((seed.level - i * seed.fillRatePerTick * 1.4).toFixed(1)));
        history.push({
          timestamp: now - i * 120000,
          level: histLevel,
          temp: seed.temp,
          hum: seed.hum,
          gas: seed.gas,
        });
      }

      const effectiveDepth = seed.binDepthCm - seed.sensorOffsetCm;
      const distanceCm = Number(
        (seed.sensorOffsetCm + ((100 - seed.level) / 100) * effectiveDepth).toFixed(1)
      );

      const bin = {
        ...seed,
        distanceCm,
        status: classifyStatus(seed.level),
        timeToFullMin: estimateTimeToFullMinutes(history),
        lastSeen: now,
        source: 'simulator',
        history,
      };
      this.bins.set(bin.id, bin);

      if (bin.level > 80) {
        this._recordAlert(bin, `Bin ${bin.name} is at ${bin.level.toFixed(1)}% capacity!`);
      }
    }
  }

  ingestTelemetry(payload, source = 'http') {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Telemetry payload must be a JSON object');
    }

    const binId = String(payload.binId || 'node1').trim();
    const existing = this.bins.get(binId);
    const binDepthCm = Number(payload.binDepthCm || existing?.binDepthCm || 30);
    const sensorOffsetCm = Number(payload.sensorOffsetCm ?? existing?.sensorOffsetCm ?? 2);

    let distanceCm = payload.distanceCm !== undefined ? Number(payload.distanceCm) : null;
    let level = payload.level !== undefined ? Number(payload.level) : null;

    if (level === null && distanceCm !== null) {
      level = calculateFillLevel(distanceCm, binDepthCm, sensorOffsetCm);
    } else if (level !== null && distanceCm === null) {
      const effectiveDepth = binDepthCm - sensorOffsetCm;
      distanceCm = Number((sensorOffsetCm + ((100 - level) / 100) * effectiveDepth).toFixed(1));
    }

    if (level === null || Number.isNaN(level)) {
      throw new Error('Either numeric level or distanceCm is required');
    }

    level = Math.max(0, Math.min(100, Number(level.toFixed(1))));
    const now = Date.now();
    const temp = payload.temp !== undefined ? Number(payload.temp) : existing?.temp ?? 26.0;
    const hum = payload.hum !== undefined ? Number(payload.hum) : existing?.hum ?? 55.0;
    const gas = payload.gas !== undefined ? Number(payload.gas) : existing?.gas ?? 120;
    const batteryV = payload.batteryV !== undefined ? Number(payload.batteryV) : existing?.batteryV ?? 4.05;
    const solarCharging =
      payload.solarCharging !== undefined ? Boolean(payload.solarCharging) : existing?.solarCharging ?? true;

    const history = existing ? [...existing.history] : [];
    history.push({ timestamp: now, level, temp, hum, gas });
    if (history.length > 40) history.shift();

    const previousLevel = existing ? existing.level : 0;
    const bin = {
      id: binId,
      name: payload.name || existing?.name || `Bin ${binId}`,
      zone: payload.zone || existing?.zone || 'External ESP32 Node',
      lat: payload.lat !== undefined ? Number(payload.lat) : existing?.lat ?? 18.5205,
      lon: payload.lon !== undefined ? Number(payload.lon) : existing?.lon ?? 73.8565,
      binDepthCm,
      sensorOffsetCm,
      fillRatePerTick: existing?.fillRatePerTick ?? 1.5,
      distanceCm,
      level,
      temp: Number(temp.toFixed(1)),
      hum: Number(hum.toFixed(1)),
      gas: Math.round(gas),
      batteryV: Number(batteryV.toFixed(2)),
      solarCharging,
      status: classifyStatus(level),
      timeToFullMin: estimateTimeToFullMinutes(history),
      lastSeen: now,
      source,
      history,
    };

    this.bins.set(binId, bin);

    if (bin.level > 80 && (previousLevel <= 80 || !this._hasActiveAlertFor(binId))) {
      this._recordAlert(
        bin,
        `⚠️ ${bin.name} reached ${bin.level.toFixed(1)}% capacity (${bin.distanceCm} cm). Schedule pickup!`
      );
    }

    this.emit('update', this.getSnapshot());
    return bin;
  }

  collectBin(binId) {
    const bin = this.bins.get(binId);
    if (!bin) return null;

    // Resolve active alerts for this bin
    for (const alert of this.alerts) {
      if (alert.binId === binId && !alert.acknowledged) {
        alert.acknowledged = true;
        alert.resolvedAt = Date.now();
      }
    }

    return this.ingestTelemetry(
      {
        binId,
        distanceCm: bin.binDepthCm,
        level: 0,
        temp: Math.max(24, bin.temp - 1.2),
        hum: Math.max(45, bin.hum - 4),
        gas: 85,
      },
      'collection'
    );
  }

  acknowledgeAlert(alertId) {
    const alert = this.alerts.find((a) => a.id === Number(alertId));
    if (!alert) return null;
    alert.acknowledged = true;
    alert.acknowledgedAt = Date.now();
    this.emit('update', this.getSnapshot());
    return alert;
  }

  _hasActiveAlertFor(binId) {
    return this.alerts.some((a) => a.binId === binId && !a.acknowledged);
  }

  _recordAlert(bin, message) {
    const alert = {
      id: this.nextAlertId++,
      binId: bin.id,
      binName: bin.name,
      level: bin.level,
      gas: bin.gas,
      message,
      createdAt: Date.now(),
      acknowledged: false,
    };
    this.alerts.unshift(alert);
    if (this.alerts.length > 50) this.alerts.pop();
    return alert;
  }

  getSnapshot() {
    const bins = Array.from(this.bins.values());
    const criticalCount = bins.filter((b) => b.level > 80).length;
    const warningCount = bins.filter((b) => b.level >= 50 && b.level <= 80).length;
    const normalCount = bins.filter((b) => b.level < 50).length;
    const avgLevel =
      bins.length > 0
        ? Number((bins.reduce((acc, b) => acc + b.level, 0) / bins.length).toFixed(1))
        : 0;

    return {
      timestamp: Date.now(),
      depot: DEPOT,
      summary: {
        totalBins: bins.length,
        criticalCount,
        warningCount,
        normalCount,
        avgLevel,
        unacknowledgedAlerts: this.alerts.filter((a) => !a.acknowledged).length,
      },
      bins,
      alerts: this.alerts,
      route: optimizePickupRoute(bins, DEPOT, 50),
    };
  }
}

module.exports = { BinStore, DEPOT };
