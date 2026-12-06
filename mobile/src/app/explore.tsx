import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect } from 'expo-router';

import { formatEnergy, getLatestReading, isReadingStale } from '@/services/api';
import { Reading } from '@/services/types';
import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { Typography } from '@/constants/typography';

const C = {
  background: '#F5F7F2',
  surface: '#FFFFFF',
  green: '#123D32',
  greenLight: '#E7F0E9',
  lime: '#B7E36A',
  text: '#26352F',
  muted: '#87918A',
  border: '#E9EDE7',
  orange: '#E9A34B',
  red: '#D9534F',
};

const INITIAL_SAMPLES = [35, 48, 42, 62, 50, 68, 55, 60, 45, 70, 52];

export default function LiveScreen() {
  const [reading, setReading] = useState<Reading | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isEmpty, setIsEmpty] = useState<boolean>(false);
  const [liveBars, setLiveBars] = useState<number[]>(INITIAL_SAMPLES);
  const isFetchingRef = useRef<boolean>(false);

  const fetchReading = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
      const result = await getLatestReading();
      if (result.error) {
        setError(result.error);
      } else if (result.isEmpty || !result.data) {
        setReading(null);
        setIsEmpty(true);
        setError(null);
      } else {
        setReading(result.data);
        setError(null);
        setIsEmpty(false);

        // Append actual power height to graph history without simulated randomization
        if (result.data) {
          const normalizedHeight = Math.min(
            Math.max(Math.round(((result.data.power || 0) / 25) * 80), 18),
            95
          );
          setLiveBars((prev) => {
            const updated = [...prev.slice(-14), normalizedHeight];
            return updated;
          });
        }
      }
    } finally {
      isFetchingRef.current = false;
    }
  }, []);

  // Periodic polling (every 5s) strictly when the screen is focused
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      (async () => {
        setLoading(true);
        await fetchReading();
        if (isMounted) setLoading(false);
      })();

      const intervalId = setInterval(() => {
        fetchReading();
      }, 5000);

      return () => {
        isMounted = false;
        clearInterval(intervalId);
      };
    }, [fetchReading])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchReading();
    setRefreshing(false);
  }, [fetchReading]);

  const stale = isReadingStale(reading?.timestamp, 30000);

  const connectionStatus = (() => {
    if (loading && !reading && !error) {
      return { label: 'Connecting...', color: '#C49A2C', bg: '#FFF8E6' };
    }
    if (error) {
      return { label: 'Backend Offline', color: '#D9534F', bg: '#FDECEA' };
    }
    if (isEmpty || !reading) {
      return { label: 'Awaiting Readings', color: '#C49A2C', bg: '#FFF8E6' };
    }
    if (stale) {
      return { label: 'Sensor Inactive', color: '#E9A34B', bg: '#FEF4E8' };
    }
    return { label: 'Live Telemetry', color: '#2E7D32', bg: '#E7F0E9' };
  })();

  const bottomClearance = useFloatingTabBarClearance();

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[C.green]}
            tintColor={C.green}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>Live Monitoring</Text>
            <Text style={styles.subtitle}>Continuous backend telemetry (5s)</Text>
          </View>

          <View style={[styles.liveBadge, { backgroundColor: connectionStatus.bg }]}>
            <View style={[styles.liveDot, { backgroundColor: connectionStatus.color }]} />
            <Text style={[styles.liveText, { color: connectionStatus.color }]}>
              {connectionStatus.label.toUpperCase()}
            </Text>
          </View>
        </View>

        {/* Offline / Error notice */}
        {error && (
          <View style={styles.errorBanner}>
            <View style={styles.errorTextCol}>
              <Text style={styles.errorTitle}>Live Stream Unavailable</Text>
              <Text style={styles.errorDescription}>{error}</Text>
            </View>
            <View style={styles.errorActions}>
              <Pressable onPress={fetchReading} style={styles.retryButton}>
                <Text style={styles.retryButtonText}>Retry</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Device status */}
        <View style={styles.deviceCard}>
          <View style={styles.deviceIcon}>
            <Text style={styles.deviceIconText}>⚡</Text>
          </View>

          <View style={styles.deviceInfo}>
            <Text style={styles.deviceName}>10W AC Bulb · Single-point</Text>
            <Text style={styles.deviceId}>
              {reading?.deviceId || 'WattWise-ESP32-01'}
            </Text>
          </View>

          <View style={[styles.connectedBadge, { backgroundColor: connectionStatus.bg }]}>
            <Text style={[styles.connectedText, { color: connectionStatus.color }]}>
              {connectionStatus.label}
            </Text>
          </View>
        </View>

        {/* Main power */}
        <View style={styles.mainCard}>
          <Text style={styles.mainLabel}>INSTANTANEOUS POWER</Text>

          {loading && !reading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator color={C.green} size="large" />
              <Text style={styles.loadingText}>Fetching live parameters...</Text>
            </View>
          ) : (
            <>
              <View style={styles.mainValueRow}>
                <Text style={styles.mainValue}>
                  {(reading?.power ?? 0).toFixed(1)}
                </Text>
                <Text style={styles.mainUnit}>W</Text>
              </View>

              <Text style={styles.mainDescription}>
                10W AC Appliance · Real-time telemetry
              </Text>

              <View style={styles.mainDivider} />

              <View style={styles.energyRow}>
                <View>
                  <Text style={styles.energyLabel}>Accumulated energy</Text>
                  <Text style={styles.energyValue}>
                    {formatEnergy(reading?.energy ?? 0)} kWh
                  </Text>
                </View>

                <View style={styles.energyRight}>
                  <Text style={styles.energyLabel}>Power factor</Text>
                  <Text style={styles.energyValue}>
                    {(reading?.powerFactor ?? 0).toFixed(2)}
                  </Text>
                </View>
              </View>
            </>
          )}
        </View>

        {/* Electrical parameters */}
        <Text style={styles.sectionTitle}>Electrical parameters</Text>
        <Text style={styles.sectionSubtitle}>
          Real-time measurements from ESP32 simulator via MongoDB Atlas
        </Text>

        <View style={styles.metricsGrid}>
          <View style={styles.metricCard}>
            <Text style={styles.metricSymbol}>V</Text>
            <Text style={styles.metricLabel}>Voltage</Text>
            <Text style={styles.metricValue}>
              {(reading?.voltage ?? 0).toFixed(1)}
              <Text style={styles.metricUnit}> V</Text>
            </Text>
            <Text style={styles.metricHint}>Supply voltage</Text>
          </View>

          <View style={styles.metricCard}>
            <Text style={styles.metricSymbol}>A</Text>
            <Text style={styles.metricLabel}>Current</Text>
            <Text style={styles.metricValue}>
              {(reading?.current ?? 0).toFixed(3)}
              <Text style={styles.metricUnit}> A</Text>
            </Text>
            <Text style={styles.metricHint}>Load current</Text>
          </View>

          <View style={styles.metricCard}>
            <Text style={styles.metricSymbol}>W</Text>
            <Text style={styles.metricLabel}>Active power</Text>
            <Text style={styles.metricValue}>
              {(reading?.power ?? 0).toFixed(1)}
              <Text style={styles.metricUnit}> W</Text>
            </Text>
            <Text style={styles.metricHint}>Real power</Text>
          </View>

          <View style={styles.metricCard}>
            <Text style={styles.metricSymbol}>PF</Text>
            <Text style={styles.metricLabel}>Power factor</Text>
            <Text style={styles.metricValue}>
              {(reading?.powerFactor ?? 0).toFixed(2)}
            </Text>
            <Text style={styles.metricHint}>Power efficiency</Text>
          </View>
        </View>

        {/* Power graph */}
        <View style={styles.graphCard}>
          <View style={styles.graphHeader}>
            <View>
              <Text style={styles.sectionTitle}>Power activity</Text>
              <Text style={styles.sectionSubtitle}>
                Sequential reading profile
              </Text>
            </View>
            <Text style={styles.graphUnit}>W</Text>
          </View>

          <View style={styles.graph}>
            {liveBars.map((height, index) => (
              <View
                key={index}
                style={[
                  styles.graphBar,
                  { height },
                  index === liveBars.length - 1 && styles.lastBar,
                ]}
              />
            ))}
          </View>

          <View style={styles.graphLabels}>
            <Text style={styles.graphLabel}>Earlier</Text>
            <Text style={styles.graphLabel}>
              {reading?.timestamp
                ? 'Sample: ' +
                  new Date(reading.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : 'Latest sample'}
            </Text>
          </View>
        </View>

        {/* Footer info card */}
        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>System Status</Text>
          <Text style={styles.infoText}>
            Readings are continuously received from the ESP32 telemetry simulator, stored in MongoDB Atlas, and streamed via Node.js on port 5000.
          </Text>
        </View>

        <Text style={styles.footer}>WattWise · Monitor smarter</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: C.background,
  },
  content: {
    paddingHorizontal: 22,
    paddingTop: 15,
    paddingBottom: 35,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 23,
  },
  brand: {
    ...Typography.heading.extraBold,
    fontSize: 24,
    color: C.green,
    letterSpacing: -0.7,
  },
  subtitle: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 12,
    marginTop: 5,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E7F0E9',
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 20,
  },
  liveDot: {
    height: 7,
    width: 7,
    borderRadius: 4,
    backgroundColor: '#48A66B',
  },
  liveText: {
    ...Typography.body.bold,
    color: C.green,
    fontSize: 10,
  },
  errorBanner: {
    backgroundColor: '#FDECEA',
    borderWidth: 1,
    borderColor: '#F5C6CB',
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
  },
  errorTextCol: {
    marginBottom: 10,
  },
  errorTitle: {
    ...Typography.heading.bold,
    color: '#721C24',
    fontSize: 13,
    marginBottom: 3,
  },
  errorDescription: {
    ...Typography.body.regular,
    color: '#721C24',
    fontSize: 11,
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
  },
  retryButton: {
    backgroundColor: C.green,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryButtonText: {
    ...Typography.body.bold,
    color: '#FFFFFF',
    fontSize: 11,
  },
  deviceCard: {
    backgroundColor: C.surface,
    borderRadius: 18,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
    borderWidth: 1,
    borderColor: C.border,
  },
  deviceIcon: {
    height: 40,
    width: 40,
    borderRadius: 14,
    backgroundColor: C.greenLight,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  deviceIconText: {
    fontSize: 18,
  },
  deviceInfo: {
    flex: 1,
  },
  deviceName: {
    ...Typography.heading.bold,
    color: C.text,
    fontSize: 14,
  },
  deviceId: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 11,
    marginTop: 2,
  },
  connectedBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  badgeConnected: {
    backgroundColor: C.greenLight,
  },
  badgeOffline: {
    backgroundColor: '#FDECEA',
  },
  connectedText: {
    ...Typography.body.bold,
    fontSize: 10,
  },
  textConnected: {
    color: C.green,
  },
  textOffline: {
    color: C.red,
  },
  mainCard: {
    backgroundColor: C.surface,
    borderRadius: 22,
    padding: 20,
    marginBottom: 22,
    borderWidth: 1,
    borderColor: C.border,
  },
  mainLabel: {
    ...Typography.body.bold,
    color: C.muted,
    fontSize: 10,
    letterSpacing: 1.2,
  },
  loadingContainer: {
    paddingVertical: 35,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 12,
    marginTop: 10,
  },
  mainValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 10,
  },
  mainValue: {
    ...Typography.number.bold,
    fontSize: 48,
    color: C.green,
    letterSpacing: -1.5,
  },
  mainUnit: {
    ...Typography.number.semiBold,
    fontSize: 18,
    color: C.muted,
    marginLeft: 6,
  },
  mainDescription: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 12,
    marginTop: 4,
  },
  mainDivider: {
    height: 1,
    backgroundColor: C.border,
    marginVertical: 18,
  },
  energyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  energyLabel: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 10,
    marginBottom: 4,
  },
  energyValue: {
    ...Typography.number.bold,
    color: C.green,
    fontSize: 15,
  },
  energyRight: {
    alignItems: 'flex-end',
  },
  sectionTitle: {
    ...Typography.heading.bold,
    fontSize: 16,
    color: C.green,
  },
  sectionSubtitle: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 11,
    marginTop: 3,
    marginBottom: 14,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 22,
  },
  metricCard: {
    width: '48%',
    backgroundColor: C.surface,
    borderRadius: 18,
    padding: 15,
    borderWidth: 1,
    borderColor: C.border,
  },
  metricSymbol: {
    ...Typography.number.bold,
    fontSize: 16,
    color: C.green,
    marginBottom: 6,
  },
  metricLabel: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 10,
    marginBottom: 4,
  },
  metricValue: {
    ...Typography.number.bold,
    fontSize: 18,
    color: C.text,
  },
  metricUnit: {
    ...Typography.number.medium,
    fontSize: 12,
    color: C.muted,
  },
  metricHint: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 9,
    marginTop: 4,
  },
  graphCard: {
    backgroundColor: C.surface,
    borderRadius: 22,
    padding: 18,
    marginBottom: 22,
    borderWidth: 1,
    borderColor: C.border,
  },
  graphHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  graphUnit: {
    ...Typography.body.bold,
    color: C.muted,
    fontSize: 11,
  },
  graph: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 105,
    gap: 6,
    paddingBottom: 6,
  },
  graphBar: {
    flex: 1,
    backgroundColor: '#CCE0D6',
    borderRadius: 4,
    minHeight: 10,
  },
  lastBar: {
    backgroundColor: C.green,
  },
  graphLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  graphLabel: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 10,
  },
  infoCard: {
    backgroundColor: '#F0F5F2',
    borderRadius: 18,
    padding: 16,
    marginBottom: 22,
    borderWidth: 1,
    borderColor: '#DDE8E1',
  },
  infoTitle: {
    ...Typography.heading.bold,
    fontSize: 12,
    color: C.green,
    marginBottom: 4,
  },
  infoText: {
    ...Typography.body.regular,
    color: '#4B6256',
    fontSize: 11,
    lineHeight: 16,
  },
  footer: {
    ...Typography.body.regular,
    textAlign: 'center',
    color: C.muted,
    fontSize: 11,
  },
});
