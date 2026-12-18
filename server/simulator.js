/**
 * Background telemetry simulator representing ESP32 + HC-SR04 + DHT11 + MQ-135 nodes.
 */
class BinSimulator {
  constructor(store, intervalMs = 5000) {
    this.store = store;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.step(), this.intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
  }

  toggle() {
    if (this.running) {
      this.stop();
    } else {
      this.start();
    }
    return this.running;
  }

  step() {
    const { bins } = this.store.getSnapshot();
    for (const bin of bins) {
      // Only auto-advance simulator-driven bins unless explicitly forced
      const delta = bin.level >= 98 ? 0 : bin.fillRatePerTick * (0.6 + Math.random() * 0.8);
      const nextLevel = Math.min(100, Number((bin.level + delta).toFixed(1)));
      const nextTemp = Number((bin.temp + (Math.random() - 0.48) * 0.4).toFixed(1));
      const nextHum = Math.max(35, Math.min(90, Number((bin.hum + (Math.random() - 0.48) * 0.8).toFixed(1))));
      const baseGas = 80 + nextLevel * 2.2;
      const nextGas = Math.round(baseGas + (Math.random() - 0.5) * 16);
      const batteryDelta = bin.solarCharging ? 0.01 : -0.01;
      const nextBatt = Math.max(3.4, Math.min(4.2, Number((bin.batteryV + batteryDelta).toFixed(2))));

      this.store.ingestTelemetry(
        {
          binId: bin.id,
          level: nextLevel,
          temp: nextTemp,
          hum: nextHum,
          gas: nextGas,
          batteryV: nextBatt,
          solarCharging: bin.solarCharging,
        },
        'simulator'
      );
    }
  }
}

module.exports = { BinSimulator };
