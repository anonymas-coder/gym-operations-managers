# AtlasGym Universal PWA Installation & Mobile Responsiveness Guide

## Overview
AtlasGym is configured as a fully universal Progressive Web Application (PWA) supporting seamless installation and native-like experiences across **Windows 10/11 desktops/laptops** and **Android smartphones/tablets**, powered by a shared Supabase PostgreSQL backend and local Dexie.js offline-first synchronization.

---

## 1. Web Application Manifest (`public/manifest.webmanifest`)
- **Name**: AtlasGym — Gym Management
- **Short Name**: AtlasGym
- **Display**: `standalone`
- **Start URL & Scope**: `/`
- **Theme Color**: `#0f172a` (AtlasGym Dark Slate)
- **Icons**: 192x192 & 512x512 maskable/any PNG/SVG icons in `/public/icons/`.

---

## 2. Windows Installation Instructions
1. Open AtlasGym in **Microsoft Edge** or **Google Chrome** on Windows.
2. Click the **"Install Desktop App"** button in the top navigation bar.
3. Confirm the browser prompt. AtlasGym opens in an isolated application window with Start Menu and Taskbar integration.

---

## 3. Android Installation Instructions
1. Open AtlasGym in **Google Chrome for Android** or compatible mobile browsers.
2. Tap the browser menu (`⋮` in top right).
3. Select **"Install app"** or **"Add to Home screen"**.
4. AtlasGym installs to your Android home screen as a standalone native-like application.

---

## 4. Mobile Responsiveness & Bottom Navigation
- **Mobile Bottom Navigation Bar**: On screens smaller than `lg` (1024px), a fixed bottom navigation bar provides instant one-thumb access to **Home (Dashboard)**, **Members**, **Attendance**, **Payments**, and a **"More"** drawer containing Memberships, Trainers, Expenses, Reports, Notifications, and Settings.
- **Card-Based Views**: Tables and metrics adapt into stacked cards optimized for mobile screens (320px to 430px widths) with zero horizontal overflow.
