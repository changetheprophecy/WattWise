const express = require("express");
const cors = require("cors");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });

const {
  initDatabase,
  isDatabaseConnected,
  scheduleReconnect,
} = require("./src/config/db");
const authRoutes = require("./src/routes/authRoutes");
const readingsRoutes = require("./src/routes/readingsRoutes");
const simulationRoutes = require("./src/routes/simulationRoutes");
const { initSimulation, isSimulatorEnabled } = require("./src/services/simulationService");

const app = express();

// Global Middleware
app.use(cors());
app.use(express.json());

// Mount API Routes
app.use("/api/auth", authRoutes);
app.use("/api/readings", readingsRoutes);
app.use("/api/simulation", simulationRoutes);

// Root Welcome Route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Welcome to WattWise API!",
    version: "1.0.0",
    docs: {
      health: "/api/health",
      readings: "/api/readings",
      latestReading: "/api/readings/latest",
      readingsHistory: "/api/readings/history",
      simulation: "/api/simulation",
      auth: "/api/auth",
    },
  });
});

// Backend Health Check
app.get("/api/health", (req, res) => {
  const connected = isDatabaseConnected();
  res.json({
    success: true,
    service: "WattWise Backend",
    status: "Online",
    database: connected ? "Connected" : "Disconnected",
    timestamp: new Date().toISOString(),
  });
});

// Resilient Server Startup
async function startServer() {
  const PORT = process.env.PORT || 5000;

  // 1. Attempt initial database connection with resilient error handling
  try {
    if (!process.env.MONGODB_URI) {
      console.warn("[WARN] MONGODB_URI is missing from environment variables. Server running in disconnected mode.");
    } else {
      await initDatabase();
    }
  } catch (error) {
    console.error("[WARN] Initial MongoDB Atlas connection failed:", error.message);
    console.warn("[WARN] Server will continue running in offline/reconnecting mode.");
    scheduleReconnect();
  }

  // 2. Start continuous simulation only when explicitly enabled (ENABLE_SIMULATOR=true)
  if (isSimulatorEnabled()) {
    try {
      await initSimulation();
    } catch (simErr) {
      console.error("[WARN] Failed to initialize simulation:", simErr.message);
    }
  } else {
    console.log("[SIMULATION] Simulator disabled (default). Set ENABLE_SIMULATOR=true to enable simulated telemetry.");
  }

  // 3. Start HTTP server regardless of initial database state to prevent crash loops
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`WattWise server running on port ${PORT}`);
  });

  return server;
}

// Only start listening if run directly (allows importing in tests)
if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
