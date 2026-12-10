import type { Metadata } from 'next';
import { doorCopy } from './door-copy';
import { DoorLive } from './door-live';
import '../theme.css';
import './door.css';

export const metadata: Metadata = { title: `${doorCopy.title} | ${doorCopy.brand}` };

export default async function DoorPage() {
  if (process.env.NODE_ENV === 'development') {
    const { DoorDemo } = await import('./door-demo');
    return <DoorDemo />;
  }

  return <DoorLive />;
}
