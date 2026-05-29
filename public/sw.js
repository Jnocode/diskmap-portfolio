// DiskMap Portfolio Service Worker — Cache static assets for offline-first experience
const CACHE_NAME = 'diskmap-v1';
const STATIC_ASSETS = [
    '/',
    '/style.css',
    '/app.js',
    '/favicon.svg',
    '/manifest.json'
];

// Install: Pre-cache static shell
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(STATIC_ASSETS);
        })
    );
    self.skipWaiting();
});

// Activate: Clean old caches
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
            );
        })
    );
    self.clients.claim();
});

// Fetch: Network-first for API calls, Cache-first for static assets
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    
    // Skip non-GET requests and API calls (always go to network)
    if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) {
        return;
    }
    
    // Skip SSE streams
    if (url.pathname === '/api/search-stream') {
        return;
    }
    
    // CDN requests — network only (fonts, icons, highlight.js)
    if (url.origin !== location.origin) {
        return;
    }
    
    // Static assets: Cache-first, fallback to network
    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) {
                return cachedResponse;
            }
            return fetch(event.request).then((response) => {
                // Cache successful responses
                if (response.status === 200) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, clone);
                    });
                }
                return response;
            });
        })
    );
});
