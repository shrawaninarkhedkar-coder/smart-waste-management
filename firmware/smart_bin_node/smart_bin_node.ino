/*
 * Smart Waste Management & Bin Level Detection System - ESP32 Firmware
 *
 * Sensors:
 *   - HC-SR04 Ultrasonic Distance Sensor (TRIG: GPIO 5, ECHO: GPIO 18 via 5V->3.3V divider)
 *   - DHT11 Temperature & Humidity Sensor (DATA: GPIO 4) [optional]
 *   - MQ-135 Gas / Odor Sensor (AO: GPIO 34) [optional]
 *   - Local Alert LED / Buzzer Relay (GPIO 2)
 *
 * Telemetry Topics:
 *   - smartbin/<BIN_ID>/data  -> JSON payload {binId, distanceCm, level, temp, hum, gasPpm, alert, uptimeSec}
 *   - smartbin/<BIN_ID>/alert -> JSON alert when level > ALERT_THRESHOLD_PCT
 */

#include <WiFi.h>
#include <PubSubClient.h>
#include <HTTPClient.h>
#include "config.h"

#if ENABLE_DHT11
  #include "DHT.h"
  DHT dht(DHT_PIN, DHT_TYPE);
#endif

WiFiClient espClient;
PubSubClient mqttClient(espClient);

unsigned long lastPublishMs = 0;
unsigned long lastReconnectAttemptMs = 0;

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.print("Connecting to Wi-Fi: ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - start) < 15000) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("\nWi-Fi connected. IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\nWi-Fi connection timeout; will retry.");
  }
}

bool reconnectMqtt() {
  if (mqttClient.connected()) return true;

  String clientId = String("SmartBin-") + BIN_ID + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("Connecting to MQTT broker ");
  Serial.print(MQTT_BROKER);
  Serial.print(" as ");
  Serial.println(clientId);

  if (mqttClient.connect(clientId.c_str())) {
    Serial.println("MQTT connected.");
    return true;
  }

  Serial.print("MQTT connect failed, rc=");
  Serial.println(mqttClient.state());
  return false;
}

float readSingleDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  // 30,000 us timeout (~5m max range) prevents blocking if sensor is disconnected
  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 30000UL);
  if (duration == 0) {
    return -1.0f;
  }
  return (duration * 0.0343f) / 2.0f;
}

float readFilteredDistanceCm() {
  float samples[SAMPLE_COUNT];
  int validCount = 0;

  for (int i = 0; i < SAMPLE_COUNT; i++) {
    float d = readSingleDistanceCm();
    if (d > 0.0f && d < 400.0f) {
      samples[validCount++] = d;
    }
    delay(40);
  }

  if (validCount == 0) {
    return -1.0f;
  }

  // Insertion sort for median selection to reject stray bin-wall echoes
  for (int i = 1; i < validCount; i++) {
    float key = samples[i];
    int j = i - 1;
    while (j >= 0 && samples[j] > key) {
      samples[j + 1] = samples[j];
      j--;
    }
    samples[j + 1] = key;
  }

  return samples[validCount / 2];
}

float computeFillPercent(float distanceCm) {
  if (distanceCm < 0.0f) return -1.0f;

  float effectiveDepth = BIN_DEPTH_CM - SENSOR_OFFSET_CM;
  if (effectiveDepth <= 0.0f) effectiveDepth = BIN_DEPTH_CM;

  float adjustedDist = distanceCm - SENSOR_OFFSET_CM;
  float pct = 100.0f - (adjustedDist / effectiveDepth) * 100.0f;

  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return pct;
}

int readMq135Index() {
#if ENABLE_MQ135
  int raw = analogRead(MQ135_PIN);
  // Map 12-bit ESP32 ADC (0-4095) to estimated relative air/odor index (0-500)
  return map(raw, 0, 4095, 50, 500);
#else
  return 0;
#endif
}

void postToThingSpeak(float levelPct, float tempC, float humPct, int gasIndex) {
#if ENABLE_THINGSPEAK
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(THINGSPEAK_URL);
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");

  String body = "api_key=" + String(THINGSPEAK_API_KEY) +
                "&field1=" + String(levelPct, 1) +
                "&field2=" + String(tempC, 1) +
                "&field3=" + String(humPct, 1) +
                "&field4=" + String(gasIndex);

  int code = http.POST(body);
  Serial.print("ThingSpeak HTTP response: ");
  Serial.println(code);
  http.end();
#else
  (void)levelPct;
  (void)tempC;
  (void)humPct;
  (void)gasIndex;
#endif
}

void publishTelemetry() {
  float distanceCm = readFilteredDistanceCm();
  float levelPct = computeFillPercent(distanceCm);

  if (levelPct < 0.0f) {
    Serial.println("Ultrasonic sensor timeout / invalid reading. Skipping publish.");
    return;
  }

  float tempC = 0.0f;
  float humPct = 0.0f;
#if ENABLE_DHT11
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t)) tempC = t;
  if (!isnan(h)) humPct = h;
#endif

  int gasIndex = readMq135Index();
  bool isFullAlert = levelPct >= ALERT_THRESHOLD_PCT;

  // Drive local indicator LED / buzzer relay
  digitalWrite(ALERT_PIN, isFullAlert ? HIGH : LOW);

  char payload[256];
  snprintf(
    payload,
    sizeof(payload),
    "{\"binId\":\"%s\",\"distanceCm\":%.1f,\"level\":%.1f,\"temp\":%.1f,\"hum\":%.1f,\"gas\":%d,\"alert\":%s,\"uptimeSec\":%lu}",
    BIN_ID,
    distanceCm,
    levelPct,
    tempC,
    humPct,
    gasIndex,
    isFullAlert ? "true" : "false",
    millis() / 1000UL
  );

  Serial.print("Publishing [");
  Serial.print(MQTT_TOPIC_DATA);
  Serial.print("]: ");
  Serial.println(payload);

  mqttClient.publish(MQTT_TOPIC_DATA, payload, true);

  if (isFullAlert) {
    char alertPayload[160];
    snprintf(
      alertPayload,
      sizeof(alertPayload),
      "{\"binId\":\"%s\",\"level\":%.1f,\"message\":\"Bin %s is %.1f%% full! Schedule pickup.\"}",
      BIN_ID,
      levelPct,
      BIN_ID,
      levelPct
    );
    mqttClient.publish(MQTT_TOPIC_ALERT, alertPayload);
  }

  postToThingSpeak(levelPct, tempC, humPct, gasIndex);
}

void setup() {
  Serial.begin(115200);
  delay(200);

  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(ALERT_PIN, OUTPUT);
  digitalWrite(ALERT_PIN, LOW);

#if ENABLE_DHT11
  dht.begin();
#endif

  connectWiFi();
  mqttClient.setServer(MQTT_BROKER, MQTT_PORT);

#if ENABLE_DEEP_SLEEP
  if (WiFi.status() == WL_CONNECTED && reconnectMqtt()) {
    publishTelemetry();
    mqttClient.loop();
    delay(250);
    mqttClient.disconnect();
  }
  Serial.printf("Entering deep sleep for %d minutes...\n", DEEP_SLEEP_MINUTES);
  esp_sleep_enable_timer_wakeup((uint64_t)DEEP_SLEEP_MINUTES * 60ULL * 1000000ULL);
  esp_deep_sleep_start();
#endif
}

void loop() {
#if !ENABLE_DEEP_SLEEP
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
  }

  if (!mqttClient.connected()) {
    unsigned long now = millis();
    if (now - lastReconnectAttemptMs > 5000UL) {
      lastReconnectAttemptMs = now;
      reconnectMqtt();
    }
  } else {
    mqttClient.loop();
  }

  unsigned long now = millis();
  if (now - lastPublishMs >= PUBLISH_INTERVAL_MS) {
    lastPublishMs = now;
    if (mqttClient.connected()) {
      publishTelemetry();
    }
  }
#endif
}
