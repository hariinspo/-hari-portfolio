(function () {
  const CONFIG = window.TRACKER_CONFIG || {};

  const ENABLED = CONFIG.enabled !== false;
  const API_URL = CONFIG.apiUrl || "http://localhost:8080/api/track";
  const FLUSH_INTERVAL_MS = CONFIG.flushInterval || 5000;
  const BATCH_SIZE = CONFIG.batchSize || 10;

  if (!ENABLED) {
    return;
  }

  // =====================================
  // USER IDENTIFIERS
  // =====================================
  function getUserId() {
    let uid = localStorage.getItem("tracker_user_id");
    if (!uid) {
      uid = "u_" + crypto.randomUUID();
      localStorage.setItem("tracker_user_id", uid);
    }
    return uid;
  }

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

  // =====================================
  // DEVICE & BROWSER DETECTION (WITH BRAVE)
  // =====================================
  function getDeviceDetails() {
    const ua = navigator.userAgent;
    let browser = "Unknown";
    let os = "Unknown";
    let device = "Desktop";

    // Browser detection
    if (/chrome|crios/i.test(ua) && !/edge|edg/i.test(ua) && !/opr/i.test(ua)) {
      browser = "Chrome";
    } else if (/firefox|fxios/i.test(ua)) {
      browser = "Firefox";
    } else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua) && !/edge|edg/i.test(ua)) {
      browser = "Safari";
    } else if (/edge|edg/i.test(ua)) {
      browser = "Edge";
    } else if (/opr/i.test(ua)) {
      browser = "Opera";
    }

    // OS detection
    if (/windows/i.test(ua)) {
      os = "Windows";
      if (/windows nt 10.0/i.test(ua)) os = "Windows 10";
      else if (/windows nt 6.3/i.test(ua)) os = "Windows 8.1";
      else if (/windows nt 6.2/i.test(ua)) os = "Windows 8";
      else if (/windows nt 6.1/i.test(ua)) os = "Windows 7";
    } else if (/macintosh|mac os x/i.test(ua) && !/like mac/i.test(ua)) {
      os = "macOS";
    } else if (/linux/i.test(ua) && !/android/i.test(ua)) {
      os = "Linux";
    } else if (/android/i.test(ua)) {
      os = "Android";
      device = "Mobile";
    } else if (/iphone|ipad|ipod/i.test(ua)) {
      os = "iOS";
      device = /ipad/i.test(ua) ? "Tablet" : "Mobile";
    }

    // Ubuntu check
    if (/ubuntu/i.test(ua)) {
      os = "Ubuntu";
    }

    // Secondary mobile check
    if (device === "Desktop" && /mobile|touch/i.test(ua)) {
      device = "Mobile";
    }

    // General tablet check
    if (/tablet|ipad/i.test(ua)) {
      device = "Tablet";
    }

    return { browser, os, device };
  }

  const deviceDetails = getDeviceDetails();

  // Asynchronous Browser check
  if (navigator.brave && typeof navigator.brave.isBrave === 'function') {
    navigator.brave.isBrave().then(isBrave => {
      if (isBrave) {
        deviceDetails.browser = "Brave";
      }
    });
  }
  if (navigator.Safari && typeof navigator.Safari.isSafari === 'function') {
    navigator.Safari.isSafari().then(isSafari => {
      if (isSafari) {
        deviceDetails.browser = "Safari";
      }
    });
  }
  if (navigator.Edge && typeof navigator.Edge.isEdge === 'function'){
    navigator.Edge.isEdge().then(isEdge => {
      if (isEdge) {
        deviceDetails.browser = "Edge";
      }
    })
  }
  if (navigator.Firefox && typeof navigator.Firefox.isFirefox === 'function'){
    navigator.Firefox.isFirefox().then(isFirefox => {
      if (isFirefox) {
        deviceDetails.browser = "Firefox";
      }
    })
  }
  if (navigator.SamsungInternet && typeof navigator.SamsungInternet.isSamsungInternet === 'function'){
    navigator.SamsungInternet.isSamsungInternet().then(isSamsung => {
      if (isSamsung) {
        deviceDetails.browser = "Samsung Internet";
      }   
    })
  }
  if (navigator.Opera && typeof navigator.Opera.isOpera === 'function'){
    navigator.Opera.isOpera().then(isOpera => {
      if (isOpera) {
        deviceDetails.browser = "Opera";
      }
    })
  }
  // =====================================
  // IP & GEOLOCATION (ORIGINAL REAL GEOLOCATION LOOKUP)
  // =====================================
  let geoData = {
    ip: "127.0.0.1",
    country: "unknown",
    region: "unknown",
    city: "unknown",
    latitude: 0.0,
    longitude: 0.0
  };

  function fetchGeoData(callback) {
    const cachedGeo = sessionStorage.getItem("tracker_geo_data");
    if (cachedGeo) {
      try {
        geoData = JSON.parse(cachedGeo);
        if (callback) callback();
        return;
      } catch (e) {}
    }

    // Multi-fallback Geo IP lookup API chain
    // Fallback 1: ipapi.co (detailed, HTTPS supported)
    fetch("https://ipapi.co/json/")
      .then(res => res.json())
      .then(data => {
        geoData = {
          ip: data.ip || "unknown",
          country: data.country_name || "unknown",
          region: data.region || "unknown",
          city: data.city || "unknown",
          latitude: parseFloat(data.latitude) || 0.0,
          longitude: parseFloat(data.longitude) || 0.0
        };
        sessionStorage.setItem("tracker_geo_data", JSON.stringify(geoData));
        if (callback) callback();
      })
      .catch(() => {
        // Fallback 2: ipinfo.io
        fetch("https://ipinfo.io/json")
          .then(res => res.json())
          .then(data => {
            const loc = data.loc ? data.loc.split(",") : [0, 0];
            geoData = {
              ip: data.ip || "unknown",
              country: data.country || "unknown",
              region: data.region || "unknown",
              city: data.city || "unknown",
              latitude: parseFloat(loc[0]) || 0.0,
              longitude: parseFloat(loc[1]) || 0.0
            };
            sessionStorage.setItem("tracker_geo_data", JSON.stringify(geoData));
            if (callback) callback();
          })
          .catch(() => {
            // Fallback 3: freeipapi.com
            fetch("https://freeipapi.com/api/json")
              .then(res => res.json())
              .then(data => {
                geoData = {
                  ip: data.ipAddress || "unknown",
                  country: data.countryName || "unknown",
                  region: data.regionName || "unknown",
                  city: data.cityName || "unknown",
                  latitude: parseFloat(data.latitude) || 0.0,
                  longitude: parseFloat(data.longitude) || 0.0
                };
                sessionStorage.setItem("tracker_geo_data", JSON.stringify(geoData));
                if (callback) callback();
              })
              .catch(() => {
                // Fallback 4: ip-api.com
                fetch("https://demo.ip-api.com/json/")
                  .then(res => res.json())
                  .then(data => {
                    geoData = {
                      ip: data.query || "unknown",
                      country: data.country || "unknown",
                      region: data.regionName || "unknown",
                      city: data.city || "unknown",
                      latitude: parseFloat(data.lat) || 0.0,
                      longitude: parseFloat(data.lon) || 0.0
                    };
                    sessionStorage.setItem("tracker_geo_data", JSON.stringify(geoData));
                    if (callback) callback();
                  })
                  .catch(() => {
                    if (callback) callback();
                  });
              });
          });
      });
  }

  // Pre-fetch geolocation details
  fetchGeoData();

  // =====================================
  // CLICK COUNTER ENGINE
  // =====================================
  function getClickCount() {
    return parseInt(sessionStorage.getItem("tracker_click_count") || "0", 10);
  }

  function incrementClickCount() {
    const count = getClickCount() + 1;
    sessionStorage.setItem("tracker_click_count", count.toString());
    return count;
  }

  // =====================================
  // USER JOURNEY / NAVIGATION FLOW
  // =====================================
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

  // Initialize first active section on load
  const initialSection = window.location.hash ? window.location.hash.replace("#", "") : "home";
  recordSectionInJourney(initialSection);

  // =====================================
  // UNIFIED TELEMETRY SCHEME BUILDER (FLAT)
  // =====================================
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
      ip_address: geoData.ip,
      latitude: geoData.latitude,
      longitude: geoData.longitude,
      click_count: getClickCount(),
      user_journey: getJourneyFlowString(),
      screen_width: window.innerWidth,
      screen_height: window.innerHeight,
      timestamp: new Date().toISOString()
    };
  }

  // =====================================
  // QUEUEING ENGINE
  // =====================================
  function pushEvent(event) {
    const fullEvent = {
      ...baseFields(),
      ...event
    };
    console.log("TRACK EVENT:", fullEvent);
    queue.push(fullEvent);

    if (queue.length >= BATCH_SIZE) {
      flush(false);
    }
  }

  // =====================================
  // TRANSMISSION MODULE (BEACON + FETCH)
  // =====================================
  function flush(useBeacon = false) {
    if (queue.length === 0) {
      return;
    }

    const events = queue;
    queue = [];

    const body = JSON.stringify({ events });

    // Use sendBeacon only when page is unloading (exit events)
    if (useBeacon && navigator.sendBeacon) {
      const blob = new Blob([body], { type: "application/json" });
      const success = navigator.sendBeacon(API_URL, blob);
      if (success) return;
    }

    // Default to fetch with keepalive: true (reliable background delivery)
    fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true
    }).catch(() => {});
  }

  // =====================================
  // CONVERSION FUNNEL ENGINE
  // =====================================
  const completedFunnelSteps = new Set(
    JSON.parse(sessionStorage.getItem("tracker_completed_funnel") || "[]")
  );

  function triggerFunnelStep(stepName, stepNumber, description) {
    if (completedFunnelSteps.has(stepName)) return;

    completedFunnelSteps.add(stepName);
    sessionStorage.setItem("tracker_completed_funnel", JSON.stringify([...completedFunnelSteps]));

    pushEvent({
      event_type: "funnel",
      clicked: stepName,
      x_pos: null,
      y_pos: null,
      x_per: null,
      y_per: null
    });
  }

  function checkFunnelSection(sectionId) {
    if (sectionId === "home") {
      triggerFunnelStep("funnel_step_1_land", 1, "User landed on the home page");
    } else if (sectionId === "projects") {
      triggerFunnelStep("funnel_step_2_scroll_projects", 2, "User explored the projects grid");
    } else if (sectionId === "contact") {
      triggerFunnelStep("funnel_step_3_scroll_contact", 3, "User reached the contact form area");
    }
  }

  // Listen for direct message submissions for funnel conversion step 4
  document.addEventListener("submit", (e) => {
    if (e.target && e.target.id === "direct-message-form") {
      triggerFunnelStep("funnel_step_4_submit_message", 4, "User submitted a contact message");
      flush(true);
    }
  });

  // =====================================
  // NAVIGATION & SECTION VIEW TRACKER
  // =====================================
  let currentActiveSection = "";
  let sectionEnterTime = Date.now();

  function trackSectionView(sectionId) {
    if (!sectionId || currentActiveSection === sectionId) return;

    // Log time spent on the outgoing section
    if (currentActiveSection) {
      const timeSpent = Math.round((Date.now() - sectionEnterTime) / 1000);
      pushEvent({
        event_type: "section_duration",
        clicked: currentActiveSection,
        x_pos: timeSpent, // Re-use x_pos to store duration to keep unified flat schema
        y_pos: null,
        x_per: null,
        y_per: null
      });
    }

    currentActiveSection = sectionId;
    sectionEnterTime = Date.now();

    // Record this transition in user journey
    recordSectionInJourney(sectionId);

    pushEvent({
      event_type: "section_view",
      clicked: sectionId,
      x_pos: null,
      y_pos: null,
      x_per: null,
      y_per: null
    });

    checkFunnelSection(sectionId);
  }

  function setupSectionObserver() {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          trackSectionView(entry.target.id);
        }
      });
    }, { threshold: 0.25 });

    document.querySelectorAll("section[id]").forEach(sec => {
      observer.observe(sec);
    });
  }

  // =====================================
  // PAGE INITIALIZATION VIEW
  // =====================================
  pushEvent({
    event_type: "session_start",
    clicked: window.location.pathname + window.location.hash,
    x_pos: null,
    y_pos: null,
    x_per: null,
    y_per: null
  });

  // Initialize Section Observer on DOM Load
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      setupSectionObserver();
    });
  } else {
    setupSectionObserver();
  }

  // =====================================
  // CLICK LOGS + HEATMAP ENGINE
  // =====================================
  document.addEventListener("click", function (e) {
    // Increment the session click counter
    incrementClickCount();

    const target = e.target.closest("button, a, input, select, textarea, [data-id]");
    let clickedId = "body";
    if (target) {
      clickedId = target.id || target.getAttribute("data-target") || target.getAttribute("data-id") || target.tagName.toLowerCase();
    } else if (e.target) {
      clickedId = e.target.id || e.target.tagName.toLowerCase();
    }

    const pageWidth = document.documentElement.scrollWidth || window.innerWidth;
    const pageHeight = document.documentElement.scrollHeight || window.innerHeight;

    const x_per = pageWidth ? Number(((e.pageX / pageWidth) * 100).toFixed(2)) : 0.0;
    const y_per = pageHeight ? Number(((e.pageY / pageHeight) * 100).toFixed(2)) : 0.0;

    pushEvent({
      event_type: "click",
      clicked: clickedId,
      x_pos: e.pageX,
      y_pos: e.pageY,
      x_per: x_per,
      y_per: y_per
    });

    flush(true); // Force immediate delivery on interactive clicks
  });

  // =====================================
  // SCROLL DEPTH ENGINE
  // =====================================
  const trackedDepths = new Set();
  window.addEventListener("scroll", () => {
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    if (docHeight <= 0) return;

    const scrollPercent = Math.round((window.scrollY / docHeight) * 100);

    [25, 50, 75, 90, 100].forEach(level => {
      if (scrollPercent >= level && !trackedDepths.has(level)) {
        trackedDepths.add(level);
        pushEvent({
          event_type: "scroll_depth",
          clicked: "scroll_" + level,
          x_pos: level,
          y_pos: null,
          x_per: null,
          y_per: null
        });
      }
    });
  }, { passive: true });

  // =====================================
  // AUTO FLUSH TIMER
  // =====================================
  setInterval(() => flush(false), FLUSH_INTERVAL_MS);

  // =====================================
  // EXIT EVENT FLUSHING
  // =====================================
  function trackExit() {
    if (currentActiveSection) {
      const timeSpent = Math.round((Date.now() - sectionEnterTime) / 1000);
      pushEvent({
        event_type: "section_duration",
        clicked: currentActiveSection,
        x_pos: timeSpent,
        y_pos: null,
        x_per: null,
        y_per: null
      });
    }
    pushEvent({
      event_type: "session_end",
      clicked: "session_terminated",
      x_pos: null,
      y_pos: null,
      x_per: null,
      y_per: null
    });
    flush(true);
  }

  window.addEventListener("beforeunload", trackExit);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      trackExit();
    }
  });

  // Expose global TrackerEngine for manual calls (SPA Path Routing)
  window.TrackerEngine = {
    logPageView: function (path) {
      const section = path.replace("/", "");
      const VALID_SECTIONS = [
        "home", "about", "skills", "projects", "experience", 
        "education", "certifications", "blog", "testimonials", "contact"
      ];
      if (section && VALID_SECTIONS.includes(section)) {
        trackSectionView(section);
      }
    },
    flush: () => flush(false)
  };
})();
