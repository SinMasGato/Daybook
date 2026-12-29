import type { Metadata } from 'next';
import { OfflineFallbackClient } from '@/components/OfflineFallbackClient';

export const metadata: Metadata = {
  title: 'Sin conexión · Daybook',
  description: 'Vista de respaldo sin conexión de Daybook.',
};

export default function OfflinePage() {
  return <OfflineFallbackClient />;
}
