'use client';

import { useDashboardSnapshot } from '../lib/use-dashboard-snapshot';
import { VisualizerView } from './visualizer-view';

export function LiveVisualizer({ showDemoLink }: { showDemoLink: boolean }) {
  const { snapshot, connection, refreshing, refresh } = useDashboardSnapshot();

  return (
    <VisualizerView snapshot={snapshot} connection={connection} refreshing={refreshing}
      onRefresh={refresh} showDemoLink={showDemoLink} />
  );
}
