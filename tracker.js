(function () {
  const CONFIG = window.TRACKER_CONFIG || {};

  const ENABLED = CONFIG.enabled !== false;
  const API_URL = CONFIG.apiUrl || "http://localhost:3003/events";
  const FLUSH_INTERVAL_MS = CONFIG.flushInterval || 5000;
  const BATCH_SIZE = CONFIG.batchSize || 10;
  const MOUSE_SAMPLE_INTERVAL_MS = CONFIG.mouseSampleInterval || 100;
  const GPS_TIMEOUT_MS = CONFIG.gpsTimeout || 5000;

  if (!ENABLED) return;

  // user id
  function generateUUID() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function getUserId() {
    let uid = localStorage.getItem("tracker_user_id");
    if (!uid) {
      uid = "u_" + generateUUID();
      localStorage.setItem("tracker_user_id", uid);
    }
    return uid;
  }

  // session id
  function getSessionId() {
    let sid = sessionStorage.getItem("tracker_session_id");
    if (!sid) {
      sid = "s_" + Date.now() + "_" + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem("tracker_session_id", sid);
    }
    return sid;
  }

  const userId = getUserId();
  const sessionId = getSessionId();
  let queue = [];

  let deviceDetails = { device: "Unknown", os: "Unknown", browser: "Unknown" };
  let geoData = {
    ip: "unknown",
    country: "unknown",
    region: "unknown",
    city: "unknown",
    latitude: null,
    longitude: null,
    geo_source: "none"
  };

  let currentPointer = { x_pos: 0.0, y_pos: 0.0, x_per: 0.0, y_per: 0.0 };

  function updatePointerPosition(pageX, pageY) {
    const pageWidth = Math.max(document.documentElement.scrollWidth || 0, window.innerWidth || 0);
    const pageHeight = Math.max(document.documentElement.scrollHeight || 0, window.innerHeight || 0);
    const x_per = pageWidth ? Number(((pageX / pageWidth) * 100).toFixed(2)) : 0.0;
    const y_per = pageHeight ? Number(((pageY / pageHeight) * 100).toFixed(2)) : 0.0;
    currentPointer = { x_pos: pageX, y_pos: pageY, x_per, y_per };
    return currentPointer;
  }

  async function collectClientInfo() {
    const ua = navigator.userAgent;
    const uaData = navigator.userAgentData;

    const isIPadOS13Plus =
      /Macintosh/i.test(ua) && navigator.maxTouchPoints && navigator.maxTouchPoints > 1;

    let os = "Unknown";
    if (/iPhone|iPod/i.test(ua) || /iPad/i.test(ua) || isIPadOS13Plus) os = "iOS";
    else if (/Android/i.test(ua)) os = "Android";
    else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
    else if (/Windows NT/i.test(ua)) os = "Windows";
    else if (/CrOS/i.test(ua)) os = "ChromeOS";
    else if (/Linux/i.test(ua)) os = "Linux";

    if (uaData) {
      try {
        await uaData.getHighEntropyValues(["platformVersion"]);
        const plat = (uaData.platform || "").toLowerCase();
        if (plat.includes("mac")) os = "macOS";
        else if (plat.includes("windows")) os = "Windows";
        else if (plat.includes("android")) os = "Android";
        else if (plat.includes("chrome os")) os = "ChromeOS";
        else if (plat.includes("linux")) os = "Linux";
        if (plat.includes("mac") && navigator.maxTouchPoints > 1) os = "iOS";
      } catch (e) {}
    }

    const isTabletUA =
      /iPad/i.test(ua) ||
      isIPadOS13Plus ||
      (/Android/i.test(ua) && !/Mobile/i.test(ua)) ||
      /Tablet|PlayBook|Silk/i.test(ua);
    const isMobileUA = /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Mobi/i.test(ua);

    let device = "Desktop";
    if (isTabletUA) device = "Tablet";
    else if (isMobileUA) device = "Mobile";

    let browser = "Unknown";
    if (navigator.brave && typeof navigator.brave.isBrave === "function") {
      try {
        if (await navigator.brave.isBrave()) browser = "Brave";
      } catch (e) {}
    }
    if (browser === "Unknown") {
      if (/Edg\//i.test(ua)) browser = "Edge";
      else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = "Opera";
      else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";
      else if (/FxiOS/i.test(ua) || /Firefox/i.test(ua)) browser = "Firefox";
      else if (/CriOS/i.test(ua)) browser = "Chrome";
      else if (/Chrome/i.test(ua) && !/Edg|OPR|SamsungBrowser/i.test(ua)) browser = "Chrome";
      else if (/Safari/i.test(ua) && !/Chrome|CriOS|Edg|OPR|SamsungBrowser/i.test(ua)) browser = "Safari";
    }

    return { device, os, browser };
  }

  async function fetchIPGeoData() {
    const providers = [
      async () => {
        const r = await fetch("https://ipapi.co/json/");
        const d = await r.json();
        return {
          ip: d.ip || "unknown",
          country: d.country_name || "unknown",
          region: d.region || "unknown",
          city: d.city || "unknown",
          latitude: parseFloat(d.latitude) || null,
          longitude: parseFloat(d.longitude) || null
        };
      },
      async () => {
        const r = await fetch("https://ipinfo.io/json");
        const d = await r.json();
        const loc = d.loc ? d.loc.split(",") : [null, null];
        return {
          ip: d.ip || "unknown",
          country: d.country || "unknown",
          region: d.region || "unknown",
          city: d.city || "unknown",
          latitude: parseFloat(loc[0]) || null,
          longitude: parseFloat(loc[1]) || null
        };
      },
      async () => {
        const r = await fetch("https://freeipapi.com/api/json");
        const d = await r.json();
        return {
          ip: d.ipAddress || "unknown",
          country: d.countryName || "unknown",
          region: d.regionName || "unknown",
          city: d.cityName || "unknown",
          latitude: parseFloat(d.latitude) || null,
          longitude: parseFloat(d.longitude) || null
        };
      }
    ];

    for (const provider of providers) {
      try {
        const result = await provider();
        if (result && result.country && result.country !== "unknown") {
          return { ...result, geo_source: "ip" };
        }
      } catch (e) {}
    }

    return {
      ip: "unknown",
      country: "unknown",
      region: "unknown",
      city: "unknown",
      latitude: null,
      longitude: null,
      geo_source: "none"
    };
  }

  function requestExactGPS(timeoutMs) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        resolve(null);
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, timeoutMs);

      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        },
        (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
      );
    });
  }

  async function reverseGeocode(latitude, longitude) {
    try {
      const r = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`
      );
      const d = await r.json();
      return {
        city: d.city || d.locality || "unknown",
        region: d.principalSubdivision || "unknown",
        country: d.countryName || "unknown"
      };
    } catch (e) {
      return null;
    }
  }

  async function resolveGeoData() {
    const cached = sessionStorage.getItem("tracker_geo_data");
    if (cached) {
      try {
        const data = JSON.parse(cached);
        if (data) return data;
      } catch (e) {}
    }

    const ipGeo = await fetchIPGeoData();
    const gps = await requestExactGPS(GPS_TIMEOUT_MS);

    let finalGeo = ipGeo;
    if (gps) {
      const place = await reverseGeocode(gps.latitude, gps.longitude);
      finalGeo = place
        ? {
            ip: ipGeo.ip,
            country: place.country,
            region: place.region,
            city: place.city,
            latitude: gps.latitude,
            longitude: gps.longitude,
            geo_source: "gps"
          }
        : { ...ipGeo, latitude: gps.latitude, longitude: gps.longitude, geo_source: "gps_coords_ip_names" };
    }

    sessionStorage.setItem("tracker_geo_data", JSON.stringify(finalGeo));
    return finalGeo;
  }

  function getJourneyFlow() {
    try {
      return JSON.parse(sessionStorage.getItem("tracker_user_journey") || "[]");
    } catch (e) {
      return [];
    }
  }
  function recordSectionInJourney(sectionId) {
    if (!sectionId) return;
    const journey = getJourneyFlow();
    if (journey.length === 0 || journey[journey.length - 1] !== sectionId) {
      journey.push(sectionId);
      sessionStorage.setItem("tracker_user_journey", JSON.stringify(journey));
    }
  }
  function getJourneyFlowString() {
    return getJourneyFlow().join("-");
  }

  const initialSection = window.location.hash ? window.location.hash.replace("#", "") : "home";
  recordSectionInJourney(initialSection);

  function baseFields() {
    return {
      user_id: userId,
      session_id: sessionId,
      device: deviceDetails.device,
      os: deviceDetails.os,
      browser: deviceDetails.browser,
      country: geoData.country,
      region: geoData.region,
      city: geoData.city,
      latitude: geoData.latitude,
      longitude: geoData.longitude,
      geo_source: geoData.geo_source,
      user_journey: getJourneyFlowString(),
      screen_width: window.innerWidth,
      screen_height: window.innerHeight,
      x_pos: currentPointer.x_pos,
      y_pos: currentPointer.y_pos,
      x_per: currentPointer.x_per,
      y_per: currentPointer.y_per,
      timestamp: new Date().toISOString()
    };
  }

  function pushEvent(event) {
    const fullEvent = { ...baseFields(), ...event };
    queue.push(fullEvent);
    if (queue.length >= BATCH_SIZE) flush(false);
  }

  function flush(useBeacon = false) {
    if (queue.length === 0) return;
    const events = queue;
    queue = [];
    const body = JSON.stringify({ events });

    if (useBeacon && navigator.sendBeacon) {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(API_URL, blob)) return;
    }

    fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true
    }).catch(() => {});
  }

  const completedFunnelSteps = new Set(
    JSON.parse(sessionStorage.getItem("tracker_completed_funnel") || "[]")
  );

  function triggerFunnelStep(stepName) {
    if (completedFunnelSteps.has(stepName)) return;
    completedFunnelSteps.add(stepName);
    sessionStorage.setItem("tracker_completed_funnel", JSON.stringify([...completedFunnelSteps]));
    pushEvent({ event_type: "funnel" });
  }

  function checkFunnelSection(sectionId) {
    if (sectionId === "home") triggerFunnelStep("funnel_step_1_land");
    else if (sectionId === "projects") triggerFunnelStep("funnel_step_2_scroll_projects");
    else if (sectionId === "contact") triggerFunnelStep("funnel_step_3_scroll_contact");
  }

  document.addEventListener("submit", (e) => {
    if (e.target && e.target.id === "direct-message-form") {
      triggerFunnelStep("funnel_step_4_submit_message");
      flush(true);
    }
  });

  let currentActiveSection = "";
  let sectionEnterTime = Date.now();

  function trackSectionView(sectionId) {
    if (!sectionId || currentActiveSection === sectionId) return;

    if (currentActiveSection) {
      const timeSpent = Math.round((Date.now() - sectionEnterTime) / 1000);
      pushEvent({ event_type: "section_duration", x_pos: timeSpent });
    }

    currentActiveSection = sectionId;
    sectionEnterTime = Date.now();
    recordSectionInJourney(sectionId);

    pushEvent({ event_type: "section_view" });
    checkFunnelSection(sectionId);
  }

  function setupSectionObserver() {
    const sections = Array.from(document.querySelectorAll("section[id]"));
    if (sections.length === 0) return;

    const SETTLE_MS = 300;
    let settleTimer = null;

    function getMostVisibleSection() {
      const viewportCenter = window.innerHeight / 2;
      let best = null;
      let bestDistance = Infinity;
      sections.forEach((sec) => {
        const rect = sec.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) return;
        const distance = Math.abs(rect.top + rect.height / 2 - viewportCenter);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = sec.id;
        }
      });
      return best;
    }

    function handleScrollSettle() {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const active = getMostVisibleSection();
        if (active) trackSectionView(active);
      }, SETTLE_MS);
    }

    window.addEventListener("scroll", handleScrollSettle, { passive: true });
    handleScrollSettle();
  }

  function initializeSession() {
    const isNewSession = !sessionStorage.getItem("tracker_session_active");
    if (isNewSession) {
      sessionStorage.setItem("tracker_session_active", "true");
      sessionStorage.setItem("tracker_user_journey", JSON.stringify([initialSection]));
      pushEvent({ event_type: "session_start" });
    }
  }

  function handleClick(e) {
    const pos = updatePointerPosition(e.pageX, e.pageY);
    pushEvent({ event_type: "click", x_pos: pos.x_pos, y_pos: pos.y_pos, x_per: pos.x_per, y_per: pos.y_per });
    flush(false);
  }

  let lastMoveSample = 0;

  function handleMouseMove(e) {
    const pos = updatePointerPosition(e.pageX, e.pageY);
    const now = Date.now();
    if (now - lastMoveSample < MOUSE_SAMPLE_INTERVAL_MS) return;
    lastMoveSample = now;

    pushEvent({ event_type: "mouse_move", x_pos: pos.x_pos, y_pos: pos.y_pos, x_per: pos.x_per, y_per: pos.y_per });
  }

  function handleTouchMove(e) {
    if (!e.touches || e.touches.length === 0) return;
    const touch = e.touches[0];
    const pos = updatePointerPosition(touch.pageX, touch.pageY);

    const now = Date.now();
    if (now - lastMoveSample < MOUSE_SAMPLE_INTERVAL_MS) return;
    lastMoveSample = now;

    pushEvent({ event_type: "mouse_move", x_pos: pos.x_pos, y_pos: pos.y_pos, x_per: pos.x_per, y_per: pos.y_per });
  }

  const trackedDepths = new Set();
  function handleScroll() {
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    if (docHeight <= 0) return;
    const scrollPercent = Math.round((window.scrollY / docHeight) * 100);

    [25, 50, 75, 90, 100].forEach((level) => {
      if (scrollPercent >= level && !trackedDepths.has(level)) {
        trackedDepths.add(level);
        pushEvent({ event_type: "scroll_depth", x_pos: level });
      }
    });
  }

  function trackExit() {
    if (currentActiveSection) {
      const timeSpent = Math.round((Date.now() - sectionEnterTime) / 1000);
      pushEvent({ event_type: "section_duration", x_pos: timeSpent });
    }
    pushEvent({ event_type: "session_end" });
    flush(true);
  }

  async function init() {
    const [resolvedDevice, resolvedGeo] = await Promise.all([collectClientInfo(), resolveGeoData()]);
    deviceDetails = resolvedDevice;
    geoData = resolvedGeo;

    initializeSession();

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", setupSectionObserver);
    } else {
      setupSectionObserver();
    }

    document.addEventListener("click", handleClick);
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });
    window.addEventListener("scroll", handleScroll, { passive: true });
    setInterval(() => flush(false), FLUSH_INTERVAL_MS);
    window.addEventListener("beforeunload", trackExit);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") trackExit();
    });
  }

  init();

  window.TrackerEngine = {
    logPageView: function (path) {
      const section = path.replace("/", "");
      const VALID_SECTIONS = [
        "home", "about", "skills", "projects", "experience",
        "education", "certifications", "blog", "testimonials", "contact"
      ];
      if (section && VALID_SECTIONS.includes(section)) trackSectionView(section);
    },
    flush: () => flush(false)
  };
})();