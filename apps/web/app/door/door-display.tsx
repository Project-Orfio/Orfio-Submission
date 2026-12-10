import {
  Ban, CircleAlert, CircleCheck, CreditCard, DoorOpen, Nfc,
  Timer, TimerOff, UserRoundMinus, Users, WifiOff,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Image from 'next/image';
import type { DoorOutcome, DoorStatus } from '@orfio/contracts';
import type { ReactNode } from 'react';
import { doorCopy } from './door-copy';

const statusIcons = {
  ready: Nfc,
  identity_pending: Timer,
  accepted: CircleCheck,
  rfid_attendance_recorded: CircleCheck,
  rfid_no_credit: CircleCheck,
  allowed_no_credit: DoorOpen,
  entry_blocked: Ban,
  room_full: Users,
  unknown_card: CreditCard,
  scan_expired: TimerOff,
  unidentified_entry: UserRoundMinus,
  device_offline: WifiOff,
  system_error: CircleAlert,
} satisfies Record<DoorStatus, LucideIcon>;

export function DoorDisplay({ outcome, simulated = false, children }: { outcome: DoorOutcome; simulated?: boolean; children?: ReactNode }) {
  const { status } = outcome;
  const message = doorCopy.statuses[status];
  const StatusIcon = statusIcons[status];

  return (
    <div className="door-page bg-canvas text-foreground">
      <header className="door-header">
        <div className="door-wrap flex flex-wrap items-center justify-between gap-4">
          <picture className="door-brand">
            <source
              media="(forced-colors: active) and (prefers-color-scheme: light)"
              srcSet="/brand/orfio-horizontal-light.svg"
            />
            <Image
              src="/brand/orfio-horizontal-dark.svg"
              alt={doorCopy.brand}
              width={134}
              height={40}
              loading="eager"
              unoptimized
            />
          </picture>
          <span className="door-surface-name text-muted">{simulated ? doorCopy.demoLabel : doorCopy.title}</span>
        </div>
      </header>

      <main className="door-wrap door-main">
        <section className="door-panel bg-panel rounded-panel shadow-panel" data-tone={message.tone} aria-labelledby="door-status-title">
          <div className="door-announcement" role="status" aria-live="polite" aria-atomic="true">
            <div className="door-panel-content" key={status}>
              <div className="door-status-copy">
                <h1 id="door-status-title">{message.title}</h1>
                {outcome.welcome && <p>Welcome, {outcome.welcome}.</p>}
                <p className="text-muted">{message.detail}</p>
              </div>
              <div className="door-status-symbol" aria-hidden="true">
                <StatusIcon strokeWidth={1.65} />
              </div>
            </div>
          </div>
        </section>
        {children}
      </main>
    </div>
  );
}
