# HNK Portfolio & User Telemetry Ingestion Tracker

A premium, responsive, dark-themed Single Page Application (SPA) developer portfolio featuring an advanced user telemetry library (`tracker.js`) built to capture client-side interactions and stream them directly into a ClickHouse analytics database via a Rust backend pipeline.

## Project Structure

```
portfolio/
├── index.html      # 10-Section portfolio page
├── style.css       # Synthwave/Cyberpunk neon style system
├── site.js         # Navigation engine, horizontal button scroll, & hash router
├── tracker.js      # Telemetry tracking library
├── vercel.json     # Vercel SPA routing rewrites configuration
└── README.md       # Project documentation
```

## Core Features

1. **10 Scrollable Navigation Buttons**: Nav links are implemented as HTML `<button>` elements with IDs matching the database schema (e.g. `projects-btn`, `about-btn`). The nav bar is horizontally scrollable on mobile screen widths with scrollbars hidden.
2. **SPA Hash Routing**: Uses clean `#hash` states (`#blog`, `#projects`) which scroll sections smoothly into view, automatically updates the URL bar during user scroll, and prevents `Cannot GET` errors when refreshing the page on static servers (like VS Code Live Server).
3. **Advanced Telemetry Ingestion (`tracker.js`)**:
   - **IP Geolocation**: Captures real client IP, country, region, city, latitude, and longitude using a multi-api lookup chain (with local session cache).
   - **Environment Analysis**: Detects OS, device type (Desktop/Mobile/Tablet), browser, and client-side **Brave browser** flags.
   - **Heatmap Coordinates**: Logs absolute click pixels (`x_pos`, `y_pos`) and computes floating percentage positions (`x_per`, `y_per`) relative to total page dimensions.
   - **User Journey Flow**: Appends every viewed section dynamically to form a journey path string (e.g. `home-about-skills-projects-about-home`).
   - **Immediate Fetch Egress**: Flushes click events immediately using modern `fetch` with `keepalive: true` to prevent data loss on page redirects, sending proper `application/json` Content-Types.

---

## Telemetry Payload Schema

Events are queued and sent via `POST` to the endpoint: `http://localhost:8080/api/track`. 

The request body uses a batched format:
```json
{
  "events": [
    {
      "user_id": "u_9c0b1a2e-4b21-4f12-a12b-3456789abcde",
      "session_id": "s_171120261200_a3b5c7d9",
      "device": "Desktop",
      "os": "Windows 10",
      "browser": "Chrome",
      "country": "India",
      "region": "Tamil Nadu",
      "city": "Chennai",
      "ip_address": "192.168.1.8",
      "latitude": 13.0827,
      "longitude": 80.2707,
      "click_count": 5,
      "user_journey": "home-about-skills-projects",
      "screen_width": 1272,
      "screen_height": 588,
      "timestamp": "2026-07-29T13:27:47.123Z",
      "event_type": "click",
      "clicked": "projects-btn",
      "x_pos": 752,
      "y_pos": 43,
      "x_per": 59.12,
      "y_per": 7.31
    }
  ]
}
```

---

## Recommended ClickHouse Schema

To ingest this flat telemetry model efficiently, you can use the following table schema in ClickHouse:

```sql
CREATE TABLE user_telemetry (
    user_id String,
    session_id String,
    device LowCardinality(String),
    os LowCardinality(String),
    browser LowCardinality(String),
    country LowCardinality(String),
    region LowCardinality(String),
    city String,
    ip_address String,
    latitude Float32,
    longitude Float32,
    click_count UInt32,
    user_journey String,
    screen_width UInt16,
    screen_height UInt16,
    timestamp DateTime64(3, 'UTC'),
    event_type LowCardinality(String),
    clicked String,
    x_pos Nullable(UInt16),
    y_pos Nullable(UInt16),
    x_per Nullable(Float32),
    y_per Nullable(Float32)
) 
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (event_type, timestamp, user_id);
```

---

## Local Development

1. Open this folder in VS Code.
2. Run using **Live Server** (defaults to port `5500`).
3. Click navigation buttons or the page to fire click events.
4. Open the browser DevTools (`F12`), check the **Console** tab for `TRACK EVENT:` logs, and check the **Network** tab to inspect outbound requests to your Rust server.
