import type { Metadata } from 'next';
import { LiveDashboard } from './live-dashboard';

export const metadata: Metadata = { title: 'Lecturer Dashboard | Orfio' };

export default function DashboardPage() {
  return <LiveDashboard showDemoLink={process.env.NODE_ENV === 'development'} />;
}
