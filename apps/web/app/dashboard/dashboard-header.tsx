import Image from 'next/image';
import type { ReactNode } from 'react';

export function DashboardHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="dashboard-header">
      <div className="dashboard-frame dashboard-header-inner">
        <Image src="/brand/orfio-horizontal-dark.svg" alt="Orfio" width={134} height={40} unoptimized />
        {children}
      </div>
    </header>
  );
}
