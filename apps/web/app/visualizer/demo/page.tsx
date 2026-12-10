import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const metadata: Metadata = { title: 'UR112 Simulated Walkthrough | Orfio' };

export default async function VisualizerDemoPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { DemoVisualizer } = await import('./demo-visualizer');
  return <DemoVisualizer />;
}
