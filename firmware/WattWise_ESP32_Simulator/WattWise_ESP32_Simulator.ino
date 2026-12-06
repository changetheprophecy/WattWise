/*
 * ==============================================================================
 * Project: WattWise - IoT Single-Point Appliance Energy Monitoring System
 * Target: ESP32 Dev Module (ESP32-WROOM-32 / NodeMCU-32S)
 * File: WattWise_ESP32_Simulator.ino
 *
 * Description:
 *   Simulates real-time telemetry for a single 10W AC Light Bulb and transmits
 *   measurements to the WattWise backend via HTTP POST every 5 seconds.
 *   Operates standalone over USB power and Wi-Fi without physical PZEM hardware.
 *
 * Electrical Simulation Model (10W, 60Hz AC Bulb):
 *   - Active Power (P):  9.9 - 10.0 W (stable 10W nominal)
 *   - Voltage (V):       229.0 - 231.0 V (stable 230V AC grid)
 *   - Power Factor (PF): 0.99 (nearly constant)
 *   - Current (I):       Derived dynamically: I = P / (V * PF) (~0.0435 A)
 *   - Frequency (F):     59.9 - 60.1 Hz (utility grid nominal 60 Hz)
 *   - Energy (E):        Cumulative kWh = Sum(P * dt_seconds / 3,600,000)
 * ==============================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>

// ==============================================================================
// 1. NETWORK & BACKEND CONFIGURATION
// ==============================================================================
// Replace with your local 2.4 GHz Wi-Fi credentials
// (Note: ESP32 only connects to 2.4 GHz networks, not 5 GHz)
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// Backend HTTP ingestion endpoint
// Configured with your laptop's current detected Wi-Fi IPv4 address: 192.168.10.94
// Port: 5000 | Route: /api/readings
// If your laptop changes Wi-Fi networks, update this IP using 'ipconfig'
const char* BACKEND_URL   = "http://192.168.10.94:5000/api/readings";

// Consistent device identifier across WattWise backend and mobile app
const char* DEVICE_ID     = "WattWise-ESP32-01";

// Transmission interval: 5 seconds (5000 milliseconds)
const unsigned long SEND_INTERVAL_MS = 5000;

// HTTP request timeout: 4 seconds
const int HTTP_TIMEOUT_MS = 4000;

// On-board status LED (GPIO 2 on standard ESP32 DevKit boards)
#define STATUS_LED 2

// ==============================================================================
// 2. STATE & ACCUMULATORS
// ==============================================================================
// Millis timer reference for 5-second cadence and elapsed-time tracking
unsigned long lastSendMillis = 0;

// Monotonically increasing cumulative energy counter (kWh)
// Starts at 0.000000 kWh for a fresh demonstration
double cumulativeEnergyKWh = 0.000000;

// Transmission packet counter
unsigned long packetCount = 0;

// ==============================================================================
// 3. WI-FI CONNECTION HELPER
// ==============================================================================
void connectToWiFi() {
  Serial.println();
  Serial.print("[WiFi] Connecting to SSID: ");
  Serial.println(WIFI_SSID);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startAttemptTime = millis();

  // Wait up to 15 seconds for initial connection
  while (WiFi.status() != WL_CONNECTED && (millis() - startAttemptTime < 15000)) {
    delay(500);
    Serial.print(".");
    digitalWrite(STATUS_LED, !digitalRead(STATUS_LED)); // Toggle LED while connecting
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Connected successfully!");
    Serial.print("[WiFi] ESP32 IP Address : ");
    Serial.println(WiFi.localIP());
    Serial.print("[WiFi] Subnet Mask      : ");
    Serial.println(WiFi.subnetMask());
    Serial.print("[WiFi] Gateway IP       : ");
    Serial.println(WiFi.gatewayIP());
    Serial.print("[WiFi] Signal Strength  : ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
    digitalWrite(STATUS_LED, HIGH); // LED solid on successful connection
  } else {
    Serial.println("\n[WiFi] Connection timed out! Please verify SSID & password.");
    Serial.println("[WiFi] Telemetry will continue accumulating; transmissions will retry.");
    digitalWrite(STATUS_LED, LOW);
  }
}

// ==============================================================================
// 4. SETUP
// ==============================================================================
void setup() {
  Serial.begin(115200);
  delay(1000);

  pinMode(STATUS_LED, OUTPUT);
  digitalWrite(STATUS_LED, LOW);

  Serial.println();
  Serial.println("===============================================================");
  Serial.println("        WattWise ESP32 - 10W AC Bulb Telemetry Simulator       ");
  Serial.println("===============================================================");
  Serial.print("Device ID        : "); Serial.println(DEVICE_ID);
  Serial.print("Backend Endpoint : "); Serial.println(BACKEND_URL);
  Serial.print("Update Rate      : Every "); Serial.print(SEND_INTERVAL_MS / 1000); Serial.println(" seconds");
  Serial.print("Initial Energy   : "); Serial.print(cumulativeEnergyKWh, 6); Serial.println(" kWh");
  Serial.println("---------------------------------------------------------------");

  // Seed pseudo-random generator with analog noise from unconnected pin 34
  randomSeed(analogRead(34));

  connectToWiFi();
  lastSendMillis = millis();
}

// ==============================================================================
// 5. MAIN LOOP
// ==============================================================================
void loop() {
  unsigned long currentMillis = millis();

  // Handle 5-second interval using unsigned subtraction
  // This automatically handles millis() rollover safely (every ~49.7 days)
  if (currentMillis - lastSendMillis >= SEND_INTERVAL_MS) {
    unsigned long elapsedMillis = currentMillis - lastSendMillis;
    lastSendMillis = currentMillis;
    packetCount++;

    // --------------------------------------------------------------------------
    // A. GENERATE STABLE 10W, 60Hz AC BULB ELECTRICAL READINGS (CONTINUOUSLY ON)
    // --------------------------------------------------------------------------
    // 1. AC Voltage: approximately 229.0 - 231.0 V (stable 230V grid)
    float voltage = 230.0f + ((float)random(-10, 11) / 10.0f); // 229.0 to 231.0 V
    if (voltage < 229.0f) voltage = 229.0f;
    if (voltage > 231.0f) voltage = 231.0f;

    // 2. Power Factor: 0.99 (nearly constant)
    float powerFactor = 0.99f;

    // 3. Active Power: approximately 9.9 - 10.0 W (stable 10W bulb)
    float power = 9.95f + ((float)random(-5, 6) / 100.0f); // 9.90 to 10.00 W
    if (power < 9.90f) power = 9.90f;
    if (power > 10.00f) power = 10.00f;

    // 4. Current: Strictly derived from AC formula P = V * I * PF ==> I = P / (V * PF)
    //    For 10W at 230V and 0.99 PF: I = 10 / (230 * 0.99) ~ 0.0435 A
    float current = power / (voltage * powerFactor);
    if (current <= 0.0f) current = 0.0435f;

    // 5. Grid Frequency: 60 Hz nominal (59.9 - 60.1 Hz)
    float frequency = 60.0f + ((float)random(-1, 2) / 10.0f);

    // 6. Simulation & Appliance State Flags
    const bool bulbOn = true;          // Bulb is continuously ON; never randomly switched OFF
    const bool pzemConnected = false;  // Simulated data without physical PZEM sensor
    const char* source = "simulated";

    // --------------------------------------------------------------------------
    // B. CUMULATIVE ENERGY INTEGRATION (kWh)
    // Energy (kWh) = Power (W) * elapsed time (seconds) / 3,600,000
    // --------------------------------------------------------------------------
    double elapsedSeconds = (double)elapsedMillis / 1000.0;
    double deltaKWh       = ((double)power * elapsedSeconds) / 3600000.0;
    cumulativeEnergyKWh  += deltaKWh;

    // --------------------------------------------------------------------------
    // C. CONSTRUCT STANDARDIZED JSON PAYLOAD
    // Meets WattWise backend validation rules:
    // deviceId (string 2-64), voltage (0-500), current (0-100),
    // power (0-50000), energy (>=0), powerFactor (0-1), frequency (40-70),
    // bulbOn (bool), pzemConnected (bool), source (string)
    // --------------------------------------------------------------------------
    char payload[384];
    snprintf(payload, sizeof(payload),
      "{\"deviceId\":\"%s\",\"voltage\":%.2f,\"current\":%.4f,\"power\":%.2f,\"energy\":%.6f,\"powerFactor\":%.2f,\"frequency\":%.1f,\"bulbOn\":true,\"pzemConnected\":false,\"source\":\"simulated\"}",
      DEVICE_ID,
      voltage,
      current,
      power,
      cumulativeEnergyKWh,
      powerFactor,
      frequency
    );

    // --------------------------------------------------------------------------
    // D. PRINT FORMATTED LOGS TO SERIAL MONITOR
    // --------------------------------------------------------------------------
    Serial.println("\n---------------------------------------------------------------");
    Serial.printf("[PACKET #%lu] Elapsed: %.2fs\n", packetCount, elapsedSeconds);
    Serial.printf("[BULB STATE] Bulb ON : TRUE (Continuously ON 10W AC Bulb)\n");
    Serial.printf("[ELECTRICAL] Voltage : %6.2f V   | Current : %6.4f A\n", voltage, current);
    Serial.printf("[ELECTRICAL] Power   : %6.2f W   | P.F.    : %6.2f   | Freq: %.1f Hz\n",
                  power, powerFactor, frequency);
    Serial.printf("[EQUATION]   V*I*PF  : %6.2f W (matches simulated Power)\n",
                  voltage * current * powerFactor);
    Serial.printf("[METADATA]   Source  : %s | PZEM Connected: %s\n",
                  source, pzemConnected ? "true" : "false");
    Serial.printf("[ENERGY]     Total   : %10.6f kWh (+%.7f kWh this cycle)\n",
                  cumulativeEnergyKWh, deltaKWh);

    // --------------------------------------------------------------------------
    // E. TRANSMIT PAYLOAD VIA HTTP POST
    // --------------------------------------------------------------------------
    if (WiFi.status() == WL_CONNECTED) {
      HTTPClient http;

      // Begin HTTP connection to backend endpoint
      http.begin(BACKEND_URL);
      http.addHeader("Content-Type", "application/json");
      http.setTimeout(HTTP_TIMEOUT_MS);

      Serial.print("[HTTP POST]  Target  : ");
      Serial.println(BACKEND_URL);
      Serial.print("[HTTP POST]  Payload : ");
      Serial.println(payload);

      // Brief blink of status LED during transmission
      digitalWrite(STATUS_LED, LOW);
      int httpResponseCode = http.POST((uint8_t*)payload, strlen(payload));
      digitalWrite(STATUS_LED, HIGH);

      // Evaluate response
      if (httpResponseCode == 201 || httpResponseCode == 200) {
        String response = http.getString();
        Serial.printf("[HTTP]       Success! Status Code: %d (Created)\n", httpResponseCode);
        Serial.print("[HTTP]       Response: ");
        Serial.println(response);
      } else if (httpResponseCode > 0) {
        String response = http.getString();
        Serial.printf("[HTTP]       Server returned HTTP %d\n", httpResponseCode);
        Serial.print("[HTTP]       Response: ");
        Serial.println(response);
      } else {
        Serial.printf("[HTTP]       Failed! Error: %s (Code: %d)\n",
                      http.errorToString(httpResponseCode).c_str(), httpResponseCode);
        Serial.println("[HTTP]       Check: 1) Is backend running? 2) Is laptop IP correct? 3) Windows Firewall?");
      }

      // Free connection resources
      http.end();
    } else {
      digitalWrite(STATUS_LED, LOW);
      Serial.println("[WiFi]       Connection dropped! Attempting non-blocking reconnect...");
      WiFi.reconnect();
    }
  }

  // Yield CPU to maintain ESP32 background Wi-Fi and RTOS watchdog tasks
  yield();
}
