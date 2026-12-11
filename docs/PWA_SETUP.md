# AtlasGym PWA & Windows Desktop Integration Guide

## Overview
AtlasGym is configured as a fully installable Progressive Web Application (PWA). It supports native installation on Windows 10 and Windows 11 via Microsoft Edge and Google Chrome, running in an isolated standalone application window with Windows taskbar pinning, Start Menu integration, and offline persistence.

---

## 1. Web Application Manifest (`public/manifest.webmanifest`)
- **App Name**: AtlasGym — Gym Management
- **Short Name**: AtlasGym
- **Start URL**: `/`
- **Display Mode**: `standalone`
- **Theme & Background Color**: `#0f172a` (AtlasGym dark slate brand theme)
- **Icons**: 192x192 and 512x512 maskable/any icons stored in `/public/icons/`.

---

## 2. Service Worker & Caching Strategy (`vite-plugin-pwa`)
- **Precaching**: Caches application shell (HTML, bundled JavaScript & CSS, icons).
- **Runtime Caching**: Uses `CacheFirst` strategy for Google Fonts (`fonts.googleapis.com` and `fonts.gstatic.com`).
- **Data Protection**: Supabase API responses, payment records, member info, and authentication tokens are **never** cached in the service worker storage to maintain absolute financial accuracy and data security.

---

## 3. Windows Installation Instructions
1. Open AtlasGym in **Microsoft Edge** or **Google Chrome**.
2. Click the **"Install Desktop App"** button in the top navigation bar.
   - *Alternatively*: Click the browser menu (`...` or `⋮`) -> **Apps** -> **Install AtlasGym — Gym Management**.
3. Confirm the installation prompt.
4. AtlasGym will instantly launch in a dedicated application window and create a desktop shortcut, Start Menu entry, and Taskbar pin.

---

## 4. Offline & Synchronization Behavior
- **Local-First Architecture**: Powered by Dexie.js (IndexedDB) with 17 object stores mirroring Supabase schema.
- **Offline Writes**: Memberships, attendance check-ins, and local edits are saved locally and queued in `sync_queue`.
- **Pending Sync Indicators**: Unsynchronized financial or operational records are marked with `Pending Sync` badges and excluded from confirmed revenue totals until acknowledged by Supabase.
- **Auto-Reconnect Sync**: The background sync engine resumes automatically upon network restoration.

---

## 5. Build & Deployment Requirements
- **HTTPS Requirement**: Service workers and PWA installation require secure HTTPS (or `localhost` during local development).
- **Production Build**: Run `npm run build` to generate precached assets, service worker, and web manifest in `/dist`.
