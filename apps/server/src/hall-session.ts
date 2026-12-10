import { HallCommandService } from './hall-command-service.js';
import type { HallServiceResult } from './hall-command-service.js';
import { HallMqttTransport } from './hall-mqtt-transport.js';

type Config = ConstructorParameters<typeof HallMqttTransport>[0];
type Target = Parameters<HallCommandService['setLight']>[0];

/**
 * Internal lifecycle owner; not registered with production startup or HTTP.
 * Every fresh connection requires explicit local readiness confirmation.
 * The confirmation is a caller boundary, not physical feedback, authentication
 * or a claim that any output is safe. The physical adapter remains disabled.
 */
export class HallSession {
  private readonly service: HallCommandService;
  private transport?: HallMqttTransport;
  private opening = false;
  private ready = false;
  private confirmed = false;
  private active = false;
  private closing?: Promise<void>;

  constructor(private readonly config: Config) {
    this.config = { ...config };
    this.service = new HallCommandService(config.deviceId, config.actuatorId);
  }

  async open(): Promise<void> {
    if (this.transport || this.opening || this.active || this.closing) {
      throw new Error('Previous Hall session must be closed and drained');
    }
    this.opening = true;
    this.confirmed = false;
    this.ready = false;
    let transport: HallMqttTransport | undefined;
    try {
      const candidate = new HallMqttTransport(this.config, () => {
        if (this.transport !== candidate) return;
        this.ready = false;
        this.confirmed = false;
        this.service.detach();
        // Retain the retired connection until close/drain has completed.
      });
      transport = candidate;
      this.transport = candidate;
      await candidate.start();
      if (this.transport !== candidate) throw new Error('Hall session closed during startup');
      this.service.attach(candidate);
      this.ready = true;
    } catch (error) {
      if (transport) await this.close();
      throw error;
    } finally {
      this.opening = false;
    }
  }

  /**
   * Only an independently authorized local operator may invoke this after
   * checking actual readiness and resolving any uncertain previous operation.
   * Nothing in the transport or broker automatically calls it.
   */
  confirmLocalReadiness(): boolean {
    if (!this.ready || this.active || this.opening || this.closing || !this.transport) return false;
    this.service.clearUncertaintyAfterLocalReconciliation();
    this.confirmed = true;
    return true;
  }

  async setLight(state: Target): Promise<HallServiceResult> {
    if (state !== 'on' && state !== 'off') throw new Error('Expected explicit on or off');
    if (this.active) return { status: 'busy' };
    if (!this.ready || this.closing) return { status: 'unavailable' };
    if (!this.confirmed) return { status: 'reconciliation_required' };
    this.active = true;
    try {
      const result = await this.service.setLight(state);
      // A failed terminal ACK is historical, not proof that no motion occurred.
      // Require local confirmation after any non-success before another command.
      if (result.status !== 'succeeded') this.confirmed = false;
      return result;
    } finally {
      this.active = false;
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.ready = false;
    this.confirmed = false;
    const transport = this.transport;
    if (!transport) return Promise.resolve();
    this.service.detach();
    const ending = transport.close().finally(() => {
      if (this.transport === transport) this.transport = undefined;
      this.closing = undefined;
    });
    this.closing = ending;
    return ending;
  }
}
