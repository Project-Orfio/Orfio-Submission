import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardView } from '../dashboard-view';

export const metadata: Metadata = { title: 'Dashboard Demo | Orfio' };

export default async function DashboardDemoPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { snapshot, records } = await import('./sample');
  return <DashboardView snapshot={snapshot} connection="current" demoRecords={records} />;
}
