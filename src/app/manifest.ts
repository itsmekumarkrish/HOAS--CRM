import type { MetadataRoute } from 'next';
import { BRAND } from '@/lib/tenantConfig';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND.appName,
    short_name: BRAND.appName,
    description: `${BRAND.crmLabel} — ${BRAND.tagline}`,
    start_url: '/',
    display: 'standalone',
    background_color: '#0B1B3D',
    theme_color: '#0B1B3D',
    orientation: 'portrait-primary',
    icons: [
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
