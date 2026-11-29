import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'icons/favicon.svg',
        'icons/apple-touch-icon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
        'dict/core.json',
        'dict/index.json',
        'dict/phrases.json',
      ],
      manifest: {
        name: 'قفسه — Ghafaseh',
        short_name: 'قفسه',
        description: 'کتابخوان قفسه — اپلیکیشن وب پیشرونده برای خواندن PDF روی قفسه چوبی با دیکشنری آفلاین و هدف‌گذاری روزانه',
        lang: 'fa',
        dir: 'rtl',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#C0502F',
        background_color: '#FBF4E6',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        shortcuts: [
          {
            name: 'ادامه مطالعه / Continue Reading',
            short_name: 'ادامه مطالعه',
            url: '/?action=continue',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
          },
          {
            name: 'مرور لغت‌ها / Review Vocab',
            short_name: 'مرور لغت‌ها',
            url: '/?tab=vocab',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: [
          '**/*.{js,css,html,svg,png,woff,woff2,mjs}',
          'dict/core.json',
          'dict/index.json',
          'dict/phrases.json',
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/dict\/shards\/.*\.json$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ghafaseh-dict-shards-v1',
              expiration: {
                maxEntries: 800,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /\/api\/.*$/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'ghafaseh-api-v1',
              networkTimeoutSeconds: 8,
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          pdfjs: ['pdfjs-dist'],
          dexie: ['dexie', 'dexie-react-hooks'],
        },
      },
    },
  },
});
