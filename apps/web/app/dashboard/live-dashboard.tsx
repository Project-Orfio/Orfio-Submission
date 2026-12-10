'use client';

import { useDashboardSnapshot } from '../lib/use-dashboard-snapshot';
import { DashboardView } from './dashboard-view';

export function LiveDashboard({ showDemoLink }: { showDemoLink: boolean }) {
  const { snapshot, connection, refreshing, refresh } = useDashboardSnapshot();

  return <DashboardView snapshot={snapshot} connection={connection} refreshing={refreshing}
    onRefresh={refresh} showDemoLink={showDemoLink} />;
}
