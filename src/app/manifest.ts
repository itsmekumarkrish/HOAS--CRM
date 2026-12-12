import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'HOAS- CRM',
    short_name: 'HOAS- CRM',
    description: 'Home Ownership Advisory Service Telecalling & Lead Management CRM',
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
