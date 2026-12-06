import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { useFocusEffect, useRouter } from "expo-router";

import {
  formatCost,
  formatEnergy,
  formatTimestamp,
  getLatestReading,
  getReadingHistory,
  isReadingStale,
  TARIFF_RATE,
} from "@/services/api";
import { DailyUsageItem, Reading } from "@/services/types";
import { useFloatingTabBarClearance } from "@/components/floating-tab-bar";
import { Typography } from "@/constants/typography";
import { useProfile } from "@/contexts/profile-context";

const C = {
  background: "#F5F7F2",
  surface: "#FFFFFF",
  green: "#123D32",
  greenLight: "#E7F0E9",
  lime: "#B7E36A",
  text: "#26352F",
  muted: "#87918A",
  border: "#E9EDE7",
  orange: "#E9A34B",
  red: "#D9534F",
};

/**
 * Builds the last 7 calendar days ending today from aggregated backend history data.
 */
function buildLast7Days(aggregated: any[] = []): { items: DailyUsageItem[]; maxUsage: number; hasData: boolean } {
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const items: DailyUsageItem[] = [];
  const now = new Date();

  const aggMap = new Map<string, number>();
  for (const agg of aggregated) {
    if (agg.timeKey) {
      const dateKey = String(agg.timeKey).substring(0, 10);
      aggMap.set(dateKey, Number(agg.energyKWh) || 0);
    }
  }

  let totalFound = 0;
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dateKey = d.toISOString().substring(0, 10);
    const day = dayNames[d.getDay()];
    const energy = aggMap.get(dateKey) || 0;
    if (energy > 0) totalFound += energy;

    items.push({
      day,
      dateKey,
      energy,
      count: 0,
    });
  }

  const maxUsage = Math.max(...items.map((i) => i.energy), 0);
  return {
    items,
    maxUsage: maxUsage > 0 ? maxUsage : 1,
    hasData: totalFound > 0,
  };
}

export default function HomeScreen() {
  const router = useRouter();
  const { displayName, initials } = useProfile();

  const [reading, setReading] = useState<Reading | null>(null);
  const [recentHistory, setRecentHistory] = useState<Reading[]>([]);
  const [dailyUsage, setDailyUsage] = useState<DailyUsageItem[]>([]);
  const [maxUsage, setMaxUsage] = useState<number>(1);
  const [hasWeeklyData, setHasWeeklyData] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isEmpty, setIsEmpty] = useState<boolean>(false);

  // Prevent overlapping concurrent API calls
  const isFetchingRef = useRef<boolean>(false);
  const readingRef = useRef<Reading | null>(null);
  readingRef.current = reading;

  const fetchDashboardData = useCallback(async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    try {
      const [latestRes, historyRes] = await Promise.all([
        getLatestReading(),
        getReadingHistory({ limit: 30, aggregate: "daily" }),
      ]);

      // 1. Process latest sensor reading
      if (latestRes.error) {
        setError(latestRes.error);
        setIsEmpty(false);
      } else if (latestRes.isEmpty) {
        setReading(null);
        setIsEmpty(true);
        setError(null);
      } else {
        setReading(latestRes.data);
        setError(null);
        setIsEmpty(false);
      }

      // 2. Process historical readings & weekly consumption
      if (!historyRes.error && historyRes.data) {
        // Reverse so the newest readings appear at the top of recent activity
        const recentReadings = [...historyRes.data].reverse().slice(0, 5);
        setRecentHistory(recentReadings);

        const { items, maxUsage: maxVal, hasData } = buildLast7Days(historyRes.aggregated || []);
        setDailyUsage(items);
        setMaxUsage(maxVal);
        setHasWeeklyData(hasData);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to communicate with backend");
    } finally {
      isFetchingRef.current = false;
    }
  }, []);

  // Strict 5-second polling cadence while the dashboard screen is active
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      (async () => {
        if (!readingRef.current) {
          setLoading(true);
        }
        await fetchDashboardData();
        if (isMounted) setLoading(false);
      })();

      const intervalId = setInterval(() => {
        fetchDashboardData();
      }, 5000);

      return () => {
        isMounted = false;
        clearInterval(intervalId);
      };
    }, [fetchDashboardData])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchDashboardData();
    setRefreshing(false);
  }, [fetchDashboardData]);

  // Evaluate live connection & staleness
  const isStale = isReadingStale(reading?.timestamp);
  const isOnline = !error && reading !== null && !isStale;
  const bottomClearance = useFloatingTabBarClearance();

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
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
            <Text style={styles.brand}>
              WattWise<Text style={styles.brandDot}>.</Text>
            </Text>
            <Text style={styles.greeting}>Your energy at a glance</Text>
          </View>

          <Pressable
            onPress={() => router.push("/profile")}
            style={({ pressed }) => [styles.profile, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityLabel={`View Profile for ${displayName}`}
          >
            <Text style={styles.profileText}>{initials}</Text>
          </Pressable>
        </View>

        {/* Real-time Connection Status Indicator */}
        <View style={styles.connectionRow}>
          <View style={styles.connectionLeft}>
            <View
              style={[
                styles.onlineDot,
                loading && !reading
                  ? styles.dotLoading
                  : error
                  ? styles.dotOffline
                  : isEmpty
                  ? styles.dotEmpty
                  : isStale
                  ? styles.dotStale
                  : styles.dotOnline,
              ]}
            />
            <Text style={styles.connectionText}>
              {loading && !reading
                ? "Connecting to Backend..."
                : error
                ? "Backend Offline"
                : isEmpty
                ? "Online · Awaiting Readings"
                : isStale
                ? "Online · Telemetry Idle"
                : "Online · Live Telemetry"}
            </Text>
          </View>
          <Text style={styles.deviceId}>
            {error
              ? "Disconnected"
              : isEmpty
              ? "WattWise-ESP32-01"
              : reading?.deviceId || "WattWise-ESP32-01"}
          </Text>
        </View>

        {/* Error notification banner if backend is unreachable */}
        {error && (
          <View style={styles.errorBanner}>
            <View style={styles.errorTextCol}>
              <Text style={styles.errorTitle}>Cannot connect to backend</Text>
              <Text style={styles.errorDescription}>
                {error}. Verify backend is running on http://192.168.10.94:5000.
              </Text>
            </View>
            <View style={styles.errorActions}>
              <Pressable onPress={fetchDashboardData} style={styles.retryButton}>
                <Text style={styles.retryButtonText}>Retry Connection</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Empty state banner when backend connected but MongoDB has 0 readings */}
        {isEmpty && !loading && (
          <View style={styles.emptyBanner}>
            <Text style={styles.emptyTitle}>No sensor readings yet</Text>
            <Text style={styles.emptyDescription}>
              Connected to backend. The continuous telemetry service generates 10W AC appliance readings every 5 seconds.
            </Text>
            <View style={styles.emptyActions}>
              <Pressable onPress={fetchDashboardData} style={styles.retryButton}>
                <Text style={styles.retryButtonText}>Refresh</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Main 10W Appliance Power Card */}
        <View style={styles.powerCard}>
          <View style={styles.cardTop}>
            <Text style={styles.powerLabel}>CURRENT POWER</Text>
            <View
              style={[
                styles.liveBadge,
                error
                  ? { backgroundColor: "#4A2222" }
                  : isEmpty
                  ? { backgroundColor: "#283E38" }
                  : isStale || (loading && !reading)
                  ? { backgroundColor: "#4A3B22" }
                  : {},
              ]}
            >
              <View
                style={[
                  styles.liveDot,
                  error
                    ? { backgroundColor: C.red }
                    : isEmpty
                    ? { backgroundColor: "#A0B0A8" }
                    : isStale || (loading && !reading)
                    ? { backgroundColor: C.orange }
                    : {},
                ]}
              />
              <Text
                style={[
                  styles.liveText,
                  error
                    ? { color: C.red }
                    : isEmpty
                    ? { color: "#A0B0A8" }
                    : isStale || (loading && !reading)
                    ? { color: C.orange }
                    : {},
                ]}
              >
                {loading && !reading
                  ? "CONNECTING"
                  : error
                  ? "OFFLINE"
                  : isEmpty
                  ? "WAITING"
                  : isStale
                  ? "STALE"
                  : "LIVE"}
              </Text>
            </View>
          </View>

          {loading && !reading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator color={C.lime} size="large" />
              <Text style={styles.loadingText}>Fetching live telemetry from backend...</Text>
            </View>
          ) : isEmpty || !reading ? (
            <>
              <View style={styles.powerValueRow}>
                <Text style={styles.powerValue}>--</Text>
                <Text style={styles.powerUnit}>W</Text>
              </View>

              <Text style={styles.powerDescription}>
                10W AC Appliance · Awaiting telemetry
              </Text>

              <View style={styles.powerDivider} />

              <View style={styles.powerFooter}>
                <View>
                  <Text style={styles.footerLabel}>Voltage</Text>
                  <Text style={styles.footerValue}>-- V</Text>
                </View>
                <View>
                  <Text style={styles.footerLabel}>Current</Text>
                  <Text style={styles.footerValue}>-- A</Text>
                </View>
                <View>
                  <Text style={styles.footerLabel}>Power factor</Text>
                  <Text style={styles.footerValue}>--</Text>
                </View>
                <View>
                  <Text style={styles.footerLabel}>Frequency</Text>
                  <Text style={styles.footerValue}>-- Hz</Text>
                </View>
              </View>
            </>
          ) : (
            <>
              <View style={styles.powerValueRow}>
                <Text style={styles.powerValue}>
                  {Number(reading.power || 0).toFixed(1)}
                </Text>
                <Text style={styles.powerUnit}>W</Text>
              </View>

              <Text style={styles.powerDescription}>
                10W AC Appliance · Active power consumption
              </Text>

              <View style={styles.powerDivider} />

              <View style={styles.powerFooter}>
                <View>
                  <Text style={styles.footerLabel}>Voltage</Text>
                  <Text style={styles.footerValue}>
                    {(reading.voltage ?? 230).toFixed(1)} V
                  </Text>
                </View>
                <View>
                  <Text style={styles.footerLabel}>Current</Text>
                  <Text style={styles.footerValue}>
                    {(reading.current ?? 0.0435).toFixed(4)} A
                  </Text>
                </View>
                <View>
                  <Text style={styles.footerLabel}>Power factor</Text>
                  <Text style={styles.footerValue}>
                    {(reading.powerFactor ?? 0.99).toFixed(2)}
                  </Text>
                </View>
                <View>
                  <Text style={styles.footerLabel}>Frequency</Text>
                  <Text style={styles.footerValue}>
                    {(reading.frequency ?? 60.0).toFixed(1)} Hz
                  </Text>
                </View>
              </View>
            </>
          )}
        </View>

        {/* Today's summary */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Today's summary</Text>
          <Text style={styles.todayText}>Today</Text>
        </View>

        <View style={styles.summaryRow}>
          <View style={styles.summaryCard}>
            <View style={styles.summaryIcon}>
              <Text style={styles.iconText}>ϟ</Text>
            </View>
            <Text style={styles.summaryLabel}>Energy used</Text>
            <Text style={styles.summaryValue}>
              {reading ? formatEnergy(reading.energy) : "--"}
              <Text style={styles.summaryUnit}> kWh</Text>
            </Text>
            <Text style={styles.summaryHint}>
              {reading ? "Cumulative appliance energy" : "No telemetry recorded"}
            </Text>
          </View>

          <View style={styles.summaryCard}>
            <View style={[styles.summaryIcon, styles.costIcon]}>
              <Text style={styles.costIconText}>৳</Text>
            </View>
            <Text style={styles.summaryLabel}>Estimated cost</Text>
            <Text style={styles.summaryValue}>
              {reading ? formatCost(reading.energy) : "--"}
              <Text style={styles.summaryUnit}> ৳</Text>
            </Text>
            <Text style={styles.summaryHint}>At ৳{TARIFF_RATE} / kWh</Text>
          </View>
        </View>

        {/* Weekly chart (Based strictly on actual backend daily aggregation) */}
        <View style={styles.chartCard}>
          <View style={styles.chartHeader}>
            <View>
              <Text style={styles.sectionTitle}>Energy consumption</Text>
              <Text style={styles.chartSubtitle}>Last 7 days (Daily kWh)</Text>
            </View>
            <Text style={styles.chartUnit}>kWh</Text>
          </View>

          {hasWeeklyData ? (
            <View style={styles.chart}>
              {dailyUsage.map((item, index) => {
                const isToday = index === dailyUsage.length - 1;
                const height = maxUsage > 0 ? (item.energy / maxUsage) * 112 : 0;
                const displayVal =
                  item.energy > 0
                    ? item.energy < 0.01
                      ? item.energy.toFixed(3)
                      : item.energy.toFixed(2)
                    : "0";

                return (
                  <View key={item.dateKey} style={styles.barColumn}>
                    <Text style={styles.barValue}>{displayVal}</Text>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.bar,
                          { height: Math.max(height, item.energy > 0 ? 8 : 0) },
                          isToday && styles.activeBar,
                        ]}
                      />
                    </View>
                    <Text style={[styles.barDay, isToday && styles.activeDay]}>
                      {item.day}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={styles.chartEmptyContainer}>
              <Text style={styles.chartEmptyText}>Awaiting weekly consumption data</Text>
              <Text style={styles.chartEmptySubtext}>
                Daily usage columns will appear here as your 10W bulb records continuous readings.
              </Text>
            </View>
          )}
        </View>

        {/* Recent activity (Derived strictly from actual recent MongoDB records) */}
        <View style={styles.activityHeader}>
          <Text style={styles.sectionTitle}>Recent activity</Text>
          <Text style={styles.activityCount}>
            {reading?.timestamp
              ? "Last updated " + formatTimestamp(reading.timestamp).time
              : "Status"}
          </Text>
        </View>

        <View style={styles.activityCard}>
          {recentHistory.length > 0 ? (
            recentHistory.map((item) => (
              <View key={item._id || item.timestamp} style={styles.activityRow}>
                <View style={styles.activityIcon}>
                  <Text style={styles.activityIconText}>ϟ</Text>
                </View>

                <View style={styles.activityDetails}>
                  <Text style={styles.activityTitle}>
                    {item.deviceId || "WattWise-ESP32-01"}
                  </Text>
                  <Text style={styles.activityTime}>
                    {formatTimestamp(item.timestamp).date}, {formatTimestamp(item.timestamp).time}
                  </Text>
                </View>

                <View style={styles.activityValueContainer}>
                  <Text style={styles.activityValue}>{Number(item.power || 0).toFixed(1)} W</Text>
                  <Text style={styles.activitySubValue}>
                    {Number(item.voltage || 230).toFixed(0)}V · {Number(item.current || 0.0435).toFixed(3)}A
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <View style={styles.activityRow}>
              <View style={styles.activityIcon}>
                <Text style={styles.activityIconText}>○</Text>
              </View>
              <View style={styles.activityDetails}>
                <Text style={styles.activityTitle}>No recent activity yet</Text>
                <Text style={styles.activityTime}>Awaiting ESP32 transmission</Text>
              </View>
              <Text style={styles.activityValue}>-- W</Text>
            </View>
          )}
        </View>

        <Text style={styles.bottomNote}>
          WattWise · Smarter energy awareness
        </Text>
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
    paddingTop: 12,
    paddingBottom: 35,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 22,
  },
  brand: {
    ...Typography.heading.extraBold,
    fontSize: 27,
    color: C.green,
    letterSpacing: -1,
  },
  brandDot: {
    color: "#9ACB4D",
  },
  greeting: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 13,
    marginTop: 3,
  },
  profile: {
    height: 42,
    width: 42,
    borderRadius: 15,
    backgroundColor: C.greenLight,
    justifyContent: "center",
    alignItems: "center",
  },
  profileText: {
    ...Typography.heading.bold,
    fontSize: 15,
    color: C.green,
  },
  connectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 17,
  },
  connectionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: "#48A66B",
  },
  dotOffline: {
    backgroundColor: C.red,
  },
  dotStale: {
    backgroundColor: C.orange,
  },
  dotLoading: {
    backgroundColor: "#E9A34B",
  },
  dotEmpty: {
    backgroundColor: "#7A8F9E",
  },
  connectionText: {
    ...Typography.body.semiBold,
    color: C.text,
    fontSize: 12,
  },
  deviceId: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 11,
  },
  errorBanner: {
    backgroundColor: "#FDECEA",
    borderWidth: 1,
    borderColor: "#F5C6CB",
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
  },
  errorTextCol: {
    marginBottom: 10,
  },
  errorTitle: {
    ...Typography.heading.bold,
    color: "#721C24",
    fontSize: 13,
    marginBottom: 3,
  },
  errorDescription: {
    ...Typography.body.regular,
    color: "#721C24",
    fontSize: 11,
  },
  errorActions: {
    flexDirection: "row",
    gap: 10,
  },
  emptyBanner: {
    backgroundColor: "#F0F4F8",
    borderWidth: 1,
    borderColor: "#D2DEE8",
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
  },
  emptyTitle: {
    ...Typography.heading.bold,
    color: "#2C4A6F",
    fontSize: 13,
    marginBottom: 3,
  },
  emptyDescription: {
    ...Typography.body.regular,
    color: "#4A627E",
    fontSize: 11,
    marginBottom: 10,
  },
  emptyActions: {
    flexDirection: "row",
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
    color: "#FFFFFF",
    fontSize: 11,
  },
  powerCard: {
    backgroundColor: C.green,
    borderRadius: 25,
    padding: 22,
    marginBottom: 27,
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  powerLabel: {
    ...Typography.body.bold,
    color: "#B6C9BE",
    fontSize: 10,
    letterSpacing: 1.4,
  },
  liveBadge: {
    backgroundColor: "#285447",
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  liveDot: {
    backgroundColor: C.lime,
    height: 6,
    width: 6,
    borderRadius: 3,
  },
  liveText: {
    ...Typography.body.bold,
    color: C.lime,
    fontSize: 9,
    letterSpacing: 1,
  },
  loadingContainer: {
    paddingVertical: 35,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    ...Typography.body.regular,
    color: "#B6C9BE",
    fontSize: 12,
    marginTop: 10,
  },
  powerValueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    marginTop: 15,
  },
  powerValue: {
    ...Typography.number.bold,
    fontSize: 54,
    color: "#FFFFFF",
    letterSpacing: -2,
  },
  powerUnit: {
    ...Typography.number.medium,
    fontSize: 19,
    color: "#D0DDD5",
    marginLeft: 7,
  },
  powerDescription: {
    ...Typography.body.regular,
    color: "#B6C9BE",
    fontSize: 12,
    marginTop: 1,
  },
  powerDivider: {
    height: 1,
    backgroundColor: "#45665A",
    marginVertical: 20,
  },
  powerFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  footerLabel: {
    ...Typography.body.regular,
    color: "#B6C9BE",
    fontSize: 10,
    marginBottom: 7,
  },
  footerValue: {
    ...Typography.number.bold,
    color: "#FFFFFF",
    fontSize: 15,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  sectionTitle: {
    ...Typography.heading.bold,
    fontSize: 17,
    color: C.green,
  },
  todayText: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 12,
  },
  summaryRow: {
    flexDirection: "row",
    gap: 13,
    marginBottom: 27,
  },
  summaryCard: {
    flex: 1,
    backgroundColor: C.surface,
    borderRadius: 22,
    padding: 17,
    borderWidth: 1,
    borderColor: C.border,
  },
  summaryIcon: {
    height: 38,
    width: 38,
    borderRadius: 13,
    backgroundColor: C.greenLight,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 14,
  },
  costIcon: {
    backgroundColor: "#FBF3E8",
  },
  iconText: {
    fontSize: 17,
    color: C.green,
    fontWeight: "800",
  },
  costIconText: {
    fontSize: 16,
    color: C.orange,
    fontWeight: "700",
  },
  summaryLabel: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 11,
    marginBottom: 6,
  },
  summaryValue: {
    ...Typography.number.bold,
    fontSize: 20,
    color: C.green,
    letterSpacing: -0.5,
  },
  summaryUnit: {
    ...Typography.number.semiBold,
    fontSize: 13,
    color: C.muted,
  },
  summaryHint: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 10,
    marginTop: 6,
  },
  chartCard: {
    backgroundColor: C.surface,
    borderRadius: 22,
    padding: 19,
    marginBottom: 27,
    borderWidth: 1,
    borderColor: C.border,
  },
  chartHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 18,
  },
  chartSubtitle: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 11,
    marginTop: 3,
  },
  chartUnit: {
    ...Typography.body.bold,
    color: C.muted,
    fontSize: 11,
  },
  chart: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    height: 148,
    paddingTop: 10,
  },
  barColumn: {
    alignItems: "center",
    flex: 1,
  },
  barValue: {
    ...Typography.number.semiBold,
    fontSize: 8,
    color: C.muted,
    marginBottom: 6,
  },
  barTrack: {
    height: 112,
    width: 14,
    backgroundColor: "#EEF2EB",
    borderRadius: 7,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  bar: {
    backgroundColor: "#8EB9A0",
    borderRadius: 7,
    width: "100%",
  },
  activeBar: {
    backgroundColor: C.green,
  },
  barDay: {
    ...Typography.body.semiBold,
    fontSize: 10,
    color: C.muted,
    marginTop: 8,
  },
  activeDay: {
    ...Typography.body.bold,
    color: C.green,
  },
  chartEmptyContainer: {
    height: 120,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 16,
  },
  chartEmptyText: {
    ...Typography.heading.bold,
    fontSize: 13,
    color: C.green,
    marginBottom: 6,
    textAlign: "center",
  },
  chartEmptySubtext: {
    ...Typography.body.regular,
    fontSize: 11,
    color: C.muted,
    textAlign: "center",
    lineHeight: 16,
  },
  activityHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  activityCount: {
    ...Typography.body.regular,
    color: C.muted,
    fontSize: 11,
  },
  activityCard: {
    backgroundColor: C.surface,
    borderRadius: 22,
    padding: 7,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: C.border,
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 13,
  },
  activityIcon: {
    height: 38,
    width: 38,
    borderRadius: 13,
    backgroundColor: C.greenLight,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
  },
  activityIconText: {
    fontSize: 14,
    color: C.green,
  },
  activityDetails: {
    flex: 1,
  },
  activityTitle: {
    ...Typography.heading.bold,
    fontSize: 13,
    color: C.green,
    marginBottom: 3,
  },
  activityTime: {
    ...Typography.body.regular,
    fontSize: 11,
    color: C.muted,
  },
  activityValueContainer: {
    alignItems: "flex-end",
  },
  activityValue: {
    ...Typography.number.bold,
    fontSize: 12,
    color: C.green,
  },
  activitySubValue: {
    ...Typography.body.regular,
    fontSize: 10,
    color: C.muted,
    marginTop: 2,
  },
  bottomNote: {
    ...Typography.body.regular,
    textAlign: "center",
    color: C.muted,
    fontSize: 11,
    marginTop: 6,
  },
});

