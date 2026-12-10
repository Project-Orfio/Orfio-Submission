import { dashboardSnapshotSchema } from '@orfio/contracts';
import { readDashboardSnapshot } from '@orfio/db';
import Fastify from 'fastify';
import { AttendanceEngine } from './attendance-engine.js';
import { DeviceGateway } from './device-gateway.js';
import type { DoorFeedbackFeed } from './door-feedback.js';
import { GateMqttTransport } from './gate-mqtt-transport.js';
import type { DeviceHealthMonitor } from './device-health.js';
import type { GateMqttConfig } from './mqtt-config.js';

interface ServerOptions {
  dashboardDatabasePath?: string;
  now?: () => Date;
  gateMqtt?: GateMqttConfig;
  doorFeedback?: DoorFeedbackFeed;
  deviceHealth?: DeviceHealthMonitor;
  attendanceEngine?: AttendanceEngine;
}

const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const localPeers = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function createServer({ dashboardDatabasePath, now = () => new Date(), gateMqtt, doorFeedback, deviceHealth, attendanceEngine }: ServerOptions = {}) {
  if (deviceHealth && !gateMqtt) throw new Error('Device health requires Gate MQTT');
  const server = Fastify();

  if (gateMqtt) {
    if (!dashboardDatabasePath) throw new Error('Gate MQTT requires ORFIO_DASHBOARD_DB_PATH');

    const engine = attendanceEngine ?? new AttendanceEngine(dashboardDatabasePath, undefined, gateMqtt.strictGateId);
    const transport = new GateMqttTransport(gateMqtt, {
      health: deviceHealth,
      onSubscriptionStarting() {
        engine.invalidatePendingIdentity();
        doorFeedback?.availability('device_offline');
      },
      onGateBoundary(deviceId) {
        engine.invalidateGateIdentity(deviceId);
        doorFeedback?.invalidateGateIdentity(deviceId);
      },
      report(notice) {
        if (notice === 'connected') {
          doorFeedback?.subscriptionConnected();
        } else {
          console.warn(`Gate MQTT: ${notice}`);
          doorFeedback?.availability(notice === 'event persistence failed' ? 'system_error' : 'device_offline');
        }
      },
    });
    const gateway = new DeviceGateway(transport, {
      now: () => now().getTime(),
      onEvent: (message) => {
        const { deviceId } = message.event;
        if (message.event.type === 'gate.session.started') {
          if (engine.recordGateSession(message)) doorFeedback?.invalidateGateIdentity(deviceId);
        } else if (message.event.type === 'device.boot') {
          if (engine.recordGateBoot(message)) doorFeedback?.boot(deviceId);
        } else {
          const result = engine.process(message);
          if (result.status === 'ignored' && message.event.type === 'rfid.scanned') doorFeedback?.invalidateGateIdentity(deviceId);
          else doorFeedback?.committed(deviceId, result);
        }
      },
    });

    server.addHook('onReady', async () => {
      try {
        readDashboardSnapshot(dashboardDatabasePath, now().toISOString());
      } catch {
        throw new Error('Gate MQTT requires an initialized Orfio database');
      }
      transport.start();
    });
    server.addHook('onClose', async () => {
      gateway.close();
      await transport.close();
    });
  }

  server.get('/health', async () => ({ status: 'ok' }));

  server.get('/dashboard/snapshot', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Cross-Origin-Resource-Policy', 'same-origin');
    const peer = request.raw.socket.remoteAddress;
    if (!peer || !localPeers.has(peer) || !localHost.test(request.headers.host ?? '')) {
      return reply.code(403).send({ error: 'Dashboard access is limited to this computer' });
    }
    if (!dashboardDatabasePath) {
      return reply.code(503).send({ error: 'Dashboard database unavailable' });
    }
    try {
      const snapshot = readDashboardSnapshot(dashboardDatabasePath, now().toISOString());
      return dashboardSnapshotSchema.parse({
        ...snapshot, deviceTelemetry: deviceHealth?.snapshot() ?? snapshot.deviceTelemetry,
      });
    } catch (error) {
      request.log.error({ err: error }, 'Could not read dashboard snapshot');
      return reply.code(503).send({ error: 'Dashboard database unavailable' });
    }
  });

  return server;
}
