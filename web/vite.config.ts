import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'Общий кошелёк',
        short_name: 'Кошелёк',
        description: 'Учёт расходов для семьи',
        lang: 'ru',
        start_url: '/',
        scope: '/',
        // standalone: без адресной строки, как обычное приложение
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0B1220',
        theme_color: '#0B1220',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Долгое нажатие на иконку (Android): сразу к вводу траты
        shortcuts: [{ name: 'Добавить трату', short_name: 'Трата', url: '/?add=1', icons: [{ src: '/icon-192.png', sizes: '192x192' }] }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Шрифты темы «Имперская Казна» не кладём в офлайн-кэш заранее: их качают только те, кто включил тему
        globIgnores: ['**/alegreya-sans-*', '**/cormorant-sc-*', '**/jetbrains-mono-*'],
        runtimeCaching: [{
          urlPattern: /\/assets\/(alegreya-sans|cormorant-sc|jetbrains-mono)-.*\.woff2$/,
          handler: 'CacheFirst',
          options: { cacheName: 'theme-fonts', expiration: { maxEntries: 40, maxAgeSeconds: 365 * 864e2 } },
        }],
        navigateFallback: '/index.html',
        // API не кешируем: данные всегда свежие, офлайн-ввод держит своя очередь
        navigateFallbackDenylist: [/^\/api\//],
        // push-уведомления и нажатия на них (public/push-sw.js)
        importScripts: ['/push-sw.js'],
      },
    }),
  ],
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
});
