import type { Metadata } from 'next';
import { LecturerPanel } from './lecturer-panel';
import '../theme.css';
import '../dashboard/dashboard.css';
import './lecturer.css';

export const metadata: Metadata = { title: 'Lecturer controls | Orfio' };

export default async function LecturerPage({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const { demo } = await searchParams;
  return <LecturerPanel demo={demo === '1'} />;
}
