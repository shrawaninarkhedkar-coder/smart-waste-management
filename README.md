# Smart Waste Management & Bin Level Detection System

An end-to-end IoT waste monitoring project featuring production-ready **ESP32 firmware**, an importable **Node-RED dashboard flow**, an **embedded MQTT 3.1.1 + HTTP telemetry server**, and a **live multi-bin web dashboard** with time-to-full analytics and pickup route optimization.

---

## Project Structure

```text
smart-waste-management/
├── firmware/
│   ├── platformio.ini                 # PlatformIO build config for ESP32
│   └── smart_bin_node/
│       ├── config.h                   # Wi-Fi, MQTT, GPIO pins, calibration & sleep config
│       └── smart_bin_node.ino         # Arduino / ESP32 firmware (HC-SR04 + DHT11 + MQ-135)
├── node-red/
│   └── smart_bin_flow.json            # Importable Node-RED dashboard & alert flow
├── server/
│   ├── index.js                       # HTTP + SSE dashboard server & embedded MQTT broker
│   ├── mqttBroker.js                  # Zero-dependency MQTT 3.1.1 TCP broker (port 1883)
│   ├── store.js                       # Multi-bin state store & alert manager
│   ├── simulator.js                   # Background 5-bin IoT telemetry simulator
│   └── analytics.js                   # Calibration, Time-to-Full regression & route optimizer
├── public/
│   ├── index.html                     # Live Smart Waste Dashboard UI
│   ├── styles.css
│   └── app.js
├── tests/
│   └── system.test.js                 # Unit & integration tests (HTTP + MQTT + analytics)
└── package.json
```

---

## Quick Start (Dashboard + Simulator + MQTT Broker)

Requires **Node.js 18+** (no external `npm install` needed).

```bash
npm start
```

- **Web Dashboard:** `http://localhost:3000`
- **Embedded MQTT Broker:** `mqtt://0.0.0.0:1883` (topic `smartbin/<binId>/data`)
- **HTTP Telemetry Endpoint:** `POST http://localhost:3000/api/telemetry`

Run the automated test suite:

```bash
npm test
```

---

## Hardware Wiring (ESP32)

| Component | Pin | ESP32 GPIO | Notes |
|---|---|---|---|
| **HC-SR04** | VCC | `5V / VIN` | Ultrasonic sensor power |
| **HC-SR04** | GND | `GND` | Common ground |
| **HC-SR04** | TRIG | `GPIO 5` | 10 µs trigger pulse |
| **HC-SR04** | ECHO | `GPIO 18` | **Use a 1kΩ / 2kΩ voltage divider (5V → 3.3V)** |
| **DHT11** *(optional)* | DATA | `GPIO 4` | Temperature & humidity |
| **MQ-135** *(optional)* | AO | `GPIO 34` | Analog gas / odor index (ADC1) |
| **Alert LED / Buzzer** | Signal | `GPIO 2` | Local visual/audio alert when level > 80% |

---

## Flashing the ESP32 Firmware

1. Open `firmware/smart_bin_node/smart_bin_node.ino` in **Arduino IDE** (or open `firmware/` in **PlatformIO**).
2. Edit `firmware/smart_bin_node/config.h`:
   - Set `WIFI_SSID` and `WIFI_PASSWORD`.
   - Set `MQTT_BROKER` to `broker.hivemq.com` or your computer's LAN IP (to stream directly into the local dashboard on port `1883`).
   - Adjust `BIN_DEPTH_CM`, `SENSOR_OFFSET_CM`, and `ENABLE_DEEP_SLEEP` for battery/solar deployments.
3. Install `PubSubClient` and `DHT sensor library`, then upload to your ESP32.

---

## Importing the Node-RED Flow

1. Open Node-RED (`http://localhost:1880`).
2. Ensure `node-red-dashboard` is installed via **Manage Palette**.
3. Open **Menu → Import** and select `node-red/smart_bin_flow.json`.
4. Update the MQTT broker host if targeting your local server instead of `broker.hivemq.com`, then click **Deploy**.
