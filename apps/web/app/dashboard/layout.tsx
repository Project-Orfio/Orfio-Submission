import type { ReactNode } from 'react';
import '../theme.css';
import './dashboard.css';

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className="dashboard">{children}</div>;
}
