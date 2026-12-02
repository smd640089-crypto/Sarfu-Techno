/**
 * My Merchant Owner Web Dashboard — Live Cloud Firestore ERP Engine
 * Powered By Sarfu Tech
 *
 * Strictly Owner-only analytics & management portal backed by real-time
 * Firestore listeners on the named My Merchant database.
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  collection,
  doc,
  query,
  where,
  getDocs,
  getDoc,
  onSnapshot,
  updateDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

import {
  FIREBASE_CONFIG,
  FIRESTORE_DATABASE_ID,
  APP_CONFIG_DOC_ID,
} from "./firebase-config.js";

const app = initializeApp(FIREBASE_CONFIG, "my-merchant-owner-dashboard");
const auth = getAuth(app);
const db = initializeFirestore(app, {}, FIRESTORE_DATABASE_ID);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// ============================================================================
// APPLICATION STATE
// ============================================================================
const state = {
  user: null,
  ownedShops: [],
  activeShop: null,
  appConfig: null,
  subscription: null,
  subscriptionRequests: [],
  sales: [],
  saleItems: [],
  products: [],
  variants: [],
  purchases: [],
  customers: [],
  suppliers: [],
  expenses: [],
  staffMembers: [],
  activeTab: "dashboard",
  chartRange: "7D",
  selectedChartIndex: null,
  reportsRange: "7D",
  inventoryFilter: "ALL",
  salesPaymentFilter: "ALL",
  productsCategoryFilter: "ALL",
  searchQuery: "",
  unsubs: [],
};

// ============================================================================
// HELPERS
// ============================================================================
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInr(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Math.round(num));
}

function formatNumber(n) {
  return new Intl.NumberFormat("en-IN").format(Number(n) || 0);
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return ts;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (typeof ts.seconds === "number") return ts.seconds * 1000;
  return 0;
}

function formatDateShort(ms) {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(ms) {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function startOfTodayMillis() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfMonthMillis() {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function isRangeMatch(ms, range) {
  if (!ms) return false;
  if (range === "ALL") return true;
  const now = Date.now();
  if (range === "TODAY") return ms >= startOfTodayMillis();
  if (range === "7D") return ms >= now - 7 * 86400000;
  if (range === "30D") return ms >= now - 30 * 86400000;
  return true;
}

function base64ToImgSrc(b64) {
  if (!b64 || typeof b64 !== "string") return "";
  const trimmed = b64.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:") || trimmed.startsWith("http")) return trimmed;
  return `data:image/jpeg;base64,${trimmed}`;
}

function initialsOf(name) {
  const parts = String(name || "M").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// Canonical Firestore field accessors (matches Android VastraModels.kt + legacy fallbacks)
function getStaffName(m) {
  return String(m?.staffName || m?.name || "").trim();
}
function getStaffMobile(m) {
  return String(m?.staffMobile || m?.mobileNumber || m?.mobile || "").trim();
}
function getStaffEmail(m) {
  return String(m?.staffEmail || m?.email || "").trim();
}
function isStaffActive(m) {
  return m?.active !== false && m?.isActive !== false;
}
function getContactMobile(rec) {
  return String(rec?.mobile || rec?.mobileNumber || "").trim();
}
function isProductActive(p) {
  return p?.active !== false && p?.isActive !== false;
}
function isVariantActive(v) {
  return v?.archived !== true && v?.isActive !== false;
}

function showToast(msg, isError = false) {
  const box = $("toast-container");
  if (!box) return;
  const el = document.createElement("div");
  el.className = `toast ${isError ? "toast-error" : ""}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function getRequestedShopIdFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get("shop") || "").trim();
  } catch {
    return "";
  }
}

function clearSubscriptions() {
  state.unsubs.forEach((fn) => {
    try { fn(); } catch {}
  });
  state.unsubs = [];
}

// ============================================================================
// AUTHENTICATION FLOW
// ============================================================================
function showScreen(mode) {
  $("auth-screen").classList.toggle("hidden", mode !== "auth");
  $("blocked-screen").classList.toggle("hidden", mode !== "blocked");
  $("dashboard-shell").classList.toggle("hidden", mode !== "dashboard");
}

function showAuthError(message, code = "") {
  const errBox = $("auth-error-box");
  errBox.textContent = message;
  errBox.classList.remove("hidden");
  if (code === "auth/unauthorized-domain") {
    $("auth-hostname-code").textContent = window.location.hostname || window.location.host;
    $("unauthorized-domain-box").classList.remove("hidden");
  }
}

async function handleOwnerSignIn() {
  const btn = $("owner-google-signin-btn");
  const lbl = $("owner-signin-label");
  $("auth-error-box").classList.add("hidden");
  $("unauthorized-domain-box").classList.add("hidden");
  btn.disabled = true;
  lbl.textContent = "Signing in...";
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    if (err?.code === "auth/popup-blocked" || err?.code === "auth/operation-not-supported-in-this-environment") {
      try {
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redirErr) {
        showAuthError(redirErr?.message || "Sign-in failed.", redirErr?.code);
      }
    } else if (err?.code !== "auth/popup-closed-by-user") {
      showAuthError(err?.message || "Could not sign in with Google.", err?.code);
    }
    btn.disabled = false;
    lbl.textContent = "Shop Owner Login";
  }
}

async function handleSignOut() {
  clearSubscriptions();
  state.ownedShops = [];
  state.activeShop = null;
  await signOut(auth);
  showScreen("auth");
}

// Handle redirect sign-in results gracefully
getRedirectResult(auth).catch((err) => {
  if (err && err.code) showAuthError(err.message || "Redirect sign-in failed.", err.code);
});

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  const btn = $("owner-google-signin-btn");
  const lbl = $("owner-signin-label");
  if (btn) btn.disabled = false;
  if (lbl) lbl.textContent = "Shop Owner Login";

  if (!user) {
    clearSubscriptions();
    showScreen("auth");
    return;
  }

  try {
    // Query using memberUids (matches zero-trust Firestore rules for EVERY shop owner)
    // and strictly verify ownerUid === user.uid so non-owner staff cannot enter Owner Dashboard.
    const memberShopsQuery = query(
      collection(db, "shops"),
      where("memberUids", "array-contains", user.uid)
    );
    const snap = await getDocs(memberShopsQuery);
    const shops = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((s) => s.ownerUid === user.uid);

    if (shops.length === 0) {
      $("blocked-title").textContent = "Shop Owner Account Required";
      $("blocked-message").textContent =
        "No My Merchant shop is owned by " +
        (user.email || "this account") +
        ". Staff accounts cannot access the Owner Web Dashboard. Please sign in with your Shop Owner Google account.";
      showScreen("blocked");
      return;
    }

    state.ownedShops = shops;
    const urlShopId = getRequestedShopIdFromUrl();
    const matched = shops.find((s) => (s.shopId || s.id) === urlShopId) || shops[0];
    populateHeaderProfile(user);
    populateShopSelector(shops, matched.shopId || matched.id);
    showScreen("dashboard");
    attachShopListeners(matched);
  } catch (err) {
    console.error("Failed to load owned shops:", err);
    $("blocked-title").textContent = "Could Not Load Shop Data";
    $("blocked-message").textContent = err?.message || "Permission denied or network error.";
    showScreen("blocked");
  }
});

function populateHeaderProfile(user) {
  const displayName = user.displayName || (user.email ? user.email.split("@")[0] : "Owner");
  $("owner-name-label").textContent = displayName;
  $("dropdown-owner-name").textContent = displayName;
  $("dropdown-owner-email").textContent = user.email || "";

  const avatarEl = $("owner-avatar");
  if (user.photoURL) {
    avatarEl.innerHTML = `<img src="${escapeHtml(user.photoURL)}" alt="${escapeHtml(displayName)}" referrerpolicy="no-referrer" />`;
  } else {
    avatarEl.textContent = initialsOf(displayName);
  }
}

function populateShopSelector(shops, selectedId) {
  const sel = $("shop-selector");
  sel.innerHTML = "";
  shops.forEach((s) => {
    const id = s.shopId || s.id;
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = s.shopName || "Main Branch";
    if (id === selectedId) opt.selected = true;
    sel.appendChild(opt);
  });
}

// ============================================================================
// REAL-TIME FIRESTORE LISTENERS (Composite-Index Free)
// ============================================================================
function attachShopListeners(shopDoc) {
  clearSubscriptions();
  const shopId = shopDoc.shopId || shopDoc.id;
  const uid = state.user.uid;
  state.activeShop = shopDoc;

  // Live Shop doc
  state.unsubs.push(
    onSnapshot(doc(db, "shops", shopId), (snap) => {
      if (snap.exists()) {
        state.activeShop = { id: snap.id, ...snap.data() };
        renderActiveView();
      }
    })
  );

  // Live AppConfig doc
  state.unsubs.push(
    onSnapshot(doc(db, "appConfig", APP_CONFIG_DOC_ID), (snap) => {
      if (snap.exists()) {
        state.appConfig = snap.data();
        if (state.activeTab === "subscription") renderSubscriptionTab();
      }
    })
  );

  // Live Subscription doc
  state.unsubs.push(
    onSnapshot(doc(db, "subscriptions", shopId), (snap) => {
      state.subscription = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      if (state.activeTab === "subscription") renderSubscriptionTab();
    })
  );

  // Helper for shop-scoped collections matching Firestore security rules
  const watchCollection = (colName, targetKey, sortField = "createdAt") => {
    const q = query(
      collection(db, colName),
      where("shopId", "==", shopId),
      where("memberUids", "array-contains", uid)
    );
    state.unsubs.push(
      onSnapshot(
        q,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (sortField) {
            list.sort((a, b) => toMillis(b[sortField]) - toMillis(a[sortField]));
          }
          state[targetKey] = list;
          renderAllBadges();
          renderActiveView();
        },
        (err) => {
          console.warn(`Listener error for ${colName}:`, err?.message);
        }
      )
    );
  };

  watchCollection("sales", "sales", "createdAt");
  watchCollection("saleItems", "saleItems", null);
  watchCollection("products", "products", "createdAt");
  watchCollection("productVariants", "variants", null);
  watchCollection("purchases", "purchases", "createdAt");
  watchCollection("customers", "customers", "createdAt");
  watchCollection("suppliers", "suppliers", "createdAt");
  watchCollection("expenses", "expenses", "createdAt");
  watchCollection("shopMembers", "staffMembers", "createdAt");

  // Subscription requests (ownerUid scoped)
  const reqQ = query(
    collection(db, "subscriptionRequests"),
    where("shopId", "==", shopId),
    where("ownerUid", "==", uid)
  );
  state.unsubs.push(
    onSnapshot(
      reqQ,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        state.subscriptionRequests = list;
        if (state.activeTab === "subscription") renderSubscriptionTab();
      },
      () => {}
    )
  );
}

// ============================================================================
// NAVIGATION & GLOBAL CONTROLS
// ============================================================================
function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
  closeMobileSidebar();
  renderActiveView();
}

function closeMobileSidebar() {
  $("erp-sidebar").classList.remove("open");
  $("sidebar-backdrop").classList.add("hidden");
}

function renderAllBadges() {
  const activeVariants = state.variants.filter(isVariantActive);
  const outCount = activeVariants.filter((v) => (Number(v.quantity) || 0) <= 0).length;
  const lowCount = activeVariants.filter((v) => {
    const q = Number(v.quantity) || 0;
    const t = Number(v.lowStockThreshold) || Number(state.activeShop?.lowStockDefaultThreshold) || 5;
    return q > 0 && q <= t;
  }).length;
  const totalAlerts = outCount + lowCount;

  const navBadge = $("nav-lowstock-badge");
  const topDot = $("notif-dot");
  if (totalAlerts > 0) {
    navBadge.textContent = totalAlerts > 99 ? "99+" : String(totalAlerts);
    navBadge.classList.remove("hidden");
    topDot.classList.remove("hidden");
  } else {
    navBadge.classList.add("hidden");
    topDot.classList.add("hidden");
  }
}

function renderActiveView() {
  switch (state.activeTab) {
    case "dashboard": renderDashboard(); break;
    case "sales": renderSalesTab(); break;
    case "products": renderProductsTab(); break;
    case "inventory": renderInventoryTab(); break;
    case "purchase": renderPurchaseTab(); break;
    case "staff": renderStaffTab(); break;
    case "customers": renderCustomersTab(); break;
    case "suppliers": renderSuppliersTab(); break;
    case "reports": renderReportsTab(); break;
    case "settings": renderSettingsTab(); break;
    case "subscription": renderSubscriptionTab(); break;
  }
  if (state.searchQuery) {
    renderGlobalSearchDropdown();
  }
}

// ============================================================================
// TAB 1: DASHBOARD (Exact Reference ERP Structure in My Merchant Green)
// ============================================================================
function renderDashboard() {
  const completedSales = state.sales.filter((s) => s.status !== "REFUNDED");
  const todayStart = startOfTodayMillis();
  const todaySales = completedSales.filter((s) => toMillis(s.createdAt) >= todayStart);
  const todayTotal = todaySales.reduce((acc, s) => acc + (Number(s.finalTotal) || 0), 0);

  const activeVariants = state.variants.filter(isVariantActive);
  const totalStockUnits = activeVariants.reduce((acc, v) => acc + Math.max(0, Number(v.quantity) || 0), 0);
  const activeProductsCount = state.products.filter(isProductActive).length;
  const activeStaffCount = state.staffMembers.filter(
    (m) => isStaffActive(m) && String(m.role || "STAFF").toUpperCase() !== "OWNER"
  ).length;

  const outOfStockCount = activeVariants.filter((v) => (Number(v.quantity) || 0) <= 0).length;
  const lowStockCount = activeVariants.filter((v) => {
    const q = Number(v.quantity) || 0;
    const t = Number(v.lowStockThreshold) || Number(state.activeShop?.lowStockDefaultThreshold) || 5;
    return q > 0 && q <= t;
  }).length;

  // 1. Top 4 KPI Cards
  $("kpi-today-sales").textContent = formatInr(todayTotal);
  $("kpi-total-bills").textContent = formatNumber(state.sales.length);
  $("kpi-total-stock").textContent = formatNumber(totalStockUnits);
  $("kpi-active-staff").textContent = formatNumber(activeStaffCount);

  // 2. Sales Overview Spline Area Chart
  renderSalesOverviewChart(completedSales);

  // 3. Top Selling Products (Top 5)
  renderTopSellingProducts();

  // 4. Payment Summary Donut Chart
  renderPaymentDonut(completedSales);

  // 5. Inventory Overview Card
  $("inv-total-products").textContent = formatNumber(activeProductsCount);
  $("inv-available-stock").textContent = formatNumber(totalStockUnits);
  $("inv-low-stock").textContent = formatNumber(lowStockCount);
  $("inv-out-stock").textContent = formatNumber(outOfStockCount);

  // 6. Recent Transactions Table
  renderRecentTransactions();
}

let salesChartResizeObserver = null;
let salesChartResizeRaf = 0;

function isUpiPaymentMethod(method) {
  const m = String(method || "").toUpperCase();
  return m === "QR" || m === "UPI" || m === "ONLINE";
}

function renderSalesOverviewChart(completedSales) {
  const wrap = $("sales-chart-wrap");
  if (!wrap) return;

  const buckets = buildChartBuckets(completedSales, state.chartRange);
  const measuredW = Math.round(wrap.getBoundingClientRect().width || wrap.clientWidth || 0);
  const width = Math.max(280, measuredW || 340);
  const isCompact = width < 460;
  const height = isCompact ? 210 : 242;
  const pad = {
    top: 20,
    right: isCompact ? 22 : 26,
    bottom: 32,
    left: isCompact ? 44 : 50,
  };
  const innerW = Math.max(120, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;

  const maxRaw = Math.max(...buckets.map((b) => b.value), 0);
  const maxVal = maxRaw <= 0 ? 1000 : Math.ceil(maxRaw / 100) * 100;
  const yTicks = 4;

  const points = buckets.map((b, i) => {
    const x = pad.left + (buckets.length === 1 ? innerW / 2 : (i / (buckets.length - 1)) * innerW);
    const y = pad.top + innerH - (b.value / maxVal) * innerH;
    return { x, y, ...b };
  });

  // Determine default active point: keep valid user selection, otherwise latest day with sales (or last bucket)
  let activeIdx = state.selectedChartIndex;
  if (activeIdx === null || activeIdx < 0 || activeIdx >= points.length) {
    let lastNonZero = -1;
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i].value > 0) {
        lastNonZero = i;
        break;
      }
    }
    activeIdx = lastNonZero >= 0 ? lastNonZero : Math.max(0, points.length - 1);
    state.selectedChartIndex = activeIdx;
  }

  // Smooth cubic bezier curve path
  let lineD = "";
  if (points.length > 0) {
    lineD = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const midX = ((p0.x + p1.x) / 2).toFixed(1);
      lineD += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
  }

  const areaD = points.length
    ? `${lineD} L ${points[points.length - 1].x.toFixed(1)} ${(pad.top + innerH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(pad.top + innerH).toFixed(1)} Z`
    : "";

  let gridLines = "";
  for (let i = 0; i <= yTicks; i++) {
    const val = Math.round((maxVal / yTicks) * i);
    const y = pad.top + innerH - (i / yTicks) * innerH;
    const label = val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : String(val);
    gridLines += `
      <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="#EDE8F8" stroke-dasharray="${i === 0 ? "0" : "4 4"}" stroke-width="1" />
      <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#7D7896" font-size="${isCompact ? 10.5 : 11}" font-weight="500">${label}</text>
    `;
  }

  // Auto-spaced X-axis labels so 30D, 7D, and Today never collide or clip on mobile
  const maxXLabels = state.chartRange === "30D" ? (isCompact ? 5 : 7) : points.length;
  const labelStep = points.length > maxXLabels ? Math.ceil((points.length - 1) / (maxXLabels - 1)) : 1;
  const xLabels = points
    .map((p, idx) => {
      if (state.chartRange === "30D") {
        const isLast = idx === points.length - 1;
        const isStep = idx % labelStep === 0;
        const tooCloseToLast = !isLast && points.length - 1 - idx < Math.max(2, Math.floor(labelStep * 0.6));
        if ((!isStep && !isLast) || tooCloseToLast) return "";
      }
      const anchor = idx === 0 && isCompact ? "start" : idx === points.length - 1 && isCompact ? "end" : "middle";
      const tx = idx === 0 && isCompact ? p.x - 4 : idx === points.length - 1 && isCompact ? p.x + 4 : p.x;
      return `<text x="${tx.toFixed(1)}" y="${height - 8}" text-anchor="${anchor}" fill="#6B6782" font-size="${isCompact ? 10.5 : 11.5}" font-weight="600" class="chart-x-label" data-idx="${idx}">${escapeHtml(p.label)}</text>`;
    })
    .join("");

  const dotRadius = state.chartRange === "30D" ? (isCompact ? 3 : 3.6) : (isCompact ? 4.2 : 4.8);
  const dots = points
    .map(
      (p, idx) => `
      <circle
        cx="${p.x.toFixed(1)}"
        cy="${p.y.toFixed(1)}"
        r="${dotRadius}"
        fill="#FFFFFF"
        stroke="#7F3FF7"
        stroke-width="2.2"
        class="chart-dot"
        data-idx="${idx}"
        style="opacity:${p.value > 0 ? 1 : 0.38}"
      />`
    )
    .join("");

  const activePt = points[activeIdx] || { x: pad.left, y: pad.top + innerH, fullLabel: "—", value: 0, billCount: 0, cashTotal: 0, upiTotal: 0 };

  wrap.innerHTML = `
    <div id="sales-chart-inspector" class="chart-inspector-bar" aria-live="polite"></div>
    <div class="sales-chart-stage">
      <svg
        id="sales-chart-svg"
        viewBox="0 0 ${width} ${height}"
        width="${width}"
        height="${height}"
        class="sales-chart-svg"
        role="img"
        aria-label="Interactive sales overview chart"
      >
        <defs>
          <linearGradient id="merchantAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#7F3FF7" stop-opacity="0.30" />
            <stop offset="100%" stop-color="#A77BFF" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${gridLines}
        <line
          id="sales-chart-crosshair"
          x1="${activePt.x.toFixed(1)}"
          y1="${pad.top}"
          x2="${activePt.x.toFixed(1)}"
          y2="${(pad.top + innerH).toFixed(1)}"
          stroke="#7F3FF7"
          stroke-opacity="0.45"
          stroke-dasharray="4 3"
          stroke-width="1.5"
        />
        <path d="${areaD}" fill="url(#merchantAreaGrad)" />
        <path d="${lineD}" fill="none" stroke="#6428D9" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        ${dots}
        <circle
          id="sales-chart-halo"
          cx="${activePt.x.toFixed(1)}"
          cy="${activePt.y.toFixed(1)}"
          r="11"
          fill="#7F3FF7"
          fill-opacity="0.18"
        />
        <circle
          id="sales-chart-active-dot"
          cx="${activePt.x.toFixed(1)}"
          cy="${activePt.y.toFixed(1)}"
          r="6"
          fill="#7F3FF7"
          stroke="#FFFFFF"
          stroke-width="2.5"
        />
        ${xLabels}
        <rect
          id="sales-chart-hit-area"
          x="${pad.left - 12}"
          y="${pad.top - 10}"
          width="${innerW + 24}"
          height="${innerH + 34}"
          fill="transparent"
          style="cursor:pointer"
        />
      </svg>
    </div>
  `;

  const inspectorEl = $("sales-chart-inspector");
  const crosshairEl = $("sales-chart-crosshair");
  const haloEl = $("sales-chart-halo");
  const activeDotEl = $("sales-chart-active-dot");
  const svgEl = $("sales-chart-svg");

  function setActivePoint(idx) {
    const clamped = Math.max(0, Math.min(points.length - 1, idx));
    const pt = points[clamped];
    if (!pt) return;
    state.selectedChartIndex = clamped;

    if (crosshairEl) {
      crosshairEl.setAttribute("x1", pt.x.toFixed(1));
      crosshairEl.setAttribute("x2", pt.x.toFixed(1));
    }
    if (haloEl) {
      haloEl.setAttribute("cx", pt.x.toFixed(1));
      haloEl.setAttribute("cy", pt.y.toFixed(1));
    }
    if (activeDotEl) {
      activeDotEl.setAttribute("cx", pt.x.toFixed(1));
      activeDotEl.setAttribute("cy", pt.y.toFixed(1));
    }

    wrap.querySelectorAll(".chart-x-label").forEach((lbl) => {
      const isSelected = Number(lbl.dataset.idx) === clamped;
      lbl.setAttribute("fill", isSelected ? "#6428D9" : "#6B6782");
      lbl.setAttribute("font-weight", isSelected ? "800" : "600");
    });

    if (inspectorEl) {
      const billsLabel = `${pt.billCount} ${pt.billCount === 1 ? "Bill" : "Bills"}`;
      inspectorEl.innerHTML = `
        <div class="inspector-main">
          <div class="inspector-date-row">
            <span class="inspector-date">${escapeHtml(pt.fullLabel)}</span>
            <span class="inspector-bills-pill">${billsLabel}</span>
          </div>
          <div class="inspector-sales-val">${formatInr(pt.value)}</div>
        </div>
        <div class="inspector-split">
          <span class="split-chip split-cash"><i class="split-dot"></i>Cash ${formatInr(pt.cashTotal)}</span>
          <span class="split-chip split-upi"><i class="split-dot"></i>UPI ${formatInr(pt.upiTotal)}</span>
        </div>
      `;
    }
  }

  function pickIndexFromClientX(clientX) {
    if (!svgEl || points.length === 0) return;
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width) return;
    const relX = ((clientX - rect.left) / rect.width) * width;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const dist = Math.abs(points[i].x - relX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setActivePoint(bestIdx);
  }

  setActivePoint(activeIdx);

  let isDragging = false;
  svgEl.addEventListener("pointerdown", (e) => {
    isDragging = true;
    pickIndexFromClientX(e.clientX);
  });
  svgEl.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" || isDragging) {
      pickIndexFromClientX(e.clientX);
    }
  });
  svgEl.addEventListener("pointerup", () => { isDragging = false; });
  svgEl.addEventListener("pointercancel", () => { isDragging = false; });
  svgEl.addEventListener("click", (e) => {
    pickIndexFromClientX(e.clientX);
  });

  // Re-measure cleanly on phone rotation, browser resize, or desktop-mode toggle
  if (!salesChartResizeObserver && typeof ResizeObserver !== "undefined") {
    let lastW = width;
    salesChartResizeObserver = new ResizeObserver((entries) => {
      const nextW = Math.round(entries[0]?.contentRect?.width || 0);
      if (nextW >= 240 && Math.abs(nextW - lastW) > 6) {
        lastW = nextW;
        cancelAnimationFrame(salesChartResizeRaf);
        salesChartResizeRaf = requestAnimationFrame(() => {
          if (state.activeTab === "dashboard" && state.activeShop) {
            const validSales = state.sales.filter((s) => s.status !== "REFUNDED");
            renderSalesOverviewChart(validSales);
          }
        });
      }
    });
    salesChartResizeObserver.observe(wrap);
  }
}

function aggregateSalesBucket(salesList) {
  let value = 0;
  let cashTotal = 0;
  let upiTotal = 0;
  salesList.forEach((s) => {
    const amt = Number(s.finalTotal) || 0;
    value += amt;
    if (isUpiPaymentMethod(s.paymentMethod)) {
      upiTotal += amt;
    } else {
      cashTotal += amt;
    }
  });
  return {
    value,
    billCount: salesList.length,
    cashTotal,
    upiTotal,
  };
}

function buildChartBuckets(completedSales, range) {
  const now = new Date();
  if (range === "TODAY") {
    const slots = [
      { label: "9 AM", fullLabel: "Today • Morning (12 AM–12 PM)", start: 0, end: 12 },
      { label: "12 PM", fullLabel: "Today • Midday (12–3 PM)", start: 12, end: 15 },
      { label: "3 PM", fullLabel: "Today • Afternoon (3–6 PM)", start: 15, end: 18 },
      { label: "6 PM", fullLabel: "Today • Evening (6–9 PM)", start: 18, end: 21 },
      { label: "9 PM", fullLabel: "Today • Night (9 PM–12 AM)", start: 21, end: 24 },
    ];
    const todayStart = startOfTodayMillis();
    const todayOnly = completedSales.filter((s) => toMillis(s.createdAt) >= todayStart);
    return slots.map((slot) => {
      const matched = todayOnly.filter((s) => {
        const h = new Date(toMillis(s.createdAt)).getHours();
        return h >= slot.start && h < slot.end;
      });
      return {
        label: slot.label,
        fullLabel: slot.fullLabel,
        ...aggregateSalesBucket(matched),
      };
    });
  }

  const daysCount = range === "30D" ? 30 : 7;
  const buckets = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const startMs = d.getTime();
    const endMs = startMs + 86400000;
    const matched = completedSales.filter((s) => {
      const ms = toMillis(s.createdAt);
      return ms >= startMs && ms < endMs;
    });

    const label =
      range === "7D"
        ? d.toLocaleDateString("en-IN", { weekday: "short" })
        : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
    buckets.push({
      label,
      fullLabel: d.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" }),
      ...aggregateSalesBucket(matched),
    });
  }
  return buckets;
}

function renderTopSellingProducts() {
  const container = $("top-products-list");
  const validSaleIds = new Set(state.sales.filter((s) => s.status !== "REFUNDED").map((s) => s.id));
  const counts = new Map();

  state.saleItems.forEach((item) => {
    if (!validSaleIds.has(item.saleId)) return;
    const key = item.productId || item.productName || "Product";
    const prev = counts.get(key) || {
      productId: item.productId,
      name: item.productName || "Item",
      qty: 0,
    };
    prev.qty += Number(item.quantity) || 0;
    counts.set(key, prev);
  });

  const ranked = Array.from(counts.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 5);

  if (ranked.length === 0) {
    container.innerHTML = `<div class="empty-mini">Complete a sale in My Merchant app to see top-selling products here.</div>`;
    return;
  }

  const productMap = new Map(state.products.map((p) => [p.id, p]));
  container.innerHTML = ranked
    .map((item, i) => {
      const prod = productMap.get(item.productId);
      const imgSrc = base64ToImgSrc(prod?.photoBase64);
      const thumb = imgSrc
        ? `<img src="${imgSrc}" alt="${escapeHtml(item.name)}" />`
        : escapeHtml(initialsOf(item.name));
      return `
        <div class="top-prod-item">
          <div class="top-prod-thumb">${thumb}</div>
          <div class="top-prod-name">${i + 1}. ${escapeHtml(item.name)}</div>
          <div class="top-prod-qty">${formatNumber(item.qty)}</div>
        </div>
      `;
    })
    .join("");
}

function renderPaymentDonut(completedSales) {
  const upiTotal = completedSales
    .filter((s) => String(s.paymentMethod || "").toUpperCase() === "QR")
    .reduce((acc, s) => acc + (Number(s.finalTotal) || 0), 0);
  const cashTotal = completedSales
    .filter((s) => String(s.paymentMethod || "").toUpperCase() !== "QR")
    .reduce((acc, s) => acc + (Number(s.finalTotal) || 0), 0);

  const grand = upiTotal + cashTotal;
  const upiPct = grand > 0 ? Math.round((upiTotal / grand) * 100) : 0;
  const cashPct = grand > 0 ? 100 - upiPct : 0;

  $("upi-pct-label").textContent = `${upiPct}%`;
  $("cash-pct-label").textContent = `${cashPct}%`;
  $("upi-amt-label").textContent = formatInr(upiTotal);
  $("cash-amt-label").textContent = formatInr(cashTotal);

  const r = 56;
  const circ = 2 * Math.PI * r;
  const upiDash = grand > 0 ? (upiPct / 100) * circ : 0;

  $("payment-donut-wrap").innerHTML = `
    <svg viewBox="0 0 160 160" width="162" height="162" aria-label="Payment method split">
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="#E8E1FA" stroke-width="26" />
      <circle
        cx="80"
        cy="80"
        r="${r}"
        fill="none"
        stroke="#7F3FF7"
        stroke-width="26"
        stroke-dasharray="${upiDash.toFixed(1)} ${circ.toFixed(1)}"
        transform="rotate(-90 80 80)"
      />
      <text x="80" y="77" text-anchor="middle" fill="#14112B" font-size="14" font-weight="800">${grand > 0 ? upiPct + "%" : "0%"}</text>
      <text x="80" y="94" text-anchor="middle" fill="#6B6782" font-size="10.5" font-weight="600">UPI Share</text>
    </svg>
  `;
}

function renderRecentTransactions() {
  const tbody = $("recent-transactions-body");
  const q = state.searchQuery.toLowerCase();
  const filtered = state.sales
    .filter((s) => {
      if (!q) return true;
      return (
        String(s.invoiceNumber || "").toLowerCase().includes(q) ||
        String(s.staffName || "").toLowerCase().includes(q) ||
        String(s.customerName || "").toLowerCase().includes(q)
      );
    })
    .slice(0, 8);

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">No transactions recorded yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((s) => {
      const isRefunded = s.status === "REFUNDED";
      const methodLabel = String(s.paymentMethod || "").toUpperCase() === "QR" ? "UPI" : "Cash";
      const statusHtml = isRefunded
        ? `<span class="status-pill status-refunded">Refunded</span>`
        : `<span class="status-pill status-completed">Completed</span>`;
      const billNo = s.invoiceNumber ? (s.invoiceNumber.startsWith("#") ? s.invoiceNumber : `#${s.invoiceNumber}`) : "#BILL";
      return `
        <tr class="clickable-row" data-sale-id="${escapeHtml(s.id)}">
          <td>${formatDateShort(toMillis(s.createdAt))}</td>
          <td class="mono">${escapeHtml(billNo)}</td>
          <td>${escapeHtml(s.staffName || state.activeShop?.ownerName || "Owner")}</td>
          <td>${methodLabel}</td>
          <td><strong>${formatInr(s.finalTotal)}</strong></td>
          <td>${statusHtml}</td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("tr[data-sale-id]").forEach((row) => {
    row.addEventListener("click", () => openSaleDetailModal(row.dataset.saleId));
  });
}

// ============================================================================
// TAB 2: POS / SALES
// ============================================================================
function renderSalesTab() {
  const q = state.searchQuery.toLowerCase();
  const pf = state.salesPaymentFilter;

  const list = state.sales.filter((s) => {
    const matchFilter =
      pf === "ALL" ||
      (pf === "REFUNDED" && s.status === "REFUNDED") ||
      (pf === "QR" && s.paymentMethod === "QR" && s.status !== "REFUNDED") ||
      (pf === "CASH" && s.paymentMethod !== "QR" && s.status !== "REFUNDED");
    if (!matchFilter) return false;
    if (!q) return true;
    return (
      String(s.invoiceNumber || "").toLowerCase().includes(q) ||
      String(s.staffName || "").toLowerCase().includes(q) ||
      String(s.customerName || "").toLowerCase().includes(q) ||
      String(s.customerMobile || "").toLowerCase().includes(q)
    );
  });

  const completed = list.filter((s) => s.status !== "REFUNDED");
  const totalAmt = completed.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const cashAmt = completed.filter((s) => s.paymentMethod !== "QR").reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const upiAmt = completed.filter((s) => s.paymentMethod === "QR").reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const totalDisc = completed.reduce((a, s) => a + Math.max(0, Number(s.totalDiscount) || 0), 0);

  $("sales-summary-strip").innerHTML = `
    <div class="mini-kpi-card"><div class="mini-kpi-label">Matching Bills</div><div class="mini-kpi-val">${formatNumber(list.length)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Net Revenue</div><div class="mini-kpi-val">${formatInr(totalAmt)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">UPI Collection</div><div class="mini-kpi-val">${formatInr(upiAmt)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Cash Collection</div><div class="mini-kpi-val">${formatInr(cashAmt)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Bargain Discounts</div><div class="mini-kpi-val">${formatInr(totalDisc)}</div></div>
  `;

  const tbody = $("all-sales-body");
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-cell">No sales match your current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((s) => {
      const isRefunded = s.status === "REFUNDED";
      const methodLabel = s.paymentMethod === "QR" ? "UPI" : "Cash";
      return `
        <tr class="clickable-row" data-sale-id="${escapeHtml(s.id)}">
          <td>${formatDateTime(toMillis(s.createdAt))}</td>
          <td class="mono">${escapeHtml(s.invoiceNumber || s.id)}</td>
          <td>${escapeHtml(s.customerName || "Walk-in")}</td>
          <td>${escapeHtml(s.staffName || state.activeShop?.ownerName || "Owner")}</td>
          <td>${formatNumber(s.itemCount || 0)}</td>
          <td>${methodLabel}</td>
          <td>${Number(s.totalDiscount) > 0 ? "-" + formatInr(s.totalDiscount) : "—"}</td>
          <td><strong>${formatInr(s.finalTotal)}</strong></td>
          <td>${isRefunded ? `<span class="status-pill status-refunded">Refunded</span>` : `<span class="status-pill status-completed">Completed</span>`}</td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("tr[data-sale-id]").forEach((row) => {
    row.addEventListener("click", () => openSaleDetailModal(row.dataset.saleId));
  });
}

// ============================================================================
// TAB 3: PRODUCTS
// ============================================================================
function renderProductsTab() {
  const catSel = $("products-category-filter");
  const categories = Array.from(new Set(state.products.map((p) => p.category).filter(Boolean))).sort();
  const prevCat = state.productsCategoryFilter;
  catSel.innerHTML = `<option value="ALL">All Categories</option>` + categories.map((c) => `<option value="${escapeHtml(c)}" ${c === prevCat ? "selected" : ""}>${escapeHtml(c)}</option>`).join("");

  const q = state.searchQuery.toLowerCase();
  const filtered = state.products.filter((p) => {
    if (!isProductActive(p)) return false;
    if (state.productsCategoryFilter !== "ALL" && p.category !== state.productsCategoryFilter) return false;
    if (!q) return true;
    const prodVariants = state.variants.filter((v) => v.productId === p.id && isVariantActive(v));
    const variantHit = prodVariants.some(
      (v) =>
        String(v.sku || "").toLowerCase().includes(q) ||
        String(v.barcode || "").toLowerCase().includes(q) ||
        String(v.colour || "").toLowerCase().includes(q) ||
        String(v.size || "").toLowerCase().includes(q)
    );
    return (
      String(p.name || "").toLowerCase().includes(q) ||
      String(p.brand || "").toLowerCase().includes(q) ||
      String(p.category || "").toLowerCase().includes(q) ||
      String(p.baseSku || "").toLowerCase().includes(q) ||
      variantHit
    );
  });

  const tbody = $("products-table-body");
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No products found.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((p) => {
      const vars = state.variants.filter((v) => v.productId === p.id && isVariantActive(v));
      const stock = vars.reduce((a, v) => a + Math.max(0, Number(v.quantity) || 0), 0);
      const prices = vars.map((v) => Number(v.sellingPrice) || 0).filter((x) => x > 0);
      const minP = prices.length ? Math.min(...prices) : Number(p.defaultSellingPrice) || 0;
      const maxP = prices.length ? Math.max(...prices) : minP;
      const priceLabel = minP === maxP ? formatInr(minP) : `${formatInr(minP)} – ${formatInr(maxP)}`;
      const imgSrc = base64ToImgSrc(p.photoBase64);
      const badge = stock <= 0
        ? `<span class="status-pill status-danger">Out of Stock</span>`
        : stock <= 5
        ? `<span class="status-pill status-warning">Low Stock</span>`
        : `<span class="status-pill status-completed">In Stock</span>`;

      return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:10px">
              <div class="top-prod-thumb">${imgSrc ? `<img src="${imgSrc}" alt="" />` : escapeHtml(initialsOf(p.name))}</div>
              <div>
                <strong>${escapeHtml(p.name)}</strong>
                <div style="font-size:0.75rem;color:var(--text-muted)">${escapeHtml(p.gender || "")}</div>
              </div>
            </div>
          </td>
          <td>${escapeHtml(p.category || "—")}</td>
          <td>${escapeHtml([p.brand, p.fabric].filter(Boolean).join(" • ") || "—")}</td>
          <td>${vars.length}</td>
          <td><strong>${formatNumber(stock)}</strong></td>
          <td>${priceLabel}</td>
          <td>${badge}</td>
        </tr>
      `;
    })
    .join("");
}

// ============================================================================
// TAB 4: INVENTORY
// ============================================================================
function renderInventoryTab() {
  const defaultThresh = Number(state.activeShop?.lowStockDefaultThreshold) || 5;
  const activeVariants = state.variants.filter(isVariantActive);
  const q = state.searchQuery.toLowerCase();

  const totalUnits = activeVariants.reduce((a, v) => a + Math.max(0, Number(v.quantity) || 0), 0);
  const totalCostVal = activeVariants.reduce((a, v) => a + Math.max(0, Number(v.quantity) || 0) * (Number(v.purchasePrice) || 0), 0);
  const totalRetailVal = activeVariants.reduce((a, v) => a + Math.max(0, Number(v.quantity) || 0) * (Number(v.sellingPrice) || 0), 0);
  const outCount = activeVariants.filter((v) => (Number(v.quantity) || 0) <= 0).length;
  const lowCount = activeVariants.filter((v) => {
    const qty = Number(v.quantity) || 0;
    const t = Number(v.lowStockThreshold) || defaultThresh;
    return qty > 0 && qty <= t;
  }).length;

  $("inventory-summary-strip").innerHTML = `
    <div class="mini-kpi-card"><div class="mini-kpi-label">Available Units</div><div class="mini-kpi-val">${formatNumber(totalUnits)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Retail Valuation</div><div class="mini-kpi-val">${formatInr(totalRetailVal)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Purchase Cost Value</div><div class="mini-kpi-val">${formatInr(totalCostVal)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Low / Out of Stock</div><div class="mini-kpi-val" style="color:var(--danger-text)">${lowCount} / ${outCount}</div></div>
  `;

  const filtered = activeVariants
    .filter((v) => {
      const qty = Number(v.quantity) || 0;
      const t = Number(v.lowStockThreshold) || defaultThresh;
      if (state.inventoryFilter === "OUT" && qty > 0) return false;
      if (state.inventoryFilter === "LOW" && !(qty > 0 && qty <= t)) return false;
      if (state.inventoryFilter === "HEALTHY" && qty <= t) return false;
      if (!q) return true;
      return (
        String(v.productName || "").toLowerCase().includes(q) ||
        String(v.barcode || "").toLowerCase().includes(q) ||
        String(v.sku || "").toLowerCase().includes(q) ||
        String(v.colour || "").toLowerCase().includes(q) ||
        String(v.size || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (Number(a.quantity) || 0) - (Number(b.quantity) || 0));

  const tbody = $("inventory-table-body");
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No stock items match this filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((v) => {
      const qty = Number(v.quantity) || 0;
      const t = Number(v.lowStockThreshold) || defaultThresh;
      const health =
        qty <= 0
          ? `<span class="status-pill status-danger">Out of Stock</span>`
          : qty <= t
          ? `<span class="status-pill status-warning">Low (≤${t})</span>`
          : `<span class="status-pill status-completed">Healthy</span>`;
      return `
        <tr>
          <td>
            <strong>${escapeHtml(v.productName || "Item")}</strong>
            <div style="font-size:0.76rem;color:var(--text-muted)">Size ${escapeHtml(v.size || "—")} • ${escapeHtml(v.colour || "—")}</div>
          </td>
          <td class="mono">${escapeHtml(v.barcode || v.sku || "—")}</td>
          <td>${formatInr(v.purchasePrice)}</td>
          <td><strong>${formatInr(v.sellingPrice)}</strong></td>
          <td><strong>${formatNumber(qty)}</strong></td>
          <td>${formatInr(Math.max(0, qty) * (Number(v.sellingPrice) || 0))}</td>
          <td>${health}</td>
        </tr>
      `;
    })
    .join("");
}

// ============================================================================
// TAB 5: PURCHASE
// ============================================================================
function renderPurchaseTab() {
  const q = state.searchQuery.toLowerCase();
  const list = state.purchases.filter((p) => {
    if (!q) return true;
    return (
      String(p.supplierName || "").toLowerCase().includes(q) ||
      String(p.productName || "").toLowerCase().includes(q) ||
      String(p.purchaseInvoiceNo || p.invoiceNumber || "").toLowerCase().includes(q) ||
      String(p.notes || "").toLowerCase().includes(q)
    );
  });

  const totalCost = list.reduce((a, p) => a + (Number(p.totalCost) || 0), 0);
  const totalQty = list.reduce((a, p) => a + (Number(p.totalQuantity ?? p.quantityAdded) || 0), 0);

  $("purchase-summary-strip").innerHTML = `
    <div class="mini-kpi-card"><div class="mini-kpi-label">Purchase Bills</div><div class="mini-kpi-val">${formatNumber(list.length)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Units Restocked</div><div class="mini-kpi-val">${formatNumber(totalQty)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Total Purchase Spend</div><div class="mini-kpi-val">${formatInr(totalCost)}</div></div>
  `;

  const tbody = $("purchase-table-body");
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">No purchase entries recorded yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((p) => {
      const qty = Number(p.totalQuantity ?? p.quantityAdded) || 0;
      const cost = Number(p.totalCost) || 0;
      const unitCost = Number(p.costPerUnit) || (qty > 0 ? cost / qty : 0);
      return `
      <tr>
        <td>${formatDateShort(p.purchaseDateMillis || toMillis(p.createdAt))}</td>
        <td class="mono">${escapeHtml(p.purchaseInvoiceNo || p.invoiceNumber || "—")}</td>
        <td>${escapeHtml(p.supplierName || "Direct")}</td>
        <td>${escapeHtml(p.productName || p.notes || "Stock Restock")} <span style="color:var(--text-muted)">${escapeHtml(p.variantLabel || "")}</span></td>
        <td><strong>+${formatNumber(qty)}</strong></td>
        <td>${formatInr(unitCost)}</td>
        <td><strong>${formatInr(cost)}</strong></td>
      </tr>
    `;
    })
    .join("");
}

// ============================================================================
// TAB 6: STAFF MANAGEMENT & PERFORMANCE
// ============================================================================
function computeStaffMetrics(member) {
  const completed = state.sales.filter((s) => s.status !== "REFUNDED");
  const uidMatch = String(member.staffUid || "").trim();
  const codeMatch = String(member.staffCode || "").trim().toLowerCase();
  const nameMatch = getStaffName(member).toLowerCase();

  const staffSales = completed.filter((s) => {
    const saleUid = String(s.staffUserId || s.staffUid || "").trim();
    if (uidMatch && saleUid && saleUid === uidMatch) return true;
    const saleCode = String(s.staffCode || "").trim().toLowerCase();
    if (codeMatch && saleCode && saleCode === codeMatch) return true;
    const saleName = String(s.staffName || "").trim().toLowerCase();
    if (nameMatch && saleName && saleName === nameMatch && saleName !== "staff" && saleName !== "owner") {
      return true;
    }
    return false;
  });

  const todayStart = startOfTodayMillis();
  const monthStart = startOfMonthMillis();

  const totalAmount = staffSales.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const upiAmount = staffSales.filter((s) => isUpiPaymentMethod(s.paymentMethod)).reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const cashAmount = staffSales.filter((s) => !isUpiPaymentMethod(s.paymentMethod)).reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const todayAmount = staffSales.filter((s) => toMillis(s.createdAt) >= todayStart).reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const monthAmount = staffSales.filter((s) => toMillis(s.createdAt) >= monthStart).reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const itemsSold = staffSales.reduce((a, s) => a + (Number(s.itemCount) || 0), 0);
  const discountGiven = staffSales.reduce((a, s) => a + Math.max(0, Number(s.totalDiscount) || 0), 0);

  return {
    sales: staffSales,
    billCount: staffSales.length,
    itemsSold,
    totalAmount,
    cashAmount,
    upiAmount,
    todayAmount,
    monthAmount,
    discountGiven,
  };
}

function renderStaffTab() {
  const staffOnly = state.staffMembers.filter((m) => String(m.role || "STAFF").toUpperCase() !== "OWNER");
  const activeCount = staffOnly.filter(isStaffActive).length;
  const totalStaffRevenue = staffOnly.reduce((acc, m) => acc + computeStaffMetrics(m).totalAmount, 0);

  $("staff-summary-strip").innerHTML = `
    <div class="mini-kpi-card"><div class="mini-kpi-label">Total Staff</div><div class="mini-kpi-val">${formatNumber(staffOnly.length)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Active Counters</div><div class="mini-kpi-val" style="color:var(--brand-primary)">${formatNumber(activeCount)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Staff Generated Revenue</div><div class="mini-kpi-val">${formatInr(totalStaffRevenue)}</div></div>
  `;

  const grid = $("staff-cards-grid");
  const q = state.searchQuery.toLowerCase();
  const filtered = staffOnly.filter((m) => {
    if (!q) return true;
    return (
      getStaffName(m).toLowerCase().includes(q) ||
      getStaffMobile(m).toLowerCase().includes(q) ||
      getStaffEmail(m).toLowerCase().includes(q) ||
      String(m.staffCode || "").toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    const emptyMsg = q
      ? `No staff member matches “${escapeHtml(state.searchQuery)}”.`
      : `No staff members added yet. Add staff with their profile photo from the My Merchant Android app under Staff Management.`;
    grid.innerHTML = `<div class="erp-card empty-mini" style="grid-column:1/-1">${emptyMsg}</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((m) => {
      const stats = computeStaffMetrics(m);
      const staffName = getStaffName(m) || "Staff";
      const staffMobile = getStaffMobile(m);
      const staffEmail = getStaffEmail(m);
      const activeFlag = isStaffActive(m);
      const imgSrc = base64ToImgSrc(m.photoBase64);
      const avatarInner = imgSrc ? `<img src="${imgSrc}" alt="${escapeHtml(staffName)}" />` : escapeHtml(initialsOf(staffName));
      return `
        <article class="staff-card">
          <div class="staff-card-head">
            <div class="staff-photo-circle">${avatarInner}</div>
            <div class="staff-card-meta">
              <div class="staff-card-name">${escapeHtml(staffName)}</div>
              <div class="staff-card-sub">${escapeHtml(m.staffCode || "STAFF")} • ${escapeHtml(staffMobile || "—")}</div>
              <div class="staff-card-sub">${escapeHtml(staffEmail)}</div>
            </div>
            <span class="status-pill ${activeFlag ? "status-completed" : "status-neutral"}">${activeFlag ? "Active" : "Paused"}</span>
          </div>

          <div class="staff-metrics-grid">
            <div class="staff-metric"><span>Total Sales</span><strong>${formatInr(stats.totalAmount)}</strong></div>
            <div class="staff-metric"><span>Bills / Pcs</span><strong>${stats.billCount} / ${stats.itemsSold}</strong></div>
            <div class="staff-metric"><span>Today</span><strong>${formatInr(stats.todayAmount)}</strong></div>
          </div>

          <div class="staff-card-actions">
            <button type="button" class="btn-outline" data-view-staff="${escapeHtml(m.id)}">View Full Profile</button>
            <button type="button" class="btn-outline" data-toggle-staff="${escapeHtml(m.id)}" data-next-active="${activeFlag ? "false" : "true"}">
              ${activeFlag ? "Pause Access" : "Activate"}
            </button>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-view-staff]").forEach((btn) => {
    btn.addEventListener("click", () => openStaffDetailModal(btn.dataset.viewStaff));
  });

  grid.querySelectorAll("[data-toggle-staff]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const memberId = btn.dataset.toggleStaff;
      const nextActive = btn.dataset.nextActive === "true";
      try {
        await updateDoc(doc(db, "shopMembers", memberId), {
          active: nextActive,
          updatedAt: serverTimestamp(),
        });
        showToast(nextActive ? "Staff access activated" : "Staff access paused");
      } catch (err) {
        showToast(err?.message || "Could not update staff access", true);
      }
    });
  });
}

// ============================================================================
// TAB 7: CUSTOMERS
// ============================================================================
function renderCustomersTab() {
  const q = state.searchQuery.toLowerCase();
  const list = state.customers.filter((c) => {
    if (!q) return true;
    return (
      String(c.name || "").toLowerCase().includes(q) ||
      getContactMobile(c).toLowerCase().includes(q)
    );
  });

  const tbody = $("customers-table-body");
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${q ? `No customers match “${escapeHtml(state.searchQuery)}”.` : "No customers saved yet."}</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((c) => {
      const mobile = getContactMobile(c);
      const cSales = state.sales.filter(
        (s) => s.status !== "REFUNDED" && ((c.id && s.customerId === c.id) || (mobile && s.customerMobile === mobile))
      );
      const totalSpend = cSales.length > 0
        ? cSales.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0)
        : Number(c.totalPurchases) || 0;
      const totalBills = cSales.length > 0 ? cSales.length : Number(c.purchaseCount) || 0;
      const lastMs = cSales.length ? toMillis(cSales[0].createdAt) : (Number(c.lastPurchaseMillis) || toMillis(c.createdAt));
      return `
        <tr>
          <td><strong>${escapeHtml(c.name || "Customer")}</strong></td>
          <td class="mono">${escapeHtml(mobile || "—")}</td>
          <td>${formatNumber(totalBills)}</td>
          <td><strong>${formatInr(totalSpend)}</strong></td>
          <td>${formatDateShort(lastMs)}</td>
        </tr>
      `;
    })
    .join("");
}

// ============================================================================
// TAB 8: SUPPLIERS
// ============================================================================
function renderSuppliersTab() {
  const q = state.searchQuery.toLowerCase();
  const list = state.suppliers.filter((s) => {
    if (!q) return true;
    return (
      String(s.name || "").toLowerCase().includes(q) ||
      getContactMobile(s).toLowerCase().includes(q) ||
      String(s.city || "").toLowerCase().includes(q) ||
      String(s.gstin || "").toLowerCase().includes(q)
    );
  });

  const tbody = $("suppliers-table-body");
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">${q ? `No suppliers match “${escapeHtml(state.searchQuery)}”.` : "No suppliers added yet."}</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((sup) => {
      const mobile = getContactMobile(sup);
      const supPurchases = state.purchases.filter((p) => p.supplierId === sup.id || p.supplierName === sup.name);
      const totalPurchased = supPurchases.reduce((a, p) => a + (Number(p.totalCost) || 0), 0);
      return `
        <tr>
          <td><strong>${escapeHtml(sup.name || "Supplier")}</strong></td>
          <td class="mono">${escapeHtml(mobile || "—")}</td>
          <td>${escapeHtml(sup.city || "—")}</td>
          <td class="mono">${escapeHtml(sup.gstin || "—")}</td>
          <td>${formatNumber(supPurchases.length)}</td>
          <td><strong>${formatInr(totalPurchased)}</strong></td>
        </tr>
      `;
    })
    .join("");
}

// ============================================================================
// TAB 9: REPORTS
// ============================================================================
function renderReportsTab() {
  const r = state.reportsRange;
  const salesInRange = state.sales.filter((s) => isRangeMatch(toMillis(s.createdAt), r));
  const completed = salesInRange.filter((s) => s.status !== "REFUNDED");
  const refunded = salesInRange.filter((s) => s.status === "REFUNDED");
  const expensesInRange = state.expenses.filter((e) => isRangeMatch(toMillis(e.createdAt), r));

  const netRev = completed.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const upiRev = completed.filter((s) => s.paymentMethod === "QR").reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const cashRev = completed.filter((s) => s.paymentMethod !== "QR").reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const discounts = completed.reduce((a, s) => a + Math.max(0, Number(s.totalDiscount) || 0), 0);
  const refundsAmt = refunded.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const expensesAmt = expensesInRange.reduce((a, e) => a + (Number(e.amount) || 0), 0);

  const validIds = new Set(completed.map((s) => s.id));
  const cogs = state.saleItems
    .filter((i) => validIds.has(i.saleId))
    .reduce((a, i) => a + (Number(i.costUnitPrice ?? i.purchasePriceAtSale) || 0) * (Number(i.quantity) || 0), 0);
  const estProfit = netRev - cogs - expensesAmt;

  $("reports-kpi-grid").innerHTML = `
    <div class="mini-kpi-card"><div class="mini-kpi-label">Net Revenue</div><div class="mini-kpi-val" style="color:var(--brand-primary)">${formatInr(netRev)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">UPI / Cash Split</div><div class="mini-kpi-val">${formatInr(upiRev)} / ${formatInr(cashRev)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Expenses</div><div class="mini-kpi-val">${formatInr(expensesAmt)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Bargain Discounts</div><div class="mini-kpi-val">${formatInr(discounts)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Refunds</div><div class="mini-kpi-val">${formatInr(refundsAmt)}</div></div>
    <div class="mini-kpi-card"><div class="mini-kpi-label">Estimated Net Profit</div><div class="mini-kpi-val" style="color:${estProfit >= 0 ? "var(--brand-primary)" : "var(--danger-text)"}">${formatInr(estProfit)}</div></div>
  `;

  // Staff leaderboard in selected range
  const staffMap = new Map();
  completed.forEach((s) => {
    const label = s.staffName || state.activeShop?.ownerName || "Owner";
    const row = staffMap.get(label) || { name: label, bills: 0, cash: 0, upi: 0, total: 0 };
    row.bills += 1;
    const amt = Number(s.finalTotal) || 0;
    row.total += amt;
    if (s.paymentMethod === "QR") row.upi += amt;
    else row.cash += amt;
    staffMap.set(label, row);
  });
  const leaderboard = Array.from(staffMap.values()).sort((a, b) => b.total - a.total);
  $("reports-staff-body").innerHTML =
    leaderboard.length === 0
      ? `<tr><td colspan="5" class="empty-cell">No sales in this period.</td></tr>`
      : leaderboard
          .map(
            (r) => `
          <tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td>${r.bills}</td>
            <td>${formatInr(r.cash)}</td>
            <td>${formatInr(r.upi)}</td>
            <td><strong>${formatInr(r.total)}</strong></td>
          </tr>
        `
          )
          .join("");

  $("reports-expenses-body").innerHTML =
    expensesInRange.length === 0
      ? `<tr><td colspan="5" class="empty-cell">No expenses logged in this period.</td></tr>`
      : expensesInRange
          .slice(0, 20)
          .map(
            (e) => `
          <tr>
            <td>${formatDateShort(toMillis(e.createdAt))}</td>
            <td>${escapeHtml(e.category || "General")}</td>
            <td>${escapeHtml(e.title || "—")}</td>
            <td>${escapeHtml(e.paymentMethod || "Cash")}</td>
            <td><strong>${formatInr(e.amount)}</strong></td>
          </tr>
        `
          )
          .join("");
}

// ============================================================================
// TAB 10: SETTINGS
// ============================================================================
function renderSettingsTab() {
  const shop = state.activeShop || {};
  const logoSrc = base64ToImgSrc(shop.logoBase64);
  $("settings-content-grid").innerHTML = `
    <section class="erp-card">
      <div class="card-header compact">
        <h2 class="card-title-upper">SHOP IDENTITY</h2>
      </div>
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:18px">
        <div class="top-prod-thumb" style="width:56px;height:56px;border-radius:14px">
          ${logoSrc ? `<img src="${logoSrc}" alt="Shop Logo" />` : `<img src="./my-merchant-logo.png" alt="My Merchant" />`}
        </div>
        <div>
          <div style="font-weight:800;font-size:1.1rem">${escapeHtml(shop.shopName || "My Merchant Store")}</div>
          <div style="font-size:0.82rem;color:var(--text-secondary)">${escapeHtml(shop.shopType || "Retail Business")}</div>
        </div>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Owner Name</span><span class="kv-val">${escapeHtml(shop.ownerName || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Mobile Number</span><span class="kv-val mono">${escapeHtml(shop.mobileNumber || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Address</span><span class="kv-val">${escapeHtml(shop.address || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">GSTIN</span><span class="kv-val mono">${escapeHtml(shop.gstin || "Not Set")}</span></div>
      </div>
    </section>

    <section class="erp-card">
      <div class="card-header compact">
        <h2 class="card-title-upper">OPERATIONS &amp; BILLING</h2>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Customer UPI Label</span><span class="kv-val">${escapeHtml(shop.shopUpiLabel || "Configured in App")}</span></div>
        <div class="kv-row"><span class="kv-label">Low Stock Alert Threshold</span><span class="kv-val">${formatNumber(shop.lowStockDefaultThreshold || 5)} units</span></div>
        <div class="kv-row"><span class="kv-label">Staff Access</span><span class="kv-val">${shop.staffEnabled === false ? "Paused" : "Active"}</span></div>
        <div class="kv-row"><span class="kv-label">Next Invoice Sequence</span><span class="kv-val mono">#${formatNumber(shop.nextInvoiceSeq || 1)}</span></div>
        <div class="kv-row"><span class="kv-label">Platform</span><span class="kv-val">My Merchant • Powered By Sarfu Tech</span></div>
      </div>
    </section>
  `;
}

// ============================================================================
// TAB 11: SUBSCRIPTION
// ============================================================================
function renderSubscriptionTab() {
  const sub = state.subscription || {};
  const cfg = state.appConfig || {};
  const now = Date.now();
  const paidExp = Number(sub.paidExpiryMillis) || 0;
  const trialExp = Number(sub.trialExpiryMillis) || 0;
  const activeExp = Math.max(paidExp, trialExp);
  const daysLeft = activeExp > now ? Math.ceil((activeExp - now) / 86400000) : 0;
  const isPaid = paidExp > now;
  const statusLabel = isPaid ? "Pro Active" : trialExp > now ? "Free Trial Active" : "Renewal Needed";

  const mPrice = cfg.planPriceInr || 299;
  const hPrice = cfg.halfYearlyPriceInr || 1699;
  const yPrice = cfg.yearlyPriceInr || 2999;

  const reqRows =
    state.subscriptionRequests.length === 0
      ? `<tr><td colspan="5" class="empty-cell">No renewal requests submitted yet.</td></tr>`
      : state.subscriptionRequests
          .map((r) => {
            const st = String(r.status || "PENDING").toUpperCase();
            const cls = st === "APPROVED" ? "status-completed" : st === "REJECTED" ? "status-danger" : "status-warning";
            return `
              <tr>
                <td>${formatDateShort(toMillis(r.createdAt))}</td>
                <td>${escapeHtml(r.planLabel || "Plan Renewal")}</td>
                <td class="mono">${escapeHtml(r.utrNumber || "—")}</td>
                <td><strong>${formatInr(r.amountInr)}</strong></td>
                <td><span class="status-pill ${cls}">${escapeHtml(st)}</span></td>
              </tr>
            `;
          })
          .join("");

  $("subscription-content-wrap").innerHTML = `
    <div class="sub-hero-banner">
      <div>
        <div style="font-size:0.75rem;font-weight:800;letter-spacing:0.08em;opacity:0.9">MY MERCHANT PRO</div>
        <h2>${statusLabel}</h2>
        <p>${activeExp > 0 ? `Valid until ${formatDateShort(activeExp)} (${daysLeft} days remaining)` : "Manage or renew your plan anytime from the My Merchant Android app."}</p>
      </div>
      <div style="text-align:right">
        <div style="font-size:0.8rem;opacity:0.85">Powered By</div>
        <strong style="font-size:1.1rem">Sarfu Tech</strong>
      </div>
    </div>

    <div class="plan-tiers-grid">
      <div class="plan-tier-card">
        <div class="kpi-label">Monthly Plan</div>
        <div class="plan-price">${formatInr(mPrice)}</div>
        <div class="page-sub">30 Days • Full POS, Staff &amp; Web Dashboard</div>
      </div>
      <div class="plan-tier-card">
        <div class="kpi-label">Half Yearly Plan</div>
        <div class="plan-price">${formatInr(hPrice)}</div>
        <div class="page-sub">180 Days • Priority Support &amp; Full Cloud Sync</div>
      </div>
      <div class="plan-tier-card featured">
        <div class="kpi-label" style="color:var(--brand-primary);font-weight:700">Yearly Plan • Best Value</div>
        <div class="plan-price">${formatInr(yPrice)}</div>
        <div class="page-sub">365 Days • Maximum Annual Savings</div>
      </div>
    </div>

    <section class="erp-card" style="margin-top:18px">
      <div class="card-header compact">
        <h2 class="card-title-upper">RENEWAL HISTORY</h2>
      </div>
      <div class="table-scroll">
        <table class="erp-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Plan</th>
              <th>UTR Reference</th>
              <th>Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${reqRows}</tbody>
        </table>
      </div>
    </section>
  `;
}

// ============================================================================
// MODALS (Invoice Details, Staff Detailed Profile, Stock Alerts)
// ============================================================================
function openModal(title, bodyHtml) {
  $("detail-modal-title").textContent = title;
  $("detail-modal-body").innerHTML = bodyHtml;
  $("detail-modal-backdrop").classList.remove("hidden");
}

function closeModal() {
  $("detail-modal-backdrop").classList.add("hidden");
}

function openSaleDetailModal(saleId) {
  const sale = state.sales.find((s) => s.id === saleId);
  if (!sale) return;
  const items = state.saleItems.filter((i) => i.saleId === saleId);
  const methodLabel = sale.paymentMethod === "QR" ? "UPI (Received)" : "Cash";

  const rows =
    items.length === 0
      ? `<tr><td colspan="4" class="empty-cell">No itemized lines stored.</td></tr>`
      : items
          .map(
            (i) => `
          <tr>
            <td><strong>${escapeHtml(i.productName || "Item")}</strong> <span style="color:var(--text-muted)">${escapeHtml([i.size, i.colour].filter(Boolean).join("/"))}</span></td>
            <td>${formatNumber(i.quantity)}</td>
            <td>${formatInr(i.finalUnitPrice ?? i.originalUnitPrice ?? i.unitPrice)}</td>
            <td><strong>${formatInr(i.lineTotal)}</strong></td>
          </tr>
        `
          )
          .join("");

  openModal(
    `Invoice ${sale.invoiceNumber || sale.id}`,
    `
      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Date &amp; Time</span><span class="kv-val">${formatDateTime(toMillis(sale.createdAt))}</span></div>
        <div class="kv-row"><span class="kv-label">Billed By</span><span class="kv-val">${escapeHtml(sale.staffName || state.activeShop?.ownerName || "Owner")} (${escapeHtml(sale.staffRole || "OWNER")})</span></div>
        <div class="kv-row"><span class="kv-label">Customer</span><span class="kv-val">${escapeHtml(sale.customerName || "Walk-in")} ${sale.customerMobile ? `(${escapeHtml(sale.customerMobile)})` : ""}</span></div>
        <div class="kv-row"><span class="kv-label">Payment Method</span><span class="kv-val">${methodLabel}</span></div>
        <div class="kv-row"><span class="kv-label">Bargain Discount</span><span class="kv-val">${Number(sale.totalDiscount) > 0 ? "-" + formatInr(sale.totalDiscount) : "₹0"}</span></div>
        <div class="kv-row"><span class="kv-label">Grand Total</span><span class="kv-val" style="color:var(--brand-primary);font-size:1.05rem">${formatInr(sale.finalTotal)}</span></div>
      </div>
      <div class="table-scroll">
        <table class="erp-table">
          <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `
  );
}

function openStaffDetailModal(memberId) {
  const m = state.staffMembers.find((x) => x.id === memberId);
  if (!m) return;
  const stats = computeStaffMetrics(m);
  const staffName = getStaffName(m) || "Staff";
  const staffMobile = getStaffMobile(m);
  const staffEmail = getStaffEmail(m);
  const imgSrc = base64ToImgSrc(m.photoBase64);
  const avatarInner = imgSrc ? `<img src="${imgSrc}" alt="${escapeHtml(staffName)}" />` : escapeHtml(initialsOf(staffName));
  const recentRows =
    stats.sales.length === 0
      ? `<tr><td colspan="4" class="empty-cell">No sales recorded by this staff member yet.</td></tr>`
      : stats.sales
          .slice(0, 15)
          .map(
            (s) => `
          <tr class="clickable-row" data-modal-sale-id="${escapeHtml(s.id)}">
            <td>${formatDateShort(toMillis(s.createdAt))}</td>
            <td class="mono">${escapeHtml(s.invoiceNumber || s.id)}</td>
            <td>${isUpiPaymentMethod(s.paymentMethod) ? "UPI" : "Cash"}</td>
            <td><strong>${formatInr(s.finalTotal)}</strong></td>
          </tr>
        `
          )
          .join("");

  openModal(
    `Staff Profile — ${staffName}`,
    `
      <div style="display:flex;align-items:center;gap:14px">
        <div class="staff-photo-circle" style="width:64px;height:64px">${avatarInner}</div>
        <div>
          <div style="font-weight:800;font-size:1.1rem">${escapeHtml(staffName)}</div>
          <div style="font-size:0.84rem;color:var(--text-secondary)">ID: ${escapeHtml(m.staffCode || "—")} • ${escapeHtml(staffMobile || "—")}</div>
          <div style="font-size:0.82rem;color:var(--text-muted)">${escapeHtml(staffEmail || "—")}</div>
        </div>
      </div>
      <div class="mini-kpi-row">
        <div class="mini-kpi-card"><div class="mini-kpi-label">Total Sales</div><div class="mini-kpi-val">${formatInr(stats.totalAmount)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Bills / Units</div><div class="mini-kpi-val">${stats.billCount} / ${stats.itemsSold}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Today / Month</div><div class="mini-kpi-val">${formatInr(stats.todayAmount)} / ${formatInr(stats.monthAmount)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Cash / UPI</div><div class="mini-kpi-val">${formatInr(stats.cashAmount)} / ${formatInr(stats.upiAmount)}</div></div>
      </div>
      <div class="table-scroll">
        <table class="erp-table">
          <thead><tr><th>Date</th><th>Bill #</th><th>Method</th><th>Amount</th></tr></thead>
          <tbody>${recentRows}</tbody>
        </table>
      </div>
    `
  );

  $("detail-modal-body").querySelectorAll("tr[data-modal-sale-id]").forEach((row) => {
    row.addEventListener("click", () => openSaleDetailModal(row.dataset.modalSaleId));
  });
}

function openStockAlertsModal() {
  const defaultThresh = Number(state.activeShop?.lowStockDefaultThreshold) || 5;
  const alerts = state.variants
    .filter((v) => isVariantActive(v) && (Number(v.quantity) || 0) <= (Number(v.lowStockThreshold) || defaultThresh))
    .sort((a, b) => (Number(a.quantity) || 0) - (Number(b.quantity) || 0));

  const body =
    alerts.length === 0
      ? `<div class="empty-mini">All stock levels are healthy! No low-stock or out-of-stock alerts right now.</div>`
      : `
        <div class="table-scroll">
          <table class="erp-table">
            <thead><tr><th>Product</th><th>Variant</th><th>Qty Left</th><th>Status</th></tr></thead>
            <tbody>
              ${alerts
                .slice(0, 30)
                .map((v) => {
                  const qty = Number(v.quantity) || 0;
                  return `
                    <tr>
                      <td><strong>${escapeHtml(v.productName || "Item")}</strong></td>
                      <td>${escapeHtml([v.size, v.colour].filter(Boolean).join(" / "))}</td>
                      <td><strong>${qty}</strong></td>
                      <td>${qty <= 0 ? `<span class="status-pill status-danger">Out of Stock</span>` : `<span class="status-pill status-warning">Low Stock</span>`}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;
  openModal(`Stock Alerts (${alerts.length})`, body);
}

// ============================================================================
// CSV EXPORT
// ============================================================================
function exportSalesCsv() {
  if (state.sales.length === 0) {
    showToast("No sales data available to export", true);
    return;
  }
  const headers = ["Date", "Bill Number", "Staff Name", "Customer", "Payment Method", "Items", "Discount", "Amount", "Status"];
  const rows = state.sales.map((s) => [
    formatDateTime(toMillis(s.createdAt)),
    s.invoiceNumber || s.id,
    s.staffName || state.activeShop?.ownerName || "Owner",
    s.customerName || "Walk-in",
    s.paymentMethod === "QR" ? "UPI" : "Cash",
    s.itemCount || 0,
    s.totalDiscount || 0,
    s.finalTotal || 0,
    s.status || "COMPLETED",
  ]);
  const csv = [headers, ...rows]
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `my-merchant-sales-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Sales CSV exported!");
}

// ============================================================================
// EVENT BINDINGS
// ============================================================================
$("owner-google-signin-btn").addEventListener("click", handleOwnerSignIn);
$("blocked-signout-btn").addEventListener("click", handleSignOut);
$("signout-btn").addEventListener("click", handleSignOut);

document.querySelectorAll(".nav-link[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $("owner-dropdown").classList.add("hidden");
    switchTab(btn.dataset.jumpTab);
  });
});

$("open-sidebar-btn").addEventListener("click", () => {
  $("erp-sidebar").classList.add("open");
  $("sidebar-backdrop").classList.remove("hidden");
});
$("close-sidebar-btn").addEventListener("click", closeMobileSidebar);
$("sidebar-backdrop").addEventListener("click", closeMobileSidebar);

$("owner-profile-btn").addEventListener("click", (e) => {
  e.stopPropagation();
  $("owner-dropdown").classList.toggle("hidden");
});
document.addEventListener("click", () => $("owner-dropdown").classList.add("hidden"));

$("shop-selector").addEventListener("change", (e) => {
  const selected = state.ownedShops.find((s) => (s.shopId || s.id) === e.target.value);
  if (selected) {
    attachShopListeners(selected);
    showToast(`Switched to ${selected.shopName || "Shop"}`);
  }
});

// ============================================================================
// INSTANT GLOBAL MULTI-CATEGORY SEARCH DROPDOWN
// ============================================================================
function hideGlobalSearchDropdown() {
  const box = $("global-search-results");
  if (box) box.classList.add("hidden");
}

function updateSearchClearVisibility() {
  const clearBtn = $("global-search-clear");
  if (!clearBtn) return;
  clearBtn.classList.toggle("hidden", !state.searchQuery);
}

function renderGlobalSearchDropdown() {
  const container = $("global-search-results");
  if (!container) return;
  const raw = state.searchQuery;
  const q = raw.toLowerCase();
  updateSearchClearVisibility();

  if (!q) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }

  // 1. Products & Variants (name, category, brand, baseSku, barcode, sku, size, colour)
  const matchedProducts = state.products
    .filter((p) => {
      if (!isProductActive(p)) return false;
      const pVars = state.variants.filter((v) => v.productId === p.id && isVariantActive(v));
      return (
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.category || "").toLowerCase().includes(q) ||
        String(p.brand || "").toLowerCase().includes(q) ||
        String(p.baseSku || "").toLowerCase().includes(q) ||
        pVars.some(
          (v) =>
            String(v.barcode || "").toLowerCase().includes(q) ||
            String(v.sku || "").toLowerCase().includes(q) ||
            String(v.colour || "").toLowerCase().includes(q) ||
            String(v.size || "").toLowerCase().includes(q)
        )
      );
    })
    .slice(0, 5);

  // 2. Sales / Bills (invoiceNumber, customerName, customerMobile, staffName, paymentMethod)
  const matchedSales = state.sales
    .filter((s) => {
      const payStr = isUpiPaymentMethod(s.paymentMethod) ? "upi qr online" : "cash";
      return (
        String(s.invoiceNumber || "").toLowerCase().includes(q) ||
        String(s.customerName || "").toLowerCase().includes(q) ||
        String(s.customerMobile || "").toLowerCase().includes(q) ||
        String(s.staffName || "").toLowerCase().includes(q) ||
        payStr.includes(q)
      );
    })
    .slice(0, 5);

  // 3. Staff Members
  const matchedStaff = state.staffMembers
    .filter((m) => String(m.role || "STAFF").toUpperCase() !== "OWNER")
    .filter(
      (m) =>
        getStaffName(m).toLowerCase().includes(q) ||
        getStaffMobile(m).toLowerCase().includes(q) ||
        getStaffEmail(m).toLowerCase().includes(q) ||
        String(m.staffCode || "").toLowerCase().includes(q)
    )
    .slice(0, 4);

  // 4. Customers
  const matchedCustomers = state.customers
    .filter(
      (c) =>
        String(c.name || "").toLowerCase().includes(q) ||
        getContactMobile(c).toLowerCase().includes(q)
    )
    .slice(0, 4);

  // 5. Suppliers
  const matchedSuppliers = state.suppliers
    .filter(
      (s) =>
        String(s.name || "").toLowerCase().includes(q) ||
        getContactMobile(s).toLowerCase().includes(q) ||
        String(s.city || "").toLowerCase().includes(q) ||
        String(s.gstin || "").toLowerCase().includes(q)
    )
    .slice(0, 4);

  const sections = [];

  if (matchedProducts.length > 0) {
    sections.push(`
      <div class="search-results-group">
        <div class="search-group-head"><span>Products &amp; Stock</span><span>${matchedProducts.length}</span></div>
        ${matchedProducts
          .map((p) => {
            const pVars = state.variants.filter((v) => v.productId === p.id && isVariantActive(v));
            const stock = pVars.reduce((a, v) => a + Math.max(0, Number(v.quantity) || 0), 0);
            const price = pVars.length ? Number(pVars[0].sellingPrice) || Number(p.defaultSellingPrice) || 0 : Number(p.defaultSellingPrice) || 0;
            return `
              <button type="button" class="search-result-item" data-search-action="tab" data-target-tab="products" data-set-query="${escapeHtml(p.name || raw)}">
                <div class="search-result-main">
                  <div class="search-result-title">${escapeHtml(p.name || "Product")}</div>
                  <div class="search-result-sub">${escapeHtml(p.category || "Item")} • ${formatNumber(stock)} in stock</div>
                </div>
                <div class="search-result-meta">${formatInr(price)}</div>
              </button>
            `;
          })
          .join("")}
      </div>
    `);
  }

  if (matchedSales.length > 0) {
    sections.push(`
      <div class="search-results-group">
        <div class="search-group-head"><span>Bills &amp; Invoices</span><span>${matchedSales.length}</span></div>
        ${matchedSales
          .map((s) => {
            const billNo = s.invoiceNumber ? (s.invoiceNumber.startsWith("#") ? s.invoiceNumber : `#${s.invoiceNumber}`) : "#BILL";
            const pay = isUpiPaymentMethod(s.paymentMethod) ? "UPI" : "Cash";
            return `
              <button type="button" class="search-result-item" data-search-action="sale" data-sale-id="${escapeHtml(s.id)}">
                <div class="search-result-main">
                  <div class="search-result-title">${escapeHtml(billNo)} • ${escapeHtml(s.customerName || "Walk-in")}</div>
                  <div class="search-result-sub">${formatDateShort(toMillis(s.createdAt))} • ${escapeHtml(s.staffName || "Owner")} • ${pay}</div>
                </div>
                <div class="search-result-meta">${formatInr(s.finalTotal)}</div>
              </button>
            `;
          })
          .join("")}
      </div>
    `);
  }

  if (matchedStaff.length > 0) {
    sections.push(`
      <div class="search-results-group">
        <div class="search-group-head"><span>Staff Members</span><span>${matchedStaff.length}</span></div>
        ${matchedStaff
          .map((m) => {
            const stats = computeStaffMetrics(m);
            const sName = getStaffName(m) || "Staff";
            const sMob = getStaffMobile(m);
            return `
              <button type="button" class="search-result-item" data-search-action="staff" data-staff-id="${escapeHtml(m.id)}">
                <div class="search-result-main">
                  <div class="search-result-title">${escapeHtml(sName)}</div>
                  <div class="search-result-sub">${escapeHtml(m.staffCode || "STAFF")}${sMob ? ` • ${escapeHtml(sMob)}` : ""} • ${stats.billCount} bills</div>
                </div>
                <div class="search-result-meta">${formatInr(stats.totalAmount)}</div>
              </button>
            `;
          })
          .join("")}
      </div>
    `);
  }

  if (matchedCustomers.length > 0) {
    sections.push(`
      <div class="search-results-group">
        <div class="search-group-head"><span>Customers</span><span>${matchedCustomers.length}</span></div>
        ${matchedCustomers
          .map((c) => {
            const mob = getContactMobile(c);
            return `
              <button type="button" class="search-result-item" data-search-action="tab" data-target-tab="customers" data-set-query="${escapeHtml(c.name || mob || raw)}">
                <div class="search-result-main">
                  <div class="search-result-title">${escapeHtml(c.name || "Customer")}</div>
                  <div class="search-result-sub">${escapeHtml(mob || "Saved Customer")}</div>
                </div>
                <div class="search-result-meta">View &rarr;</div>
              </button>
            `;
          })
          .join("")}
      </div>
    `);
  }

  if (matchedSuppliers.length > 0) {
    sections.push(`
      <div class="search-results-group">
        <div class="search-group-head"><span>Suppliers</span><span>${matchedSuppliers.length}</span></div>
        ${matchedSuppliers
          .map((sup) => {
            const mob = getContactMobile(sup);
            return `
              <button type="button" class="search-result-item" data-search-action="tab" data-target-tab="suppliers" data-set-query="${escapeHtml(sup.name || raw)}">
                <div class="search-result-main">
                  <div class="search-result-title">${escapeHtml(sup.name || "Supplier")}</div>
                  <div class="search-result-sub">${escapeHtml([mob, sup.city].filter(Boolean).join(" • ") || "Supplier")}</div>
                </div>
                <div class="search-result-meta">View &rarr;</div>
              </button>
            `;
          })
          .join("")}
      </div>
    `);
  }

  if (sections.length === 0) {
    container.innerHTML = `<div class="search-empty-state">No products, bills, customers, or staff found for “<strong>${escapeHtml(raw)}</strong>”.</div>`;
  } else {
    container.innerHTML = sections.join("");
  }
  container.classList.remove("hidden");

  container.querySelectorAll(".search-result-item").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.searchAction;
      hideGlobalSearchDropdown();
      if (action === "sale") {
        openSaleDetailModal(btn.dataset.saleId);
      } else if (action === "staff") {
        openStaffDetailModal(btn.dataset.staffId);
      } else if (action === "tab") {
        const targetTab = btn.dataset.targetTab;
        const setQ = btn.dataset.setQuery || "";
        if (setQ) {
          state.searchQuery = setQ;
          $("global-search-input").value = setQ;
          updateSearchClearVisibility();
        }
        switchTab(targetTab);
      }
    });
  });
}

$("global-search-input").addEventListener("input", (e) => {
  state.searchQuery = (e.target.value || "").trim();
  renderGlobalSearchDropdown();
  renderActiveView();
});

$("global-search-input").addEventListener("focus", () => {
  if (state.searchQuery) renderGlobalSearchDropdown();
});

$("global-search-input").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    hideGlobalSearchDropdown();
    $("global-search-input").blur();
  }
});

$("global-search-clear").addEventListener("click", (e) => {
  e.stopPropagation();
  state.searchQuery = "";
  $("global-search-input").value = "";
  hideGlobalSearchDropdown();
  updateSearchClearVisibility();
  renderActiveView();
  $("global-search-input").focus();
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#global-search-box")) {
    hideGlobalSearchDropdown();
  }
});

$("chart-range-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  state.chartRange = btn.dataset.range;
  state.selectedChartIndex = null;
  $("chart-range-tabs").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  renderDashboard();
});

$("inventory-filter-pills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-filter");
  if (!btn) return;
  state.inventoryFilter = btn.dataset.invFilter;
  $("inventory-filter-pills").querySelectorAll(".pill-filter").forEach((b) => b.classList.toggle("active", b === btn));
  renderInventoryTab();
});

$("reports-range-pills").addEventListener("click", (e) => {
  const btn = e.target.closest(".pill-filter");
  if (!btn) return;
  state.reportsRange = btn.dataset.repRange;
  $("reports-range-pills").querySelectorAll(".pill-filter").forEach((b) => b.classList.toggle("active", b === btn));
  renderReportsTab();
});

$("sales-payment-filter").addEventListener("change", (e) => {
  state.salesPaymentFilter = e.target.value;
  renderSalesTab();
});

$("products-category-filter").addEventListener("change", (e) => {
  state.productsCategoryFilter = e.target.value;
  renderProductsTab();
});

$("inv-alert-box-btn").addEventListener("click", () => {
  state.inventoryFilter = "LOW";
  $("inventory-filter-pills").querySelectorAll(".pill-filter").forEach((b) => b.classList.toggle("active", b.dataset.invFilter === "LOW"));
  switchTab("inventory");
});

$("notif-bell-btn").addEventListener("click", openStockAlertsModal);
$("quick-sales-btn").addEventListener("click", () => switchTab("sales"));
$("quick-export-btn").addEventListener("click", exportSalesCsv);
$("quick-inventory-btn").addEventListener("click", () => switchTab("inventory"));
$("quick-settings-btn").addEventListener("click", () => switchTab("settings"));
$("export-sales-csv-btn").addEventListener("click", exportSalesCsv);
$("reports-export-btn").addEventListener("click", exportSalesCsv);

$("detail-modal-close").addEventListener("click", closeModal);
$("detail-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("detail-modal-backdrop")) closeModal();
});
