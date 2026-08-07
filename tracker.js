(function (window, document) {
  "use strict";

  /* ================= CONFIG ================= */
  var ENDPOINT = window.MY_ANALYTICS_URL || "https://insightraw.com/api/track/batch";
  var SESSION_TIMEOUT_MS = 30 * 60 * 1000;

  /* ================= BATCHING CONFIG ================= */
  var BATCH_INTERVAL_MS = 2000;  // Flush every 2 seconds
  var MAX_BATCH_SIZE = 20;       // Or when queue reaches 20 events

  /* ================= UTILS ================= */
  function now() { return Date.now(); }

  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function safeGet(k) {
    try { return localStorage.getItem(k); } catch (_) {}
    return null;
  }

  function safeSet(k, v) {
    try { localStorage.setItem(k, v); } catch (_) {}
  }

  function pageKey() {
    // Hash SPAs (portfolio /#home) → store as /home so Top Pages + User Flow work
    var hash = (location.hash || "").replace(/^#\/?/, "");
    if (hash) {
      var h = hash.split("?")[0];
      return h ? "/" + h : "/";
    }
    return (location.pathname + location.search) || "/";
  }

  function pageUrl() {
    return pageKey() || "/";
  }

  function getUtmParams() {
    var params = new URLSearchParams(location.search);
    var utm = {};
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) {
      var v = params.get(k);
      if (v) utm[k] = v;
    });
    return Object.keys(utm).length > 0 ? utm : null;
  }

  function selector(el) {
    if (!el || el === document.body) return null;
    if (el.id) return el.tagName.toLowerCase() + "#" + el.id;
    return el.tagName.toLowerCase();
  }

  /* ================= DEVICE CONTEXT ================= */
  function deviceContext() {
    return {
      screen: {
        width: screen.width,
        height: screen.height,
        pixelRatio: window.devicePixelRatio || 1
      },
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight
      },
      device: {
        platform: navigator.platform,
        vendor: navigator.vendor,
        maxTouchPoints: navigator.maxTouchPoints || 0
      },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
    };
  }

  /* ================= SCRIPT CONTEXT ================= */
  var script = document.currentScript;
  if (!script) return;

  var SITE_ID =
    script.getAttribute("data-site-id") ||
    window.MY_ANALYTICS_SITE_ID;

  if (!SITE_ID) return;

  /* ================= IDENTITY ================= */
  var user_id = safeGet("ma_uid") || uuid();
  safeSet("ma_uid", user_id);

  var session_id = safeGet("ma_sid");
  var lastSeen = Number(safeGet("ma_last")) || 0;

  if (!session_id || now() - lastSeen > SESSION_TIMEOUT_MS) {
    session_id = uuid();
    safeSet("ma_sid", session_id);
  }

  safeSet("ma_last", now());

  /* ================= CLIENT GEO (country / city / region) ================= */
  // Frontend calls a public HTTPS geo API once; backend stores these fields.
  var geoInfo = null; // { country, city, region, latitude, longitude }

  function loadCachedGeo() {
    try {
      var raw = sessionStorage.getItem("ma_geo");
      if (!raw) return null;
      var g = JSON.parse(raw);
      if (g && g.country) return g;
    } catch (_) {}
    return null;
  }

  function fetchClientGeo() {
    geoInfo = loadCachedGeo();
    if (geoInfo) return;

    // HTTPS-friendly free endpoint (same role as Testing Code ip-api / BigDataCloud)
    fetch("https://api.ip.sb/geoip")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.country) return;
        geoInfo = {
          country: d.country || "",
          city: d.city || "",
          region: d.region_code || "",
          latitude: d.latitude ? parseFloat(d.latitude) : 0,
          longitude: d.longitude ? parseFloat(d.longitude) : 0
        };
        try { sessionStorage.setItem("ma_geo", JSON.stringify(geoInfo)); } catch (_) {}
      })
      .catch(function () {});
  }

  fetchClientGeo();

  /* ================= EVENT QUEUE & BATCHING ================= */
  var eventQueue = [];
  var flushTimer = null;
  var baseContext = deviceContext();
  var actionIndex = 0;

  function flushQueue() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }

    if (eventQueue.length === 0) return;

    var batch = eventQueue.slice();
    eventQueue = [];

    sendBatch(batch);
  }

  function sendBatch(events) {
    safeSet("ma_last", now());

    var payload = {
      site_id: SITE_ID,
      user_id: user_id,
      session_id: session_id,
      user_agent: navigator.userAgent,
      referrer: document.referrer || null,
      context: baseContext,
      events: events
    };

    // Attach client geo so backend can persist country/city/region for dashboard /stats/geo
    if (geoInfo && geoInfo.country) {
      payload.country = geoInfo.country;
      payload.city = geoInfo.city || "";
      payload.region = geoInfo.region || "";
      payload.latitude = geoInfo.latitude || 0;
      payload.longitude = geoInfo.longitude || 0;
    }

    var body = JSON.stringify(payload);

    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(ENDPOINT, body);
      } else {
        fetch(ENDPOINT, {
          method: "POST",
          body: body,
          headers: { "Content-Type": "application/json" },
          keepalive: true
        });
      }
    } catch (_) {}
  }

  function queueEvent(event, props) {
    eventQueue.push({
      event: event,
      url: pageUrl(),
      ts: new Date().toISOString(),
      props: props || {}
    });

    // Immediate flush if queue is full
    if (eventQueue.length >= MAX_BATCH_SIZE) {
      flushQueue();
    } else if (!flushTimer) {
      // Schedule flush after interval
      flushTimer = setTimeout(flushQueue, BATCH_INTERVAL_MS);
    }
  }

  /* ================= SESSION ACTION ================= */
  function track(event, props) {
    actionIndex++;
    queueEvent(event, Object.assign({
      action_index: actionIndex
    }, props || {}));
  }

  /* ================= PAGE VIEW (STRICT) ================= */
  var lastPageKey = null;
  var scrollDepthsSeen = {}; // reset per page for scroll map

  function pageView() {
    var key = pageKey();
    if (key === lastPageKey) return; // HARD GUARANTEE
    lastPageKey = key;
    scrollDepthsSeen = {};

    var props = { page_key: key, page_url: location.href };
    var utms = getUtmParams();
    if (utms) props.utm = utms;

    track("page_view", props);
    // Capture initial scroll position (often 0)
    maybeTrackScrollDepth();
  }

  // Initial load → exactly once
  pageView();

  // SPA navigation
  var _push = history.pushState;
  history.pushState = function () {
    _push.apply(history, arguments);
    pageView();
  };

  var _replace = history.replaceState;
  history.replaceState = function () {
    _replace.apply(history, arguments);
    pageView();
  };

  window.addEventListener("popstate", pageView);
  // Hash-only navigations (portfolio SPA) that don't always go through pushState
  window.addEventListener("hashchange", pageView);

  /* ================= CLICK + SCROLL HEATMAPS ================= */

  function clickPercent(e) {
    var doc = document.documentElement;
    var body = document.body;
    var pageW = Math.max(doc.scrollWidth, body ? body.scrollWidth : 0, window.innerWidth || 0, 1);
    var pageH = Math.max(doc.scrollHeight, body ? body.scrollHeight : 0, window.innerHeight || 0, 1);
    var x = e.pageX != null ? e.pageX : (e.clientX + (window.scrollX || window.pageXOffset || 0));
    var y = e.pageY != null ? e.pageY : (e.clientY + (window.scrollY || window.pageYOffset || 0));
    var x_pct = Math.max(0, Math.min(100, Math.round((x / pageW) * 100)));
    var y_pct = Math.max(0, Math.min(100, Math.round((y / pageH) * 100)));
    return { x_pct: x_pct, y_pct: y_pct, x_per: x_pct, y_per: y_pct };
  }

  // Rage click: 3+ clicks near the same spot within 1s
  var recentClicks = [];
  function isRageClick(x_pct, y_pct) {
    var t = now();
    recentClicks = recentClicks.filter(function (c) { return t - c.t < 1000; });
    recentClicks.push({ t: t, x: x_pct, y: y_pct });
    var near = recentClicks.filter(function (c) {
      return Math.abs(c.x - x_pct) <= 5 && Math.abs(c.y - y_pct) <= 5;
    });
    return near.length >= 3;
  }

  document.addEventListener("click", function (e) {
    var el = e.target;
    if (!el || el === document.documentElement || el === document.body) return;

    var pct = clickPercent(e);
    var tag = el.tagName || "";
    var props = {
      tag: tag,
      selector: selector(el),
      text: ((el.innerText || el.value || "") + "").slice(0, 80),
      page_key: lastPageKey,
      x_pct: pct.x_pct,
      y_pct: pct.y_pct,
      x_per: pct.x_per,
      y_per: pct.y_per
    };
    if (isRageClick(pct.x_pct, pct.y_pct)) {
      props.type = "rage";
      props.click_type = "rage";
    }
    track("ui.click", props);
  }, true);

  function maybeTrackScrollDepth() {
    var doc = document.documentElement;
    var scrollable = Math.max(doc.scrollHeight - window.innerHeight, 0);
    var pct = scrollable <= 0 ? 100 : Math.round((window.scrollY / scrollable) * 100);
    if (pct > 100) pct = 100;
    var marks = [0, 10, 25, 50, 75, 90, 100];
    for (var i = 0; i < marks.length; i++) {
      var level = marks[i];
      if (pct >= level && !scrollDepthsSeen[level]) {
        scrollDepthsSeen[level] = true;
        track("scroll_depth", {
          depth_pct: level,
          page_key: lastPageKey
        });
      }
    }
  }

  var scrollTimer = null;
  window.addEventListener("scroll", function () {
    if (scrollTimer) return;
    scrollTimer = setTimeout(function () {
      scrollTimer = null;
      maybeTrackScrollDepth();
    }, 200);
  }, { passive: true });

  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (!f || f.tagName !== "FORM") return;

    track("ui.form_submit", {
      selector: selector(f),
      action: f.action || null,
      method: f.method || null,
      page_key: lastPageKey
    });
  }, true);

  document.addEventListener("visibilitychange", function () {
    track("page_visibility", {
      state: document.visibilityState
    });
    if (document.visibilityState === "hidden") {
      flushQueue();
    }
  });

  window.addEventListener("beforeunload", function () {
    track("session_end");
    flushQueue();
  });

  window.addEventListener("pagehide", function () {
    flushQueue();
  });

  window.addEventListener("error", function (e) {
    track("error_js", {
      message: e.message,
      file: e.filename,
      line: e.lineno
    });
  });

  window.addEventListener("unhandledrejection", function (e) {
    track("error_promise", {
      reason: e.reason ? e.reason.toString() : null
    });
  });

  /* ================= WEB VITALS ================= */
  var webVitals = {
    lcp: null,
    cls: 0,
    fid: null
  };
  var webVitalsSent = false;

  function sendWebVitals() {
    if (webVitalsSent) return;
    if (webVitals.lcp === null) return; // Wait for at least LCP

    webVitalsSent = true;
    track("web_vitals", {
      lcp: webVitals.lcp,
      cls: webVitals.cls,
      fid: webVitals.fid || 0,
      page_key: lastPageKey
    });
    // Flush immediately since web vitals are typically sent on page hide
    flushQueue();
  }

  // Largest Contentful Paint
  try {
    var lcpObserver = new PerformanceObserver(function (list) {
      var entries = list.getEntries();
      if (entries.length > 0) {
        var lastEntry = entries[entries.length - 1];
        webVitals.lcp = lastEntry.startTime;
      }
    });
    lcpObserver.observe({ type: "largest-contentful-paint", buffered: true });
  } catch (_) {}

  // Cumulative Layout Shift
  try {
    var clsObserver = new PerformanceObserver(function (list) {
      var entries = list.getEntries();
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].hadRecentInput) {
          webVitals.cls += entries[i].value;
        }
      }
    });
    clsObserver.observe({ type: "layout-shift", buffered: true });
  } catch (_) {}

  // First Input Delay
  try {
    var fidObserver = new PerformanceObserver(function (list) {
      var entries = list.getEntries();
      if (entries.length > 0) {
        webVitals.fid = entries[0].processingStart - entries[0].startTime;
        fidObserver.disconnect();
      }
    });
    fidObserver.observe({ type: "first-input", buffered: true });
  } catch (_) {}

  // Send web vitals on page hide or after timeout
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      sendWebVitals();
    }
  });

  window.addEventListener("pagehide", sendWebVitals);

  // Fallback: send after 10 seconds if page stays visible
  setTimeout(function () {
    if (!webVitalsSent && webVitals.lcp !== null) {
      sendWebVitals();
    }
  }, 10000);

  /* ================= PUBLIC API ================= */
  window.analytics = Object.freeze({
    track: function (event, props) {
      track(event, props);
    },
    page: pageView,
    identify: function (id) {
      if (!id) return;
      user_id = id;
      safeSet("ma_uid", id);
      var api = window.INSIGHTRAW_API_URL || ENDPOINT.replace(/\/track.*/, "");
      fetch(api + "/cro/identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ site_id: SITE_ID, visitor_id: user_id, alias_id: id, alias_type: "client" })
      }).catch(function () {});
    },
    flush: flushQueue
  });

  // Compatibility for portfolio site.js (junior TrackerEngine.logPageView("/about"))
  window.TrackerEngine = {
    logPageView: function (path) {
      var key = path || pageKey();
      if (!key) return;
      if (key.charAt(0) !== "/") key = "/" + key;
      if (key === lastPageKey) return;
      lastPageKey = key;
      track("page_view", { page_key: key, page_url: location.href });
    },
    flush: flushQueue
  };

  window.InsightRaw = window.InsightRaw || {};
  window.InsightRaw.trackPurchase = function (payload) { track("purchase", payload || {}); };
  window.InsightRaw.trackAddToCart = function (payload) { track("add_to_cart", payload || {}); };
  window.InsightRaw.trackBeginCheckout = function (payload) { track("begin_checkout", payload || {}); };

  (function loadCro() {
    var api = window.INSIGHTRAW_API_URL || ENDPOINT.replace(/\/track.*/, "");
    fetch(api + "/cro/config?site_id=" + encodeURIComponent(SITE_ID) + "&visitor_id=" + encodeURIComponent(user_id))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data && data.visitor_id) {
          user_id = data.visitor_id;
          safeSet("ma_uid", user_id);
        }
        if (data && data.cro_script_url) {
          var s = document.createElement("script");
          s.src = data.cro_script_url;
          s.async = true;
          s.setAttribute("data-site-id", SITE_ID);
          document.head.appendChild(s);
        }
      })
      .catch(function () {});
  })();

})(window, document);

 