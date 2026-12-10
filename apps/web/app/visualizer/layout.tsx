import type { ReactNode } from 'react';
import '../theme.css';
import './visualizer.css';

export default function VisualizerLayout({ children }: { children: ReactNode }) {
  return <div className="visualizer">{children}</div>;
}
