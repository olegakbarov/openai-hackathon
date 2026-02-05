import * as si from "systeminformation";

// ── Types ──────────────────────────────────────────────────────────

export interface MetricSnapshot {
  timestamp: number;
  cpuLoad: number;
  memoryPercent: number;
  disks: Record<string, number>;   // mount → percent used
  networkRx: number;               // bytes/sec
  networkTx: number;               // bytes/sec
}

export type MetricPath =
  | "cpu.load"
  | "memory.percent"
  | "network.rx"
  | "network.tx"
  | `disk.${string}.percent`;

export type TrendDirection = "rising" | "falling" | "stable";

export interface TrendResult {
  metric: string;
  min: number;
  max: number;
  avg: number;
  current: number;
  direction: TrendDirection;
  datapoints: number;
}

// ── Ring buffer ────────────────────────────────────────────────────

const MAX_SNAPSHOTS = 300;
const INTERVAL_MS = 10_000;

class MetricHistory {
  private buffer: MetricSnapshot[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.collect(), INTERVAL_MS);
    // Collect immediately on start
    void this.collect();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  get isRunning() {
    return this.timer !== null;
  }

  get size() {
    return this.buffer.length;
  }

  private async collect() {
    try {
      const [load, mem, fs, netStats] = await Promise.all([
        si.currentLoad(),
        si.mem(),
        si.fsSize(),
        si.networkStats(),
      ]);

      const disks: Record<string, number> = {};
      if (Array.isArray(fs)) {
        for (const f of fs) {
          if (f.mount && f.use != null) {
            disks[f.mount] = f.use;
          }
        }
      }

      let rx = 0;
      let tx = 0;
      if (Array.isArray(netStats)) {
        for (const n of netStats) {
          rx += n.rx_sec ?? 0;
          tx += n.tx_sec ?? 0;
        }
      }

      const snapshot: MetricSnapshot = {
        timestamp: Date.now(),
        cpuLoad: load.currentLoad ?? 0,
        memoryPercent: mem.total > 0 ? (mem.used / mem.total) * 100 : 0,
        disks,
        networkRx: rx,
        networkTx: tx,
      };

      this.buffer.push(snapshot);
      if (this.buffer.length > MAX_SNAPSHOTS) {
        this.buffer.shift();
      }
    } catch {
      // Silently skip failed collections
    }
  }

  getRange(lastMinutes: number = 5): MetricSnapshot[] {
    const cutoff = Date.now() - lastMinutes * 60_000;
    return this.buffer.filter((s) => s.timestamp >= cutoff);
  }

  getLatest(): MetricSnapshot | undefined {
    return this.buffer[this.buffer.length - 1];
  }

  extractValues(snapshots: MetricSnapshot[], metric: MetricPath): number[] {
    return snapshots.map((s) => this.readMetric(s, metric)).filter((v) => v != null);
  }

  private readMetric(snapshot: MetricSnapshot, metric: MetricPath): number {
    switch (metric) {
      case "cpu.load":
        return snapshot.cpuLoad;
      case "memory.percent":
        return snapshot.memoryPercent;
      case "network.rx":
        return snapshot.networkRx;
      case "network.tx":
        return snapshot.networkTx;
      default: {
        // disk.<mount>.percent
        const match = metric.match(/^disk\.(.+)\.percent$/);
        if (match) {
          return snapshot.disks[match[1]] ?? 0;
        }
        return 0;
      }
    }
  }

  getTrend(metric: MetricPath, lastMinutes: number = 5): TrendResult {
    const snapshots = this.getRange(lastMinutes);
    const values = this.extractValues(snapshots, metric);

    if (values.length === 0) {
      return {
        metric,
        min: 0,
        max: 0,
        avg: 0,
        current: 0,
        direction: "stable",
        datapoints: 0,
      };
    }

    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const current = values[values.length - 1];

    let direction: TrendDirection = "stable";
    if (values.length >= 3) {
      const recentHalf = values.slice(Math.floor(values.length / 2));
      const olderHalf = values.slice(0, Math.floor(values.length / 2));
      const recentAvg = recentHalf.reduce((a, b) => a + b, 0) / recentHalf.length;
      const olderAvg = olderHalf.reduce((a, b) => a + b, 0) / olderHalf.length;
      const diff = recentAvg - olderAvg;
      const threshold = Math.max(avg * 0.05, 0.5); // 5% of avg or 0.5 absolute
      if (diff > threshold) direction = "rising";
      else if (diff < -threshold) direction = "falling";
    }

    return { metric, min, max, avg, current, direction, datapoints: values.length };
  }
}

// ── Singleton ──────────────────────────────────────────────────────

export const metricHistory = new MetricHistory();
