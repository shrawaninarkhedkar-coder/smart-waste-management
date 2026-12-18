#pragma once

// ============================================================================
// Smart Waste Management & Bin Level Detection System - Configuration
// ============================================================================

// Wi-Fi Credentials
#define WIFI_SSID       "Your_SSID"
#define WIFI_PASSWORD   "Your_Password"

// MQTT Broker Settings (supports public Mosquitto/HiveMQ or local server)
#define MQTT_BROKER     "broker.hivemq.com"
#define MQTT_PORT       1883
#define BIN_ID          "node1"
#define MQTT_TOPIC_DATA "smartbin/" BIN_ID "/data"
#define MQTT_TOPIC_ALERT "smartbin/" BIN_ID "/alert"

// Optional ThingSpeak HTTP Integration (set to 1 to enable)
#define ENABLE_THINGSPEAK 0
#define THINGSPEAK_API_KEY "YOUR_THINGSPEAK_WRITE_API_KEY"
#define THINGSPEAK_URL     "http://api.thingspeak.com/update"

// Pin Definitions (ESP32)
#define TRIG_PIN        5     // HC-SR04 Trigger
#define ECHO_PIN        18    // HC-SR04 Echo (use 1k/2k voltage divider: 5V -> 3.3V)
#define DHT_PIN         4     // DHT11 / DHT22 Data pin
#define DHT_TYPE        DHT11
#define MQ135_PIN       34    // MQ-135 Analog Output (ADC1)
#define ALERT_PIN       2     // Built-in LED / external buzzer relay (active HIGH)

// Sensor Calibration & Thresholds
#define BIN_DEPTH_CM        30.0f  // Distance when bin is empty (cm)
#define SENSOR_OFFSET_CM    2.0f   // Gap from lid sensor face to max fill line
#define ALERT_THRESHOLD_PCT 80.0f  // Trigger "Bin Full" alert above 80%
#define SAMPLE_COUNT        5      // Median filter sample count

// Optional Sensors (set to 0 if not connected)
#define ENABLE_DHT11    1
#define ENABLE_MQ135    1

// Timing & Power Management
#define PUBLISH_INTERVAL_MS 5000UL // Interval between readings in active mode
#define ENABLE_DEEP_SLEEP   0      // Set to 1 for battery/solar deployment
#define DEEP_SLEEP_MINUTES  15     // Wake interval in deep sleep mode
