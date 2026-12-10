import type { Metadata } from 'next';
import { LiveVisualizer } from './live-visualizer';

export const metadata: Metadata = { title: 'UR112 Visualizer | Orfio' };

export default function VisualizerPage() {
  return <LiveVisualizer showDemoLink={process.env.NODE_ENV === 'development'} />;
}
