const express = require('express');
const { getSimulationStatus, isSimulatorEnabled } = require('../services/simulationService');

const router = express.Router();

/**
 * GET /api/simulation
 * Retrieves the current continuous simulation telemetry status.
 */
router.get('/', async (req, res) => {
  try {
    if (!isSimulatorEnabled()) {
      return res.json({
        success: true,
        enabled: false,
        message: 'Simulator is disabled. Set ENABLE_SIMULATOR=true to enable simulated telemetry.',
        data: null,
      });
    }
    const status = await getSimulationStatus();
    return res.json({
      success: true,
      enabled: true,
      data: status,
    });
  } catch (error) {
    console.error('[SIMULATION GET ERROR]', error);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      message: 'Failed to retrieve simulation status.',
    });
  }
});

/**
 * GET /api/simulation/status
 */
router.get('/status', async (req, res) => {
  try {
    if (!isSimulatorEnabled()) {
      return res.json({
        success: true,
        enabled: false,
        message: 'Simulator is disabled. Set ENABLE_SIMULATOR=true to enable simulated telemetry.',
        data: null,
      });
    }
    const status = await getSimulationStatus();
    return res.json({
      success: true,
      enabled: true,
      data: status,
    });
  } catch (error) {
    console.error('[SIMULATION GET STATUS ERROR]', error);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      message: 'Failed to retrieve simulation status.',
    });
  }
});

module.exports = router;
