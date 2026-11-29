import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  onSnapshot,
  updateDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { FIREBASE_CONFIG, FIRESTORE_DATABASE_ID } from "./firebase-config.js";

const DAY_MS = 86_400_000;

const firebaseApp = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp, FIRESTORE_DATABASE_ID);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

const urlParams = new URLSearchParams(window.location.search);
const requestedShopId = (urlParams.get("shop") || "").trim();

const state = {
  user: null,
  ownedShops: [],
  activeShop: null,
  subscription: null,
  sales: [],
  variants: [],
  expenses: [],
  staffMembers: [],
  staffInvites: [],
  activeTab: "overview",
  range: "TODAY",
  upiFilter: "PENDING",
  upiSearch: "",
  salesFilter: "ALL",
  salesSearch: "",
  invSearch: "",
  unsubscribers: [],
};

const $ = (id) => document.getElementById(id);

const els = {
  toastContainer: $("toast-container"),
  authView: $("auth-view"),
  dashboardShell: $("dashboard-shell"),
  requestedShopPill: $("requested-shop-pill"),
  authError: $("auth-error"),
  authDomainHelp: $("auth-domain-help"),
  authHostname: $("auth-hostname"),
  ownerSigninBtn: $("owner-signin-btn"),
  ownerSigninLabel: $("owner-signin-label"),

  shopNameHeading: $("shop-name-heading"),
  shopMetaLine: $("shop-meta-line"),
  shopSwitcher: $("shop-switcher"),
  subStatusPill: $("sub-status-pill"),
  rangePills: $("range-pills"),
  copyLinkBtn: $("copy-link-btn"),
  signoutBtn: $("signout-btn"),
  mainTabs: $("main-tabs"),
  upiPendingBadge: $("upi-pending-badge"),

  kpiRevenue: $("kpi-revenue"),
  kpiBills: $("kpi-bills"),
  kpiNetProfit: $("kpi-net-profit"),
  kpiGrossProfit: $("kpi-gross-profit"),
  kpiCash: $("kpi-cash"),
  kpiDiscounts: $("kpi-discounts"),
  kpiUpiVerified: $("kpi-upi-verified"),
  kpiUpiPending: $("kpi-upi-pending"),
  overviewUpiList: $("overview-upi-list"),
  overviewStockSummary: $("overview-stock-summary"),
  overviewLowStockList: $("overview-low-stock-list"),
  overviewStaffTbody: $("overview-staff-tbody"),

  upiFilterPills: $("upi-filter-pills"),
  upiCountPending: $("upi-count-pending"),
  upiCountVerified: $("upi-count-verified"),
  upiCountAll: $("upi-count-all"),
  upiSearchInput: $("upi-search-input"),
  upiQueueList: $("upi-queue-list"),

  staffMembersList: $("staff-members-list"),
  staffInvitesList: $("staff-invites-list"),
  fullStaffTbody: $("full-staff-tbody"),

  salesFilterPills: $("sales-filter-pills"),
  salesSearchInput: $("sales-search-input"),
  salesTbody: $("sales-tbody"),

  invTotalUnits: $("inv-total-units"),
  invVariantCount: $("inv-variant-count"),
  invCostVal: $("inv-cost-val"),
  invRetailVal: $("inv-retail-val"),
  invLowCount: $("inv-low-count"),
  invExpenseTotal: $("inv-expense-total"),
  invSearchInput: $("inv-search-input"),
  inventoryTbody: $("inventory-tbody"),
  expensesList: $("expenses-list"),
};

if (requestedShopId && els.requestedShopPill) {
  els.requestedShopPill.textContent = `Connecting to Shop ID: ${requestedShopId}`;
  els.requestedShopPill.classList.remove("hidden");
}

// ============================================================================
// Utilities
// ============================================================================

function showToast(msg, type = "success") {
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  els.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-8px)";
    setTimeout(() => el.remove(), 220);
  }, type === "error" ? 4200 : 2600);
}

function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return ts;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds) return ts.seconds * 1000;
  return 0;
}

function formatInr(val) {
  const num = Number(val) || 0;
  const rounded = Math.round(num);
  return `₹${rounded.toLocaleString("en-IN")}`;
}

function formatDateTime(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatDateShort(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

function isUpiVerified(sale) {
  return sale.paymentMethod === "QR" && sale.paymentConfirmationStatus === "VERIFIED";
}

function isUpiPending(sale) {
  return sale.paymentMethod === "QR" && sale.paymentConfirmationStatus !== "VERIFIED";
}

function getRangeStartMillis(range) {
  const now = new Date();
  if (range === "TODAY") {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === "7D") return Date.now() - 7 * DAY_MS;
  if (range === "28D") return Date.now() - 28 * DAY_MS;
  return 0;
}

function getFilteredSales() {
  const startMs = getRangeStartMillis(state.range);
  return state.sales.filter((s) => {
    const t = toMillis(s.createdAt);
    return startMs === 0 || t >= startMs;
  });
}

function getFilteredExpenses() {
  const startMs = getRangeStartMillis(state.range);
  return state.expenses.filter((e) => {
    const t = Number(e.expenseDateMillis || 0) || toMillis(e.createdAt);
    return startMs === 0 || t >= startMs;
  });
}

// ============================================================================
// Theme & Navigation
// ============================================================================

document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("shopboard_web_theme", next);
    } catch {}
  });
});

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tab}`);
  });
}

els.mainTabs.querySelectorAll("[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.querySelectorAll("[data-goto-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.gotoTab));
});

els.rangePills.querySelectorAll("[data-range]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.range = btn.dataset.range;
    els.rangePills.querySelectorAll("[data-range]").forEach((b) => {
      b.classList.toggle("active", b.dataset.range === state.range);
    });
    renderAll();
  });
});

els.upiFilterPills.querySelectorAll("[data-upi-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.upiFilter = btn.dataset.upiFilter;
    els.upiFilterPills.querySelectorAll("[data-upi-filter]").forEach((b) => {
      b.classList.toggle("active", b.dataset.upiFilter === state.upiFilter);
    });
    renderUpiAudit();
  });
});

els.upiSearchInput.addEventListener("input", (e) => {
  state.upiSearch = e.target.value.trim().toLowerCase();
  renderUpiAudit();
});

els.salesFilterPills.querySelectorAll("[data-sales-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.salesFilter = btn.dataset.salesFilter;
    els.salesFilterPills.querySelectorAll("[data-sales-filter]").forEach((b) => {
      b.classList.toggle("active", b.dataset.salesFilter === state.salesFilter);
    });
    renderSalesLedger();
  });
});

els.salesSearchInput.addEventListener("input", (e) => {
  state.salesSearch = e.target.value.trim().toLowerCase();
  renderSalesLedger();
});

els.invSearchInput.addEventListener("input", (e) => {
  state.invSearch = e.target.value.trim().toLowerCase();
  renderInventoryAndExpenses();
});

els.copyLinkBtn.addEventListener("click", async () => {
  if (!state.activeShop) return;
  const shopId = state.activeShop.shopId || state.activeShop.id;
  const link = `${window.location.origin}${window.location.pathname}?shop=${encodeURIComponent(shopId)}`;
  try {
    await navigator.clipboard.writeText(link);
    showToast("Shop Web Dashboard link copied!");
  } catch {
    showToast("Copy URL from browser address bar.", "info");
  }
});

// ============================================================================
// Authentication (Strict Owner Verification)
// ============================================================================

function showAuthError(msg) {
  els.authError.textContent = msg;
  els.authError.classList.remove("hidden");
}

function clearAuthErrors() {
  els.authError.classList.add("hidden");
  els.authDomainHelp.classList.add("hidden");
}

els.ownerSigninBtn.addEventListener("click", async () => {
  clearAuthErrors();
  els.ownerSigninBtn.disabled = true;
  els.ownerSigninLabel.textContent = "Signing in...";
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const code = err?.code || "";
    if (code === "auth/unauthorized-domain") {
      els.authHostname.textContent = window.location.hostname || "this-domain";
      els.authDomainHelp.classList.remove("hidden");
    } else if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
      try {
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (rErr) {
        showAuthError(rErr?.message || "Google Sign-In redirect failed.");
      }
    } else if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
      showAuthError(err?.message || "Google Sign-In failed. Please try again.");
    }
  } finally {
    els.ownerSigninBtn.disabled = false;
    els.ownerSigninLabel.textContent = "Owner Sign in with Google";
  }
});

els.signoutBtn.addEventListener("click", async () => {
  stopListeners();
  await signOut(auth);
  showToast("Signed out safely.", "info");
});

getRedirectResult(auth).catch((err) => {
  if (err?.code === "auth/unauthorized-domain") {
    els.authHostname.textContent = window.location.hostname || "this-domain";
    els.authDomainHelp.classList.remove("hidden");
  } else if (err?.message) {
    showAuthError(err.message);
  }
});

onAuthStateChanged(auth, async (user) => {
  stopListeners();
  if (!user) {
    state.user = null;
    state.ownedShops = [];
    state.activeShop = null;
    els.authView.classList.remove("hidden");
    els.dashboardShell.classList.add("hidden");
    return;
  }

  state.user = user;
  clearAuthErrors();

  try {
    // Strictly load shops where signed-in user is a member AND verified ownerUid == user.uid
    const owned = [];
    const snap = await getDocs(
      query(collection(db, "shops"), where("memberUids", "array-contains", user.uid))
    );
    snap.docs.forEach((d) => {
      const data = { id: d.id, ...d.data() };
      if (data.ownerUid === user.uid) {
        owned.push(data);
      }
    });

    // If URL specified ?shop=<id>, verify it directly if not in list
    if (requestedShopId && !owned.some((s) => (s.shopId || s.id) === requestedShopId)) {
      try {
        const directSnap = await getDoc(doc(db, "shops", requestedShopId));
        if (directSnap.exists()) {
          const data = { id: directSnap.id, ...directSnap.data() };
          if (data.ownerUid === user.uid) {
            owned.unshift(data);
          }
        }
      } catch {}
    }

    if (owned.length === 0) {
      await signOut(auth);
      els.authView.classList.remove("hidden");
      els.dashboardShell.classList.add("hidden");
      showAuthError(
        "Owner access only. No SHOPBOARD store is owned by this Google account. Staff members can only use the SHOPBOARD Android app."
      );
      return;
    }

    state.ownedShops = owned;
    const preferred =
      owned.find((s) => (s.shopId || s.id) === requestedShopId) || owned[0];

    els.authView.classList.add("hidden");
    els.dashboardShell.classList.remove("hidden");
    populateShopSwitcher();
    selectShop(preferred);
  } catch (err) {
    console.error("Owner shop load error:", err);
    showAuthError(
      err?.message || "Could not verify shop ownership. Please try signing in again."
    );
  }
});

function populateShopSwitcher() {
  if (state.ownedShops.length <= 1) {
    els.shopSwitcher.classList.add("hidden");
    return;
  }
  els.shopSwitcher.innerHTML = state.ownedShops
    .map((s) => {
      const id = s.shopId || s.id;
      return `<option value="${esc(id)}">${esc(s.shopName || id)}</option>`;
    })
    .join("");
  els.shopSwitcher.classList.remove("hidden");
}

els.shopSwitcher.addEventListener("change", () => {
  const chosen = state.ownedShops.find(
    (s) => (s.shopId || s.id) === els.shopSwitcher.value
  );
  if (chosen) selectShop(chosen);
});

// ============================================================================
// Live Firestore Streams (Owner Scoped)
// ============================================================================

function stopListeners() {
  state.unsubscribers.forEach((u) => {
    try {
      u();
    } catch {}
  });
  state.unsubscribers = [];
}

function selectShop(shop) {
  stopListeners();
  state.activeShop = shop;
  const shopId = shop.shopId || shop.id;
  const uid = state.user.uid;
  els.shopSwitcher.value = shopId;

  // Update URL cleanly without reload
  try {
    const nextUrl = `${window.location.pathname}?shop=${encodeURIComponent(shopId)}`;
    window.history.replaceState({}, "", nextUrl);
  } catch {}

  renderShopHeader();

  // 1. Live Shop doc
  state.unsubscribers.push(
    onSnapshot(doc(db, "shops", shopId), (snap) => {
      if (snap.exists()) {
        state.activeShop = { id: snap.id, ...snap.data() };
        renderShopHeader();
      }
    })
  );

  // 2. Live Subscription doc
  state.unsubscribers.push(
    onSnapshot(doc(db, "subscriptions", shopId), (snap) => {
      state.subscription = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      renderShopHeader();
    })
  );

  // 3. Live Sales
  state.unsubscribers.push(
    onSnapshot(
      query(
        collection(db, "sales"),
        where("shopId", "==", shopId),
        where("memberUids", "array-contains", uid)
      ),
      (snap) => {
        state.sales = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        renderAll();
      },
      (err) => showToast(`Sales sync error: ${err.message}`, "error")
    )
  );

  // 4. Live Product Variants (Inventory)
  state.unsubscribers.push(
    onSnapshot(
      query(
        collection(db, "productVariants"),
        where("shopId", "==", shopId),
        where("memberUids", "array-contains", uid)
      ),
      (snap) => {
        state.variants = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((v) => !v.archived)
          .sort((a, b) => (a.quantity || 0) - (b.quantity || 0));
        renderOverview();
        renderInventoryAndExpenses();
      }
    )
  );

  // 5. Live Expenses
  state.unsubscribers.push(
    onSnapshot(
      query(
        collection(db, "expenses"),
        where("shopId", "==", shopId),
        where("memberUids", "array-contains", uid)
      ),
      (snap) => {
        state.expenses = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort(
            (a, b) =>
              (Number(b.expenseDateMillis || 0) || toMillis(b.createdAt)) -
              (Number(a.expenseDateMillis || 0) || toMillis(a.createdAt))
          );
        renderOverview();
        renderInventoryAndExpenses();
      }
    )
  );

  // 6. Live Staff Members
  state.unsubscribers.push(
    onSnapshot(
      query(
        collection(db, "shopMembers"),
        where("shopId", "==", shopId),
        where("memberUids", "array-contains", uid)
      ),
      (snap) => {
        state.staffMembers = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        renderStaffTab();
      }
    )
  );

  // 7. Live Staff Invites
  state.unsubscribers.push(
    onSnapshot(
      query(collection(db, "staffInvites"), where("ownerUid", "==", uid)),
      (snap) => {
        state.staffInvites = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((inv) => inv.shopId === shopId)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        renderStaffTab();
      }
    )
  );
}

// ============================================================================
// Renderers
// ============================================================================

function renderShopHeader() {
  const shop = state.activeShop;
  if (!shop) return;
  const shopId = shop.shopId || shop.id;
  els.shopNameHeading.textContent = shop.shopName || "SHOPBOARD Store";
  els.shopMetaLine.textContent = `${shop.ownerName || "Owner"} • ID: ${shopId}`;

  const sub = state.subscription;
  const now = Date.now();
  if (!sub) {
    els.subStatusPill.textContent = "Trial / Active";
    els.subStatusPill.className = "pill pill-primary";
    return;
  }
  const paidExp = Number(sub.paidExpiryMillis || 0);
  const trialExp = Number(sub.trialExpiryMillis || 0);
  if (sub.status === "SUSPENDED") {
    els.subStatusPill.textContent = "Suspended";
    els.subStatusPill.className = "pill pill-danger";
  } else if (paidExp > now) {
    els.subStatusPill.textContent = `Paid Active • Till ${formatDateShort(paidExp)}`;
    els.subStatusPill.className = "pill pill-success";
  } else if (trialExp > now) {
    els.subStatusPill.textContent = `Free Trial • Till ${formatDateShort(trialExp)}`;
    els.subStatusPill.className = "pill pill-primary";
  } else {
    els.subStatusPill.textContent = "Plan Expired";
    els.subStatusPill.className = "pill pill-danger";
  }
}

function computeStaffBreakdown(sales) {
  const map = new Map();
  sales.forEach((s) => {
    const netAmount = Math.max(0, (Number(s.finalTotal) || 0) - (Number(s.refundedAmount) || 0));
    const uid = s.staffUserId || "unknown";
    const isOwner = s.staffRole === "OWNER" || uid === state.activeShop?.ownerUid;
    const prev = map.get(uid) || {
      uid,
      name: s.staffName || (isOwner ? state.activeShop?.ownerName || "Owner" : "Staff"),
      role: isOwner ? "OWNER" : "STAFF",
      bills: 0,
      units: 0,
      salesTotal: 0,
      discountTotal: 0,
      cashTotal: 0,
      upiVerified: 0,
      upiPending: 0,
    };
    prev.bills += 1;
    prev.units += Number(s.itemCount) || 0;
    prev.salesTotal += netAmount;
    prev.discountTotal += Math.max(0, Number(s.totalDiscount) || 0);
    if (s.paymentMethod === "CASH") {
      prev.cashTotal += netAmount;
    } else if (isUpiVerified(s)) {
      prev.upiVerified += netAmount;
    } else {
      prev.upiPending += netAmount;
    }
    map.set(uid, prev);
  });
  return Array.from(map.values()).sort((a, b) => b.salesTotal - a.salesTotal);
}

function renderAll() {
  renderOverview();
  renderUpiAudit();
  renderStaffTab();
  renderSalesLedger();
  renderInventoryAndExpenses();
}

function renderOverview() {
  const sales = getFilteredSales();
  const expenses = getFilteredExpenses();

  let netRevenue = 0;
  let totalCost = 0;
  let totalDiscount = 0;
  let totalUnits = 0;
  let cashTotal = 0;
  let upiVerifiedTotal = 0;
  let upiPendingTotal = 0;

  sales.forEach((s) => {
    const finalAmt = Number(s.finalTotal) || 0;
    const refunded = Number(s.refundedAmount) || 0;
    const netAmt = Math.max(0, finalAmt - refunded);
    const ratio = finalAmt > 0 ? netAmt / finalAmt : 0;
    netRevenue += netAmt;
    totalCost += (Number(s.totalCost) || 0) * ratio;
    totalDiscount += Math.max(0, Number(s.totalDiscount) || 0);
    totalUnits += Number(s.itemCount) || 0;
    if (s.paymentMethod === "CASH") {
      cashTotal += netAmt;
    } else if (isUpiVerified(s)) {
      upiVerifiedTotal += netAmt;
    } else {
      upiPendingTotal += netAmt;
    }
  });

  const expenseSum = expenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0);
  const grossProfit = netRevenue - totalCost;
  const netProfit = grossProfit - expenseSum;

  els.kpiRevenue.textContent = formatInr(netRevenue);
  els.kpiBills.textContent = `${sales.length} bill${sales.length === 1 ? "" : "s"} • ${totalUnits} units`;
  els.kpiNetProfit.textContent = formatInr(netProfit);
  els.kpiGrossProfit.textContent = `Gross ${formatInr(grossProfit)} − Expenses ${formatInr(expenseSum)}`;
  els.kpiCash.textContent = formatInr(cashTotal);
  els.kpiDiscounts.textContent = `Bargain Discounts: ${formatInr(totalDiscount)}`;
  els.kpiUpiVerified.textContent = formatInr(upiVerifiedTotal);
  els.kpiUpiPending.textContent = `Pending Verification: ${formatInr(upiPendingTotal)}`;

  // Global Pending UPI count across all sales
  const allPendingUpi = state.sales.filter(isUpiPending);
  if (allPendingUpi.length > 0) {
    els.upiPendingBadge.textContent = String(allPendingUpi.length);
    els.upiPendingBadge.classList.remove("hidden");
  } else {
    els.upiPendingBadge.classList.add("hidden");
  }

  // Overview Pending UPI Quick List
  if (allPendingUpi.length === 0) {
    els.overviewUpiList.innerHTML = `<div class="empty-state">All UPI payments are verified!</div>`;
  } else {
    els.overviewUpiList.innerHTML = allPendingUpi
      .slice(0, 5)
      .map((s) => {
        const netAmt = Math.max(0, (Number(s.finalTotal) || 0) - (Number(s.refundedAmount) || 0));
        return `
        <div class="row-card">
          <div>
            <div class="row-title">${esc(s.invoiceNumber)} &middot; <span class="mono">${formatInr(netAmt)}</span></div>
            <div class="row-sub">By ${esc(s.staffName || "Staff")} &middot; ${formatDateTime(toMillis(s.createdAt))}</div>
          </div>
          <button type="button" class="btn btn-emerald btn-sm" data-verify-upi="${esc(s.id)}">Verify UPI</button>
        </div>`;
      })
      .join("");
    bindUpiButtons(els.overviewUpiList);
  }

  // Inventory Pulse
  const totalCostVal = state.variants.reduce(
    (acc, v) => acc + Math.max(0, Number(v.quantity) || 0) * (Number(v.weightedAvgCost) || Number(v.purchasePrice) || 0),
    0
  );
  els.overviewStockSummary.textContent = `${state.variants.length} active variants • Stock Cost Value ${formatInr(totalCostVal)}`;
  const lowStock = state.variants.filter((v) => (Number(v.quantity) || 0) <= (Number(v.lowStockThreshold) || 3));
  if (lowStock.length === 0) {
    els.overviewLowStockList.innerHTML = `<div class="empty-state">All garments are comfortably in stock.</div>`;
  } else {
    els.overviewLowStockList.innerHTML = lowStock
      .slice(0, 5)
      .map((v) => `
      <div class="row-card">
        <div>
          <div class="row-title">${esc(v.productName)} (${esc(v.colour)} / ${esc(v.size)})</div>
          <div class="row-sub mono">${esc(v.sku)} &middot; Price ${formatInr(v.sellingPrice)}</div>
        </div>
        <span class="pill ${(v.quantity || 0) <= 0 ? "pill-danger" : "pill-warning"} mono">${Number(v.quantity || 0)} left</span>
      </div>`)
      .join("");
  }

  // Staff breakdown table on overview
  const breakdown = computeStaffBreakdown(sales);
  if (breakdown.length === 0) {
    els.overviewStaffTbody.innerHTML = `<tr><td colspan="8" class="empty-state">No sales recorded in this period.</td></tr>`;
  } else {
    els.overviewStaffTbody.innerHTML = breakdown
      .map((st) => `
      <tr>
        <td><strong>${esc(st.name)}</strong> <span class="pill ${st.role === "OWNER" ? "pill-primary" : "pill-neutral"}">${esc(st.role)}</span></td>
        <td class="mono">${st.bills}</td>
        <td class="mono">${st.units}</td>
        <td class="mono"><strong>${formatInr(st.salesTotal)}</strong></td>
        <td class="mono">${st.discountTotal > 0 ? `<span class="pill pill-warning">${formatInr(st.discountTotal)}</span>` : "₹0"}</td>
        <td class="mono">${formatInr(st.cashTotal)}</td>
        <td class="mono">${formatInr(st.upiVerified)}</td>
        <td class="mono">${st.upiPending > 0 ? `<span class="pill pill-warning">${formatInr(st.upiPending)}</span>` : "₹0"}</td>
      </tr>`)
      .join("");
  }
}

function renderUpiAudit() {
  const upiSales = state.sales.filter((s) => s.paymentMethod === "QR");
  const pending = upiSales.filter(isUpiPending);
  const verified = upiSales.filter(isUpiVerified);

  els.upiCountPending.textContent = String(pending.length);
  els.upiCountVerified.textContent = String(verified.length);
  els.upiCountAll.textContent = String(upiSales.length);

  let items = upiSales;
  if (state.upiFilter === "PENDING") items = pending;
  else if (state.upiFilter === "VERIFIED") items = verified;

  if (state.upiSearch) {
    const q = state.upiSearch;
    items = items.filter(
      (s) =>
        (s.invoiceNumber || "").toLowerCase().includes(q) ||
        (s.staffName || "").toLowerCase().includes(q) ||
        (s.customerName || "").toLowerCase().includes(q)
    );
  }

  if (items.length === 0) {
    els.upiQueueList.innerHTML = `<div class="empty-state">No UPI sales found in this filter.</div>`;
    return;
  }

  els.upiQueueList.innerHTML = items
    .map((s) => {
      const netAmt = Math.max(0, (Number(s.finalTotal) || 0) - (Number(s.refundedAmount) || 0));
      const verifiedNow = isUpiVerified(s);
      return `
      <div class="row-card">
        <div>
          <div class="row-title">
            ${esc(s.invoiceNumber)} &middot; <span class="mono">${formatInr(netAmt)}</span>
            ${
              verifiedNow
                ? `<span class="pill pill-success">UPI Verified</span>`
                : `<span class="pill pill-warning">Pending Verification</span>`
            }
          </div>
          <div class="row-sub">
            Sold by <strong>${esc(s.staffName || "Staff")}</strong> (${esc(s.staffRole || "STAFF")})
            ${s.customerName ? ` &middot; Customer: ${esc(s.customerName)}` : ""}
            &middot; ${formatDateTime(toMillis(s.createdAt))}
            ${s.totalDiscount > 0 ? ` &middot; Bargain Discount: ${formatInr(s.totalDiscount)}` : ""}
          </div>
        </div>
        <div class="row-actions">
          ${
            verifiedNow
              ? `<button type="button" class="btn btn-secondary btn-sm" data-revert-upi="${esc(s.id)}">Mark Pending</button>`
              : `<button type="button" class="btn btn-emerald btn-sm" data-verify-upi="${esc(s.id)}">Verify UPI Received</button>`
          }
        </div>
      </div>`;
    })
    .join("");
  bindUpiButtons(els.upiQueueList);
}

function bindUpiButtons(root) {
  root.querySelectorAll("[data-verify-upi]").forEach((btn) => {
    btn.addEventListener("click", () => updateUpiVerification(btn.dataset.verifyUpi, true, btn));
  });
  root.querySelectorAll("[data-revert-upi]").forEach((btn) => {
    btn.addEventListener("click", () => updateUpiVerification(btn.dataset.revertUpi, false, btn));
  });
}

async function updateUpiVerification(saleId, verified, btn) {
  if (!state.user || !state.activeShop) return;
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Saving...";
  const nextStatus = verified ? "VERIFIED" : "PENDING_VERIFICATION";
  const now = Date.now();
  try {
    await updateDoc(doc(db, "sales", saleId), {
      paymentConfirmationStatus: nextStatus,
      upiVerifiedBy: verified ? state.user.uid : "",
      upiVerifiedAtMillis: verified ? now : 0,
      updatedAt: serverTimestamp(),
    });
    // Also update matching payment record if present
    try {
      const shopId = state.activeShop.shopId || state.activeShop.id;
      const paySnap = await getDocs(
        query(
          collection(db, "payments"),
          where("shopId", "==", shopId),
          where("memberUids", "array-contains", state.user.uid)
        )
      );
      const match = paySnap.docs.find((d) => d.data().saleId === saleId);
      if (match) {
        await updateDoc(doc(db, "payments", match.id), {
          confirmationStatus: nextStatus,
          verifiedBy: verified ? state.user.uid : "",
          verifiedAtMillis: verified ? now : 0,
        });
      }
    } catch {}
    showToast(verified ? "UPI payment marked VERIFIED!" : "UPI payment reverted to Pending.", "success");
  } catch (err) {
    showToast(`Update failed: ${err.message}`, "error");
    btn.disabled = false;
    btn.textContent = orig;
  }
}

function renderStaffTab() {
  // Staff Members with live Active toggle
  if (state.staffMembers.length === 0) {
    els.staffMembersList.innerHTML = `<div class="empty-state">No activated staff yet. Invite staff from your SHOPBOARD Android app &rarr; More &rarr; Staff Management.</div>`;
  } else {
    els.staffMembersList.innerHTML = state.staffMembers
      .map((m) => `
      <div class="row-card">
        <div>
          <div class="row-title">
            ${esc(m.staffName || "Staff")}
            ${m.staffCode ? `<span class="pill pill-primary mono">${esc(m.staffCode)}</span>` : ""}
            <span class="pill ${m.active ? "pill-success" : "pill-danger"}">${m.active ? "ACTIVE" : "DEACTIVATED"}</span>
          </div>
          <div class="row-sub">${esc(m.staffEmail || "—")} &middot; ${esc(m.staffMobile || "—")}</div>
        </div>
        <label class="switch-wrap" title="Toggle instant staff access">
          <span class="switch">
            <input type="checkbox" data-toggle-staff="${esc(m.id)}" ${m.active ? "checked" : ""} />
            <span class="slider"></span>
          </span>
          <span>${m.active ? "Active" : "Blocked"}</span>
        </label>
      </div>`)
      .join("");

    els.staffMembersList.querySelectorAll("[data-toggle-staff]").forEach((cb) => {
      cb.addEventListener("change", () => toggleStaffActive(cb.dataset.toggleStaff, cb.checked, cb));
    });
  }

  // Pending Invites
  const pendingInvites = state.staffInvites.filter((i) => i.status === "PENDING");
  if (pendingInvites.length === 0) {
    els.staffInvitesList.innerHTML = `<div class="empty-state">No pending staff invitations right now.</div>`;
  } else {
    els.staffInvitesList.innerHTML = pendingInvites
      .map((inv) => `
      <div class="row-card">
        <div>
          <div class="row-title">${esc(inv.staffName)} <span class="pill pill-primary mono">${esc(inv.staffCode)}</span></div>
          <div class="row-sub">${esc(inv.staffEmail)} &middot; Code: <strong class="mono">${esc(inv.inviteCode)}</strong></div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-copy-code="${esc(inv.inviteCode)}">Copy Code</button>
      </div>`)
      .join("");

    els.staffInvitesList.querySelectorAll("[data-copy-code]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.copyCode);
          showToast(`Activation Code ${btn.dataset.copyCode} copied!`);
        } catch {
          showToast("Clipboard blocked.", "error");
        }
      });
    });
  }

  // Full Staff Sales Breakdown
  const breakdown = computeStaffBreakdown(getFilteredSales());
  if (breakdown.length === 0) {
    els.fullStaffTbody.innerHTML = `<tr><td colspan="9" class="empty-state">No sales in selected date range.</td></tr>`;
  } else {
    els.fullStaffTbody.innerHTML = breakdown
      .map((st) => `
      <tr>
        <td><strong>${esc(st.name)}</strong></td>
        <td><span class="pill ${st.role === "OWNER" ? "pill-primary" : "pill-neutral"}">${esc(st.role)}</span></td>
        <td class="mono">${st.bills}</td>
        <td class="mono">${st.units}</td>
        <td class="mono"><strong>${formatInr(st.salesTotal)}</strong></td>
        <td class="mono">${formatInr(st.discountTotal)}</td>
        <td class="mono">${formatInr(st.cashTotal)}</td>
        <td class="mono">${formatInr(st.upiVerified)}</td>
        <td class="mono">${formatInr(st.upiPending)}</td>
      </tr>`)
      .join("");
  }
}

async function toggleStaffActive(memberId, nextActive, checkbox) {
  const member = state.staffMembers.find((m) => m.id === memberId);
  if (!member || !state.activeShop) return;
  checkbox.disabled = true;
  try {
    await updateDoc(doc(db, "shopMembers", memberId), {
      active: nextActive,
      updatedAt: serverTimestamp(),
    });
    // Sync shops.memberUids so access revokes / restores immediately
    const shopId = state.activeShop.shopId || state.activeShop.id;
    const ownerUid = state.activeShop.ownerUid;
    const staffUid = member.staffUid || "";
    if (staffUid && staffUid !== ownerUid) {
      const currentUids = Array.isArray(state.activeShop.memberUids)
        ? state.activeShop.memberUids.filter(Boolean)
        : [ownerUid];
      const nextSet = new Set(currentUids);
      nextSet.add(ownerUid);
      if (nextActive) nextSet.add(staffUid);
      else nextSet.delete(staffUid);
      await updateDoc(doc(db, "shops", shopId), {
        memberUids: Array.from(nextSet),
        updatedAt: serverTimestamp(),
      });
    }
    showToast(
      nextActive
        ? `${member.staffName} reactivated!`
        : `${member.staffName} deactivated — access blocked immediately.`
    );
  } catch (err) {
    checkbox.checked = !nextActive;
    showToast(`Failed to update staff: ${err.message}`, "error");
  } finally {
    checkbox.disabled = false;
  }
}

function renderSalesLedger() {
  let items = getFilteredSales();
  if (state.salesFilter === "CASH") {
    items = items.filter((s) => s.paymentMethod === "CASH");
  } else if (state.salesFilter === "QR") {
    items = items.filter((s) => s.paymentMethod === "QR");
  } else if (state.salesFilter === "STAFF") {
    items = items.filter((s) => s.staffRole === "STAFF" || s.staffUserId !== state.activeShop?.ownerUid);
  }

  if (state.salesSearch) {
    const q = state.salesSearch;
    items = items.filter(
      (s) =>
        (s.invoiceNumber || "").toLowerCase().includes(q) ||
        (s.customerName || "").toLowerCase().includes(q) ||
        (s.staffName || "").toLowerCase().includes(q)
    );
  }

  if (items.length === 0) {
    els.salesTbody.innerHTML = `<tr><td colspan="7" class="empty-state">No sales match your current filter.</td></tr>`;
    return;
  }

  els.salesTbody.innerHTML = items
    .map((s) => {
      const netAmt = Math.max(0, (Number(s.finalTotal) || 0) - (Number(s.refundedAmount) || 0));
      const isQr = s.paymentMethod === "QR";
      const verified = isUpiVerified(s);
      const paymentBadge = !isQr
        ? `<span class="pill pill-success">CASH</span>`
        : verified
          ? `<span class="pill pill-success">UPI Verified</span>`
          : `<span class="pill pill-warning">UPI Pending</span>`;
      return `
      <tr>
        <td>
          <div class="row-title mono">${esc(s.invoiceNumber)}</div>
          <div class="row-sub">${formatDateTime(toMillis(s.createdAt))} &middot; ${Number(s.itemCount || 0)} item(s)</div>
        </td>
        <td>${esc(s.customerName || "Walk-in")}</td>
        <td>${esc(s.staffName || "Owner")} <span class="pill pill-neutral">${esc(s.staffRole || (s.staffUserId === state.activeShop?.ownerUid ? "OWNER" : "STAFF"))}</span></td>
        <td class="mono">${s.totalDiscount > 0 ? `<span class="pill pill-warning">${formatInr(s.totalDiscount)}</span>` : "₹0"}</td>
        <td class="mono"><strong>${formatInr(netAmt)}</strong></td>
        <td>${paymentBadge}</td>
        <td>
          ${
            isQr
              ? verified
                ? `<button type="button" class="btn btn-secondary btn-sm" data-revert-upi="${esc(s.id)}">Revert</button>`
                : `<button type="button" class="btn btn-emerald btn-sm" data-verify-upi="${esc(s.id)}">Verify UPI</button>`
              : `<span class="row-sub">—</span>`
          }
        </td>
      </tr>`;
    })
    .join("");
  bindUpiButtons(els.salesTbody);
}

function renderInventoryAndExpenses() {
  const totalUnits = state.variants.reduce((acc, v) => acc + Math.max(0, Number(v.quantity) || 0), 0);
  const costVal = state.variants.reduce(
    (acc, v) => acc + Math.max(0, Number(v.quantity) || 0) * (Number(v.weightedAvgCost) || Number(v.purchasePrice) || 0),
    0
  );
  const retailVal = state.variants.reduce(
    (acc, v) => acc + Math.max(0, Number(v.quantity) || 0) * (Number(v.sellingPrice) || 0),
    0
  );
  const lowCount = state.variants.filter((v) => (Number(v.quantity) || 0) <= (Number(v.lowStockThreshold) || 3)).length;
  const expenses = getFilteredExpenses();
  const expenseSum = expenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0);

  els.invTotalUnits.textContent = String(totalUnits);
  els.invVariantCount.textContent = `${state.variants.length} active variants`;
  els.invCostVal.textContent = formatInr(costVal);
  els.invRetailVal.textContent = `Retail Value: ${formatInr(retailVal)}`;
  els.invLowCount.textContent = String(lowCount);
  els.invExpenseTotal.textContent = `Period Expenses: ${formatInr(expenseSum)}`;

  let variants = state.variants;
  if (state.invSearch) {
    const q = state.invSearch;
    variants = variants.filter(
      (v) =>
        (v.productName || "").toLowerCase().includes(q) ||
        (v.sku || "").toLowerCase().includes(q) ||
        (v.barcode || "").toLowerCase().includes(q) ||
        (v.colour || "").toLowerCase().includes(q) ||
        (v.size || "").toLowerCase().includes(q)
    );
  }

  if (variants.length === 0) {
    els.inventoryTbody.innerHTML = `<tr><td colspan="6" class="empty-state">No matching inventory variants found.</td></tr>`;
  } else {
    els.inventoryTbody.innerHTML = variants
      .slice(0, 150)
      .map((v) => {
        const qty = Number(v.quantity) || 0;
        const cost = Number(v.weightedAvgCost) || Number(v.purchasePrice) || 0;
        const sell = Number(v.sellingPrice) || 0;
        const qtyPill =
          qty <= 0 ? "pill-danger" : qty <= (Number(v.lowStockThreshold) || 3) ? "pill-warning" : "pill-success";
        return `
        <tr>
          <td>
            <div class="row-title">${esc(v.productName)}</div>
            <div class="row-sub">${esc(v.category || "")} &middot; ${esc(v.colour)} / ${esc(v.size)}</div>
          </td>
          <td class="mono">${esc(v.sku)}<div class="row-sub">${esc(v.barcode || "")}</div></td>
          <td><span class="pill ${qtyPill} mono">${qty}</span></td>
          <td class="mono">${formatInr(cost)}</td>
          <td class="mono"><strong>${formatInr(sell)}</strong></td>
          <td class="mono">${formatInr(Math.max(0, qty) * cost)}</td>
        </tr>`;
      })
      .join("");
  }

  if (expenses.length === 0) {
    els.expensesList.innerHTML = `<div class="empty-state">No expenses recorded in this date range.</div>`;
  } else {
    els.expensesList.innerHTML = expenses
      .map((e) => `
      <div class="row-card">
        <div>
          <div class="row-title">${esc(e.title)} <span class="pill pill-neutral">${esc(e.category)}</span></div>
          <div class="row-sub">${formatDateShort(Number(e.expenseDateMillis || 0) || toMillis(e.createdAt))} &middot; ${esc(e.paymentMethod || "CASH")}${e.notes ? ` &middot; ${esc(e.notes)}` : ""}</div>
        </div>
        <div class="row-title mono">${formatInr(e.amount)}</div>
      </div>`)
      .join("");
  }
}
