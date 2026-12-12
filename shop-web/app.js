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
  deleteUser,
  reauthenticateWithPopup,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  query,
  where,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  updateDoc,
  writeBatch,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

import {
  FIREBASE_CONFIG,
  FIRESTORE_DATABASE_ID,
  APP_CONFIG_DOC_ID,
} from "./firebase-config.js";

import {
  generateCode128Svg,
  detectBarcodeFormat,
  randomAlphaNum,
  randomDigits,
  generateBaseSku,
  generateVariantSku,
  generateInternalBarcode,
  compressImageFileToBase64,
  startCameraBarcodeScanner,
  stopCameraBarcodeScanner,
} from "./barcode-util.js?v=20261211-1";

const app = initializeApp(FIREBASE_CONFIG, "my-merchant-owner-dashboard");
const auth = getAuth(app);
let db;
try {
  db = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    },
    FIRESTORE_DATABASE_ID
  );
} catch {
  // Safe fallback if private/incognito browsing blocks IndexedDB
  db = initializeFirestore(app, {}, FIRESTORE_DATABASE_ID);
}
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

const THEME_STORAGE_KEY = "my_merchant_shopweb_theme";
const SUPPORT_EMAIL = "smd640089@gmail.com";

const AUTH_ROLE_STORAGE_KEY = "my_merchant_web_auth_role";

// ============================================================================
// APPLICATION STATE
// ============================================================================
const state = {
  user: null,
  authIntent: "login",
  authRole: (function () {
    try {
      return sessionStorage.getItem(AUTH_ROLE_STORAGE_KEY) === "STAFF" ? "STAFF" : "OWNER";
    } catch {
      return "OWNER";
    }
  })(),
  sessionRole: "OWNER",
  activeStaffMember: null,
  lockMode: null,
  lockShowRenewal: false,
  lockClockTimer: null,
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
  staffInvites: [],
  activeTab: "dashboard",
  chartRange: "7D",
  selectedChartIndex: null,
  reportsRange: "7D",
  inventoryFilter: "ALL",
  salesPaymentFilter: "ALL",
  productsCategoryFilter: "ALL",
  searchQuery: "",
  barcodeFormat: "a4-3x8",
  barcodeQueue: new Map(),
  barcodeSearch: "",
  addProductMode: "manual",
  addProductPhotoBase64: "",
  addStaffPhotoBase64: "",
  subSelectedPlan: "MONTHLY",
  subUtrDraft: "",
  subReceiptBase64: "",
  subReceiptFileName: "",
  subSubmitting: false,
  lastGeneratedInvite: null,
  posSearch: "",
  posCategory: "ALL",
  posCart: [],
  posCustomerId: "",
  posDiscountInr: 0,
  posPaymentMethod: "CASH",
  posCashReceived: "",
  posSoundEnabled: true,
  posCameraActive: false,
  posSubmitting: false,
  posWizardOpen: false,
  posStep: 1,
  posLastScannedInfo: null,
  posCompletedReceipt: null,
  lastPosScanCode: "",
  lastPosScanAt: 0,
  unsubs: [],
  lazyListenersAttached: new Set(),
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
  state.lazyListenersAttached.clear();
  if (state.lockClockTimer) {
    clearInterval(state.lockClockTimer);
    state.lockClockTimer = null;
  }
  state.lockMode = null;
  state.lockShowRenewal = false;
}

// ============================================================================
// DARK / LIGHT THEME ENGINE
// ============================================================================
function isDarkTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore storage restriction
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", next === "dark" ? "#0D0B18" : "#6428D9");
  const ddTheme = $("dropdown-theme-btn");
  if (ddTheme) ddTheme.textContent = next === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode";
  if (state.activeShop && state.activeTab === "dashboard") {
    renderDashboard();
  }
}

function toggleTheme() {
  applyTheme(isDarkTheme() ? "light" : "dark");
}

async function copyTextToClipboard(text, successMsg = "Copied to clipboard") {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(successMsg);
  } catch {
    showToast("Could not copy automatically. Please copy manually.", true);
  }
}

// ============================================================================
// AUTHENTICATION, ROLE SWITCHING, STAFF ACTIVATION & ONBOARDING
// ============================================================================
function showScreen(mode) {
  $("auth-screen")?.classList.toggle("hidden", mode !== "auth");
  $("create-shop-screen")?.classList.toggle("hidden", mode !== "create-shop");
  $("staff-activation-screen")?.classList.toggle("hidden", mode !== "staff-activation");
  $("access-lock-screen")?.classList.toggle("hidden", mode !== "lock");
  $("blocked-screen")?.classList.toggle("hidden", mode !== "blocked");
  $("dashboard-shell")?.classList.toggle("hidden", mode !== "dashboard");
}

function setAuthRoleMode(role) {
  const next = role === "STAFF" ? "STAFF" : "OWNER";
  state.authRole = next;
  try {
    sessionStorage.setItem(AUTH_ROLE_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }

  const tabs = $("auth-role-tabs");
  if (tabs) {
    tabs.querySelectorAll("[data-auth-role]").forEach((btn) => {
      const isSelected = btn.dataset.authRole === next;
      btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
    });
  }

  const eyebrow = $("auth-role-eyebrow");
  const desc = $("auth-role-desc");
  const loginLbl = $("owner-signin-label");
  const createWrap = $("owner-create-shop-wrap");
  if (next === "STAFF") {
    if (eyebrow) eyebrow.textContent = "COUNTER STAFF POS PORTAL";
    if (desc) {
      desc.textContent =
        "Sign in with your Staff Google account to open the Live Barcode POS billing counter, view your sales history, and manage customer bills.";
    }
    if (loginLbl) loginLbl.textContent = "Counter Staff Login";
    if (createWrap) createWrap.classList.add("hidden");
  } else {
    if (eyebrow) eyebrow.textContent = "OWNER & STAFF WEB PORTAL";
    if (desc) {
      desc.textContent =
        "Sign in with your Shop Owner Google account to access live POS billing, sales analytics, stock inventory, staff performance, and business reports in real time.";
    }
    if (loginLbl) loginLbl.textContent = "Shop Owner Login";
    if (createWrap) createWrap.classList.remove("hidden");
  }
}

function applyRoleUiVisibility() {
  const isStaff = state.sessionRole === "STAFF";
  const roleKey = isStaff ? "STAFF" : "OWNER";

  document.querySelectorAll(".nav-link[data-roles]").forEach((btn) => {
    const allowed = String(btn.dataset.roles || "OWNER")
      .split(",")
      .map((s) => s.trim().toUpperCase());
    btn.classList.toggle("hidden", !allowed.includes(roleKey));
  });

  document.querySelectorAll(".owner-only-el").forEach((el) => {
    el.classList.toggle("hidden", isStaff);
  });
  document.querySelectorAll(".staff-only-el").forEach((el) => {
    el.classList.toggle("hidden", !isStaff);
  });

  const navSalesLbl = $("nav-sales-label");
  if (navSalesLbl) navSalesLbl.textContent = isStaff ? "My Sales" : "Sales History";

  const salesHeading = $("sales-tab-heading");
  const salesSub = $("sales-tab-sub");
  if (salesHeading) salesHeading.textContent = isStaff ? "My Sales History" : "Sales History";
  if (salesSub) {
    salesSub.textContent = isStaff
      ? "Bills generated by your counter with instant thermal receipt printing."
      : "Live bills across Owner and Staff counters with instant UPI/Cash breakdown.";
  }

  const roleBadge = $("owner-role-badge-label");
  if (roleBadge) roleBadge.textContent = isStaff ? "Counter Staff" : "Owner";

  const searchInput = $("global-search-input");
  if (searchInput) {
    searchInput.placeholder = isStaff
      ? "Search products, barcodes, my bills..."
      : "Search bills, products, customers, staff...";
  }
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

function setAuthButtonsBusy(busy, intent = "login") {
  const loginBtn = $("owner-google-signin-btn");
  const loginLbl = $("owner-signin-label");
  const createBtn = $("owner-create-shop-signin-btn");
  const createLbl = $("owner-create-shop-label");
  if (loginBtn) loginBtn.disabled = busy;
  if (createBtn) createBtn.disabled = busy;
  const defaultLoginText = state.authRole === "STAFF" ? "Counter Staff Login" : "Shop Owner Login";
  if (loginLbl) loginLbl.textContent = busy && intent === "login" ? "Signing in..." : defaultLoginText;
  if (createLbl) createLbl.textContent = busy && intent === "create" ? "Continuing with Google..." : "Create New Shop Account";
}

async function handleOwnerSignIn(intent = "login") {
  const consentCheck = $("auth-consent-checkbox");
  const consentBox = $("auth-consent-box");
  const consentErr = $("auth-consent-error");
  if (consentCheck && !consentCheck.checked) {
    consentBox?.classList.add("error");
    consentErr?.classList.remove("hidden");
    return;
  }
  consentBox?.classList.remove("error");
  consentErr?.classList.add("hidden");

  if (intent === "create") {
    setAuthRoleMode("OWNER");
  }
  state.authIntent = intent;
  $("auth-error-box").classList.add("hidden");
  $("unauthorized-domain-box").classList.add("hidden");
  setAuthButtonsBusy(true, intent);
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
    setAuthButtonsBusy(false, intent);
  }
}

async function handleSignOut() {
  closePosWizard();
  await stopPosCameraScanner();
  await stopCameraBarcodeScanner();
  clearSubscriptions();
  state.ownedShops = [];
  state.activeShop = null;
  state.activeStaffMember = null;
  state.sessionRole = "OWNER";
  state.subscription = null;
  state.subscriptionRequests = [];
  state.staffInvites = [];
  state.posCart = [];
  state.posCustomerId = "";
  state.posDiscountInr = 0;
  state.posCashReceived = "";
  state.posLastScannedInfo = null;
  state.posCompletedReceipt = null;
  state.posStep = 1;
  state.barcodeQueue.clear();
  await signOut(auth);
  showScreen("auth");
}

function openStaffActivationScreen(user) {
  $("staff-act-error-box")?.classList.add("hidden");
  const emailEl = $("staff-act-email");
  if (emailEl) emailEl.textContent = user?.email || user?.uid || "";
  const input = $("staff-invite-code-input");
  if (input) input.value = "";
  showScreen("staff-activation");
  setTimeout(() => input?.focus(), 60);
}

async function launchStaffSession(user, memberDoc) {
  const shopSnap = await getDoc(doc(db, "shops", memberDoc.shopId));
  if (!shopSnap.exists()) {
    $("blocked-title").textContent = "Shop Not Found";
    $("blocked-message").textContent =
      "The shop linked to your staff account could not be found. Please contact your Shop Owner.";
    showScreen("blocked");
    return;
  }
  const shopDoc = { id: shopSnap.id, ...shopSnap.data() };
  state.sessionRole = "STAFF";
  state.activeStaffMember = memberDoc;
  state.ownedShops = [shopDoc];
  state.posCart = [];
  state.posCustomerId = "";
  state.posDiscountInr = 0;
  state.activeTab = "pos";
  populateHeaderProfile(user, getStaffName(memberDoc));
  applyRoleUiVisibility();
  showScreen("dashboard");
  attachStaffListeners(shopDoc, memberDoc);
  switchTab("pos");
}

async function handleStaffActivationSubmit(e) {
  e.preventDefault();
  const user = state.user;
  if (!user) return;

  const errBox = $("staff-act-error-box");
  const showErr = (msg) => {
    if (errBox) {
      errBox.textContent = msg;
      errBox.classList.remove("hidden");
    }
  };
  errBox?.classList.add("hidden");

  const code = String($("staff-invite-code-input")?.value || "").trim().toUpperCase();
  if (code.length < 6 || code.length > 24) {
    showErr("Please enter the valid Staff Invite Code shared by your Shop Owner (6–24 characters).");
    return;
  }

  const userEmail = String(user.email || "").trim().toLowerCase();
  if (!userEmail) {
    showErr("Your Google account does not have a verified email address.");
    return;
  }

  const submitBtn = $("staff-activate-submit-btn");
  const submitLbl = $("staff-activate-submit-label");
  if (submitBtn) submitBtn.disabled = true;
  if (submitLbl) submitLbl.textContent = "Verifying Invite Code...";

  try {
    let inviteSnap;
    try {
      inviteSnap = await getDoc(doc(db, "staffInvites", code));
    } catch (permErr) {
      if (permErr?.code === "permission-denied") {
        showErr(
          `Access denied for code "${code}". Make sure the code is spelled correctly and matches your Google email (${userEmail}).`
        );
        return;
      }
      throw permErr;
    }

    if (!inviteSnap.exists()) {
      showErr(`Invite code "${code}" was not found. Please check with your Shop Owner.`);
      return;
    }

    const invite = inviteSnap.data();
    const inviteStatus = String(invite.status || "").toUpperCase();
    if (inviteStatus !== "PENDING") {
      showErr(`This invite code is already ${inviteStatus.toLowerCase()}. Ask your Shop Owner for a new invite code.`);
      return;
    }
    const inviteEmail = String(invite.staffEmail || "").trim().toLowerCase();
    if (inviteEmail !== userEmail) {
      showErr(`This invite was issued for ${inviteEmail}, but you are signed in as ${userEmail}.`);
      return;
    }

    const shopId = String(invite.shopId || "").trim();
    const ownerUid = String(invite.ownerUid || "").trim();
    const memberId = `${shopId}_${user.uid}`;
    const staffName = String(invite.staffName || user.displayName || "Counter Staff").trim().slice(0, 80);
    const rawMobile = String(invite.staffMobile || "0000000000").trim();
    const staffMobile = rawMobile.length >= 8 ? rawMobile.slice(0, 20) : "0000000000";

    const memberPayload = {
      shopId,
      ownerUid,
      memberUids: [ownerUid, user.uid],
      staffUid: user.uid,
      staffCode: String(invite.staffCode || `STF-${randomDigits(4)}`).slice(0, 32),
      inviteCode: invite.inviteCode,
      staffName,
      staffMobile,
      staffEmail: inviteEmail.slice(0, 160),
      role: "STAFF",
      canSell: true,
      canApplyDiscount: true,
      canManageStock: false,
      canViewReports: false,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (invite.photoBase64) {
      memberPayload.photoBase64 = invite.photoBase64;
    }

    await setDoc(doc(db, "shopMembers", memberId), memberPayload);
    await updateDoc(doc(db, "staffInvites", invite.inviteCode), {
      status: "ACCEPTED",
      acceptedUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    showToast(`Welcome ${staffName}! Counter POS activated for ${invite.shopName || "your shop"}.`);
    await launchStaffSession(user, { id: memberId, ...memberPayload });
  } catch (err) {
    console.error("Staff activation failed:", err);
    showErr(err?.message || "Could not activate invite code. Please check with your Shop Owner.");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
    if (submitLbl) submitLbl.textContent = "Activate Staff Counter";
  }
}

// Handle redirect sign-in results gracefully
getRedirectResult(auth).catch((err) => {
  if (err && err.code) showAuthError(err.message || "Redirect sign-in failed.", err.code);
});

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  setAuthButtonsBusy(false);

  if (!user) {
    await stopPosCameraScanner();
    clearSubscriptions();
    showScreen("auth");
    return;
  }

  try {
    // 1. Check existing Staff memberships for this user
    let staffDocs = [];
    try {
      const staffSnap = await getDocs(
        query(collection(db, "shopMembers"), where("staffUid", "==", user.uid))
      );
      staffDocs = staffSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((m) => String(m.role || "STAFF").toUpperCase() !== "OWNER");
      staffDocs.sort((a, b) => {
        const activeDiff = (isStaffActive(b) ? 1 : 0) - (isStaffActive(a) ? 1 : 0);
        if (activeDiff !== 0) return activeDiff;
        return toMillis(b.updatedAt || b.createdAt) - toMillis(a.updatedAt || a.createdAt);
      });
    } catch {
      staffDocs = [];
    }

    // 2. If user explicitly chose Counter Staff login
    if (state.authRole === "STAFF") {
      if (staffDocs.length > 0) {
        await launchStaffSession(user, staffDocs[0]);
        return;
      }
      openStaffActivationScreen(user);
      return;
    }

    // 3. Shop Owner login path: query owned shops
    const memberShopsQuery = query(
      collection(db, "shops"),
      where("memberUids", "array-contains", user.uid)
    );
    const snap = await getDocs(memberShopsQuery);
    const allMemberShops = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const ownedShops = allMemberShops.filter((s) => s.ownerUid === user.uid);

    if (ownedShops.length === 0) {
      // Auto-route registered Staff accounts straight into Staff POS mode seamlessly
      if (staffDocs.length > 0 && state.authIntent !== "create") {
        showToast("Signed in to Counter Staff POS portal.");
        await launchStaffSession(user, staffDocs[0]);
        return;
      }

      if (staffDocs.length > 0 && state.authIntent === "create") {
        $("blocked-title").textContent = "Registered Staff Account";
        $("blocked-message").textContent =
          (user.email || "This account") +
          " is already linked as a Counter Staff account. Switch to Counter Staff Login to bill, or sign in with a separate Google account to create a new shop.";
        showScreen("blocked");
        return;
      }

      // First-time Shop Owner with no shop yet -> Show Create New Shop onboarding
      openCreateShopOnboarding(user);
      return;
    }

    if (state.authIntent === "create") {
      showToast("Welcome back! Opening your existing shop dashboard.");
    }
    state.authIntent = "login";
    state.sessionRole = "OWNER";
    state.activeStaffMember = null;
    state.ownedShops = ownedShops;
    state.posCart = [];
    state.posCustomerId = "";
    state.posDiscountInr = 0;
    const urlShopId = getRequestedShopIdFromUrl();
    const matched = ownedShops.find((s) => (s.shopId || s.id) === urlShopId) || ownedShops[0];
    populateHeaderProfile(user);
    populateShopSelector(ownedShops, matched.shopId || matched.id);
    applyRoleUiVisibility();
    showScreen("dashboard");
    attachShopListeners(matched);
    switchTab("dashboard");
  } catch (err) {
    console.error("Failed to load shop session:", err);
    $("blocked-title").textContent = "Could Not Load Shop Data";
    $("blocked-message").textContent = err?.message || "Permission denied or network error.";
    showScreen("blocked");
  }
});

function openCreateShopOnboarding(user) {
  $("create-shop-error-box").classList.add("hidden");
  $("onboard-google-email").textContent = user.email || user.uid;
  const ownerInput = $("onboard-owner-name");
  if (ownerInput && !ownerInput.value.trim()) {
    ownerInput.value = (user.displayName || "").trim();
  }
  showScreen("create-shop");
}

async function handleCreateNewShop(e) {
  e.preventDefault();
  const user = state.user;
  if (!user) return;

  const errBox = $("create-shop-error-box");
  const showErr = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove("hidden");
  };
  errBox.classList.add("hidden");

  const shopName = ($("onboard-shop-name").value || "").trim();
  const ownerName = ($("onboard-owner-name").value || "").trim();
  const mobileNumber = ($("onboard-mobile").value || "").trim();
  const shopType = ($("onboard-shop-type").value || "Garments & Clothing").trim();
  const address = ($("onboard-address").value || "").trim();
  const gstin = ($("onboard-gstin").value || "").trim().toUpperCase();

  if (shopName.length < 2 || shopName.length > 100) {
    showErr("Please enter a valid Shop Name (2 to 100 characters).");
    return;
  }
  if (ownerName.length < 2 || ownerName.length > 80) {
    showErr("Please enter the Owner Name.");
    return;
  }
  const digitsCount = mobileNumber.replace(/\D/g, "").length;
  if (mobileNumber.length < 8 || mobileNumber.length > 20 || digitsCount < 8) {
    showErr("Please enter a valid Mobile Number (at least 8 digits).");
    return;
  }
  if (gstin && gstin.length > 20) {
    showErr("GSTIN must be 20 characters or fewer.");
    return;
  }

  const submitBtn = $("create-shop-submit-btn");
  const submitLbl = $("create-shop-submit-label");
  submitBtn.disabled = true;
  submitLbl.textContent = "Creating your shop...";

  try {
    const uid = user.uid;
    const shopId = `shop_${uid.slice(0, 10)}_${randomAlphaNum(8).toLowerCase()}`;

    // Read live billing config + check if user already used trial
    let trialDays = 7;
    let planPriceInr = 299;
    let liveAppCfg = state.appConfig || null;
    try {
      const cfgSnap = await getDoc(doc(db, "appConfig", APP_CONFIG_DOC_ID));
      if (cfgSnap.exists()) {
        const cfg = cfgSnap.data();
        liveAppCfg = cfg;
        state.appConfig = cfg;
        if (Number.isFinite(Number(cfg.trialDays))) trialDays = Math.max(0, Math.min(365, Math.round(Number(cfg.trialDays))));
        if (Number.isFinite(Number(cfg.planPriceInr)) && Number(cfg.planPriceInr) >= 1) {
          planPriceInr = Math.round(Number(cfg.planPriceInr));
        }
      }
    } catch {
      // fallback defaults
    }

    let existingUserExists = false;
    let alreadyUsedTrial = false;
    try {
      const userSnap = await getDoc(doc(db, "users", uid));
      if (userSnap.exists()) {
        existingUserExists = true;
        alreadyUsedTrial = userSnap.data()?.trialUsed === true;
      }
    } catch {
      // ignore
    }

    const now = Date.now();
    const trialDuration = alreadyUsedTrial ? 0 : trialDays * 86400000;

    const shopPayload = {
      shopId,
      ownerUid: uid,
      memberUids: [uid],
      shopName,
      ownerName,
      mobileNumber,
      address,
      shopType,
      staffEnabled: false,
      allowOutOfStockOverride: false,
      maxCashierDiscountPct: 15,
      lowStockDefaultThreshold: 5,
      scannerIncrementMode: "INCREMENT_QTY",
      nextInvoiceSeq: 1001,
      nextSkuSeq: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (gstin) shopPayload.gstin = gstin;

    // 1. Create Shop document
    await setDoc(doc(db, "shops", shopId), shopPayload);

    // 2. Create Subscription document
    await setDoc(doc(db, "subscriptions", shopId), {
      shopId,
      ownerUid: uid,
      memberUids: [uid],
      status: trialDuration > 0 ? "TRIAL_ACTIVE" : "TRIAL_EXPIRED",
      planPriceInr,
      planDays: 30,
      trialStartMillis: now,
      trialExpiryMillis: now + trialDuration,
      paidStartMillis: 0,
      paidExpiryMillis: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3. Create or update User Account document
    if (existingUserExists) {
      await updateDoc(doc(db, "users", uid), {
        ownerName,
        mobileNumber,
        activeShopId: shopId,
        trialUsed: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, "users", uid), {
        uid,
        ownerName,
        mobileNumber,
        email: String(user.email || "").trim().toLowerCase(),
        activeShopId: shopId,
        trialUsed: true,
        phoneVerified: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const createdShop = { id: shopId, ...shopPayload };
    state.ownedShops = [createdShop];
    state.authIntent = "login";
    state.sessionRole = "OWNER";
    state.activeStaffMember = null;
    populateHeaderProfile(user);
    populateShopSelector(state.ownedShops, shopId);
    applyRoleUiVisibility();
    showScreen("dashboard");
    attachShopListeners(createdShop);
    switchTab("dashboard");
    showToast(`Shop "${shopName}" created! Welcome to My Merchant.`);

    // Fire non-blocking live alert to Admin Gmail / Webhook relay
    dispatchShopWebAlert(
      "NEW_SHOP_REGISTERED",
      {
        shopName,
        ownerName,
        mobileNumber,
        email: String(user.email || "").trim().toLowerCase(),
        shopType,
        address,
        accountType: "Shop Web (Chrome)",
        trialDays: alreadyUsedTrial ? 0 : trialDays,
      },
      liveAppCfg
    );
  } catch (err) {
    console.error("Create shop failed:", err);
    showErr(err?.message || "Could not create shop. Please try again.");
  } finally {
    submitBtn.disabled = false;
    submitLbl.textContent = "Create My Shop & Open Dashboard";
  }
}

function populateHeaderProfile(user, nameOverride = "") {
  const displayName =
    String(nameOverride || "").trim() ||
    user.displayName ||
    (user.email ? user.email.split("@")[0] : "Owner");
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
// REAL-TIME FIRESTORE LISTENERS (Persistent Cache + Lazy Tab Loading)
// ============================================================================
function watchShopCollection(colName, targetKey, sortField = "createdAt") {
  if (!state.activeShop || !state.user) return;
  const shopId = state.activeShop.shopId || state.activeShop.id;
  const uid = state.user.uid;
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
}

function ensureLazyListener(key) {
  if (!state.activeShop || !state.user) return;
  if (state.lazyListenersAttached.has(key)) return;
  state.lazyListenersAttached.add(key);

  const shopId = state.activeShop.shopId || state.activeShop.id;
  const uid = state.user.uid;

  switch (key) {
    case "purchases":
      watchShopCollection("purchases", "purchases", "createdAt");
      break;
    case "customers":
      watchShopCollection("customers", "customers", "createdAt");
      break;
    case "suppliers":
      watchShopCollection("suppliers", "suppliers", "createdAt");
      break;
    case "expenses":
      watchShopCollection("expenses", "expenses", "createdAt");
      break;
    case "subscriptionRequests": {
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
            if (state.lockMode === "OWNER_SUB") renderAccessLockScreen();
            else if (state.activeTab === "subscription") renderSubscriptionTab();
          },
          () => {}
        )
      );
      break;
    }
    case "staffInvites": {
      const invitesQ = query(
        collection(db, "staffInvites"),
        where("shopId", "==", shopId),
        where("ownerUid", "==", uid)
      );
      state.unsubs.push(
        onSnapshot(
          invitesQ,
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
            state.staffInvites = list;
            if (state.activeTab === "staff") renderStaffTab();
          },
          () => {}
        )
      );
      break;
    }
  }
}

function ensureListenersForTab(tabName) {
  if (state.sessionRole === "STAFF") return;
  switch (tabName) {
    case "pos":
      ensureLazyListener("customers");
      break;
    case "purchase":
      ensureLazyListener("purchases");
      ensureLazyListener("suppliers");
      break;
    case "customers":
      ensureLazyListener("customers");
      break;
    case "suppliers":
      ensureLazyListener("suppliers");
      break;
    case "reports":
      ensureLazyListener("purchases");
      ensureLazyListener("expenses");
      break;
    case "staff":
      ensureLazyListener("staffInvites");
      break;
    case "subscription":
      ensureLazyListener("subscriptionRequests");
      break;
  }
}

function startLockExpiryClock() {
  if (state.lockClockTimer) clearInterval(state.lockClockTimer);
  state.lockClockTimer = setInterval(() => {
    if (state.user && state.activeShop) {
      evaluateLiveAccessGate();
    }
  }, 60000);
}

function attachLiveGlobalGateListeners(shopId) {
  // Real-time AppConfig listener (Admin Maintenance Mode, UPI QR, Plan Prices)
  state.unsubs.push(
    onSnapshot(
      doc(db, "appConfig", APP_CONFIG_DOC_ID),
      (snap) => {
        state.appConfig = snap.exists() ? snap.data() : null;
        evaluateLiveAccessGate();
        if (state.lockMode === "MAINTENANCE" || state.lockMode === "OWNER_SUB") {
          renderAccessLockScreen();
        } else if (state.activeTab === "subscription") {
          renderSubscriptionTab();
        }
      },
      (err) => console.warn("AppConfig listener error:", err?.message)
    )
  );

  // Real-time Subscription listener (Admin Suspend / Activate / Expiry Sync)
  state.unsubs.push(
    onSnapshot(
      doc(db, "subscriptions", shopId),
      (snap) => {
        state.subscription = snap.exists() ? { id: snap.id, ...snap.data() } : null;
        evaluateLiveAccessGate();
        if (state.lockMode === "OWNER_SUB" || state.lockMode === "STAFF_SHOP_PAUSED") {
          renderAccessLockScreen();
        } else if (state.activeTab === "subscription") {
          renderSubscriptionTab();
        }
      },
      (err) => console.warn("Subscription listener error:", err?.message)
    )
  );

  startLockExpiryClock();
}

function attachShopListeners(shopDoc) {
  clearSubscriptions();
  state.lazyListenersAttached.clear();
  const shopId = shopDoc.shopId || shopDoc.id;
  state.activeShop = shopDoc;
  state.subscription = null;

  // Live Shop doc
  state.unsubs.push(
    onSnapshot(doc(db, "shops", shopId), (snap) => {
      if (snap.exists()) {
        state.activeShop = { id: snap.id, ...snap.data() };
        evaluateLiveAccessGate();
        renderActiveView();
      }
    })
  );

  attachLiveGlobalGateListeners(shopId);

  // Core collections required on initial Dashboard / POS / Inventory / Sales view
  watchShopCollection("sales", "sales", "createdAt");
  watchShopCollection("saleItems", "saleItems", null);
  watchShopCollection("products", "products", "createdAt");
  watchShopCollection("productVariants", "variants", null);
  watchShopCollection("shopMembers", "staffMembers", "createdAt");

  // If user is already on a secondary tab (e.g. after switching shop), attach its lazy listeners now
  ensureListenersForTab(state.activeTab);
}

function attachStaffListeners(shopDoc, memberDoc) {
  clearSubscriptions();
  state.lazyListenersAttached.clear();
  const shopId = shopDoc.shopId || shopDoc.id;
  const uid = state.user.uid;
  state.activeShop = shopDoc;
  state.activeStaffMember = memberDoc;
  state.subscription = null;
  state.sales = [];
  state.saleItems = [];
  state.products = [];
  state.variants = [];
  state.customers = [];

  // Live Shop doc (watches staffEnabled, UPI QR, GST settings, nextInvoiceSeq)
  state.unsubs.push(
    onSnapshot(
      doc(db, "shops", shopId),
      (snap) => {
        if (snap.exists()) {
          state.activeShop = { id: snap.id, ...snap.data() };
          evaluateLiveAccessGate();
          renderActiveView();
        }
      },
      (err) => console.warn("Staff shop listener error:", err?.message)
    )
  );

  // Live Staff Member doc (watches Owner deactivating this staff member in real time)
  state.unsubs.push(
    onSnapshot(
      doc(db, "shopMembers", memberDoc.id),
      (snap) => {
        if (!snap.exists()) {
          state.activeStaffMember = { ...memberDoc, active: false };
        } else {
          state.activeStaffMember = { id: snap.id, ...snap.data() };
        }
        evaluateLiveAccessGate();
        if (state.activeTab === "staff-profile") renderStaffProfileTab();
      },
      (err) => console.warn("Staff member listener error:", err?.message)
    )
  );

  attachLiveGlobalGateListeners(shopId);

  // Staff-scoped live queries (100% aligned with zero-trust firestore.rules)
  const watchStaffQuery = (q, targetKey, sortField = "createdAt") => {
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
        (err) => console.warn(`Staff listener error (${targetKey}):`, err?.message)
      )
    );
  };

  watchStaffQuery(query(collection(db, "products"), where("shopId", "==", shopId)), "products", "createdAt");
  watchStaffQuery(query(collection(db, "productVariants"), where("shopId", "==", shopId)), "variants", null);
  watchStaffQuery(query(collection(db, "customers"), where("shopId", "==", shopId)), "customers", "createdAt");
  watchStaffQuery(
    query(collection(db, "sales"), where("shopId", "==", shopId), where("staffUserId", "==", uid)),
    "sales",
    "createdAt"
  );
  watchStaffQuery(
    query(collection(db, "saleItems"), where("shopId", "==", shopId), where("staffUserId", "==", uid)),
    "saleItems",
    null
  );
}

// ============================================================================
// REAL-TIME ADMIN LOCK / MAINTENANCE / SUSPENDED GATE ENGINE
// ============================================================================
function isSubscriptionOperational(sub, now = Date.now()) {
  if (!sub) return true;
  const status = String(sub.status || "").toUpperCase();
  if (status === "SUSPENDED") return false;
  const paidExp = Number(sub.paidExpiryMillis) || 0;
  const trialExp = Number(sub.trialExpiryMillis) || 0;
  return paidExp > now || trialExp > now;
}

function evaluateLiveAccessGate() {
  if (!state.user || !state.activeShop) return;
  const now = Date.now();
  const isStaff = state.sessionRole === "STAFF";
  let nextLock = null;

  if (state.appConfig?.maintenanceMode === true) {
    nextLock = "MAINTENANCE";
  } else if (isStaff && (!isStaffActive(state.activeStaffMember) || state.activeShop?.staffEnabled === false)) {
    nextLock = "STAFF_REVOKED";
  } else if (state.subscription && !isSubscriptionOperational(state.subscription, now)) {
    nextLock = isStaff ? "STAFF_SHOP_PAUSED" : "OWNER_SUB";
  }

  if (nextLock) {
    const changed = state.lockMode !== nextLock;
    state.lockMode = nextLock;
    if (changed) {
      state.lockShowRenewal = false;
      closePosWizard();
      stopPosCameraScanner();
      stopCameraBarcodeScanner();
    }
    if (nextLock === "OWNER_SUB") {
      ensureLazyListener("subscriptionRequests");
    }
    renderAccessLockScreen();
    showScreen("lock");
  } else if (state.lockMode !== null) {
    state.lockMode = null;
    state.lockShowRenewal = false;
    showScreen("dashboard");
    renderActiveView();
    showToast("Shop access is active again! Welcome back.");
  }
}

function renderAccessLockScreen() {
  const body = $("lock-gate-body");
  const card = $("access-lock-card");
  if (!body || !card) return;

  const mode = state.lockMode;
  const shop = state.activeShop || {};
  const sub = state.subscription || {};
  const cfg = state.appConfig || {};
  const showRenewal = mode === "OWNER_SUB" && state.lockShowRenewal;
  card.classList.toggle("lock-wide", showRenewal);

  const supportFooterHtml = `
    <div class="lock-secondary-actions" style="margin-top:12px;">
      <a href="mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`My Merchant Support — ${shop.shopName || "Shop"}`)}" class="btn-outline" style="text-decoration:none;display:inline-flex;align-items:center;gap:6px;">Email Support</a>
      <a href="https://instagram.com/sarfu.tech" target="_blank" rel="noopener noreferrer" class="btn-outline" style="text-decoration:none;display:inline-flex;align-items:center;gap:6px;">Instagram @sarfu.tech</a>
    </div>
    <button type="button" id="lock-signout-btn" class="btn-outline" style="width:100%;margin-top:10px;color:var(--danger-text);border-color:var(--danger-border);">Sign Out</button>
    <div class="auth-powered-footer" style="margin-top:14px;">
      <span>Powered By <strong>Sarfu Tech</strong> &bull; Updates automatically when restored</span>
    </div>
  `;

  if (mode === "MAINTENANCE") {
    const msg = String(
      cfg.maintenanceMessage ||
        "My Merchant is currently undergoing scheduled maintenance. Your shop data is completely safe — access will resume automatically once complete."
    ).trim();
    body.innerHTML = `
      <div class="lock-icon-circle lock-maint">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path>
        </svg>
      </div>
      <div class="lock-status-badge maint">Maintenance Mode Active</div>
      <h2 class="auth-title" style="font-size:1.45rem;">We'll Be Right Back</h2>
      <div class="lock-shop-pill">${escapeHtml(shop.shopName || "My Merchant Shop")}</div>
      <div class="lock-message-box">${escapeHtml(msg)}</div>
      ${supportFooterHtml}
    `;
    $("lock-signout-btn")?.addEventListener("click", handleSignOut);
    return;
  }

  if (mode === "STAFF_REVOKED") {
    const staffOff = state.activeShop?.staffEnabled === false;
    body.innerHTML = `
      <div class="lock-icon-circle lock-warn">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      </div>
      <div class="lock-status-badge warning">Counter Access Paused</div>
      <h2 class="auth-title" style="font-size:1.45rem;">Staff Access Deactivated</h2>
      <div class="lock-shop-pill">${escapeHtml(shop.shopName || "Shop")}</div>
      <div class="lock-message-box">
        ${
          staffOff
            ? "Your Shop Owner has temporarily turned off multi-staff counter access for this shop. This screen will unlock automatically when re-enabled."
            : "Your Shop Owner has paused your Counter Staff account. Please contact your Shop Owner to restore billing access."
        }
      </div>
      <button type="button" id="lock-signout-btn" class="btn-google-signin" style="margin-top:8px;">Sign Out &amp; Switch Account</button>
      <div class="auth-powered-footer" style="margin-top:14px;">
        <span>Powered By <strong>Sarfu Tech</strong></span>
      </div>
    `;
    $("lock-signout-btn")?.addEventListener("click", handleSignOut);
    return;
  }

  if (mode === "STAFF_SHOP_PAUSED") {
    body.innerHTML = `
      <div class="lock-icon-circle">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
      </div>
      <div class="lock-status-badge danger">Shop Access Paused</div>
      <h2 class="auth-title" style="font-size:1.45rem;">POS Counter Temporarily Locked</h2>
      <div class="lock-shop-pill">${escapeHtml(shop.shopName || "Shop")}</div>
      <div class="lock-message-box">
        This shop's My Merchant subscription is currently paused or expired. Please contact your Shop Owner (${escapeHtml(shop.ownerName || "Owner")}) to renew or reactivate the shop — your counter will unlock automatically.
      </div>
      <button type="button" id="lock-signout-btn" class="btn-google-signin" style="margin-top:8px;">Sign Out</button>
      <div class="auth-powered-footer" style="margin-top:14px;">
        <span>Powered By <strong>Sarfu Tech</strong></span>
      </div>
    `;
    $("lock-signout-btn")?.addEventListener("click", handleSignOut);
    return;
  }

  // OWNER_SUB: Suspended / Trial Expired / Paid Plan Expired / Payment Pending
  const rawStatus = String(sub.status || "EXPIRED").toUpperCase();
  const isSuspended = rawStatus === "SUSPENDED";
  const isPending = rawStatus === "PAYMENT_PENDING";
  const isTrialExp = rawStatus === "TRIAL_EXPIRED";
  const badgeCls = isSuspended ? "danger" : "warning";
  const badgeText = isSuspended
    ? "Account Suspended by Admin"
    : isPending
    ? "Payment Verification Pending"
    : isTrialExp
    ? "Free Trial Ended"
    : "Subscription Expired";
  const titleText = isSuspended
    ? "Shop Access Suspended"
    : isPending
    ? "Renewal Under Admin Review"
    : "Renew Plan to Unlock Shop Web & App";

  const lastExp = Math.max(Number(sub.paidExpiryMillis) || 0, Number(sub.trialExpiryMillis) || 0);
  const expText = lastExp > 0 ? `Last validity: ${formatDateShort(lastExp)}` : "";
  const msgText = isSuspended
    ? "Your shop account has been suspended from the My Merchant Admin Panel. Both your Android App and Shop Web Dashboard are locked until reactivated. Submit a renewal UTR below or contact Sarfu Tech support."
    : isPending
    ? "Your renewal payment is currently waiting for Admin approval. As soon as it is approved in Admin Panel, both Shop Web and your Android app will unlock automatically."
    : "Your shop's subscription validity has ended. Renew below via UPI QR and submit your UTR number — your Shop Web and Android app will unlock automatically once verified.";

  const pendingReq = state.subscriptionRequests.find(
    (r) => String(r.status || "").toUpperCase() === "PENDING"
  );

  body.innerHTML = `
    <div style="text-align:center;">
      <div class="lock-icon-circle ${isSuspended ? "" : "lock-warn"}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      </div>
      <div class="lock-status-badge ${badgeCls}">${escapeHtml(badgeText)}</div>
      <h2 class="auth-title" style="font-size:1.45rem;">${escapeHtml(titleText)}</h2>
      <div class="lock-shop-pill">
        <span>${escapeHtml(shop.shopName || "My Merchant Shop")}</span>
        ${expText ? `<span style="opacity:0.65">&bull; ${escapeHtml(expText)}</span>` : ""}
      </div>
    </div>

    <div class="lock-message-box">${escapeHtml(msgText)}</div>

    ${
      pendingReq
        ? `<div class="sub-pending-notice" style="text-align:left;margin-bottom:12px;">
            <strong>Pending UTR Under Review:</strong> <span class="mono">${escapeHtml(pendingReq.utrNumber || "")}</span> (${formatInr(pendingReq.amountInr)} &bull; ${escapeHtml(pendingReq.planLabel || "Renewal")}).
          </div>`
        : ""
    }

    <div class="lock-actions-stack">
      <button type="button" id="lock-toggle-renew-btn" class="btn-google-signin">
        ${showRenewal ? "Hide UPI Payment &amp; UTR Form" : "Renew Plan / Submit UTR Now"}
      </button>
    </div>

    ${
      showRenewal
        ? `<div id="lock-renewal-container" class="lock-renewal-section">${buildSubscriptionCheckoutMarkup("lock")}</div>`
        : ""
    }

    ${supportFooterHtml}
  `;

  $("lock-toggle-renew-btn")?.addEventListener("click", () => {
    state.lockShowRenewal = !state.lockShowRenewal;
    renderAccessLockScreen();
  });
  $("lock-signout-btn")?.addEventListener("click", handleSignOut);

  if (showRenewal) {
    bindSubscriptionCheckoutEvents($("lock-renewal-container"), "lock", () => renderAccessLockScreen());
  }
}

// ============================================================================
// NAVIGATION & GLOBAL CONTROLS
// ============================================================================
function switchTab(tabName) {
  const isStaff = state.sessionRole === "STAFF";
  const staffAllowedTabs = new Set(["pos", "sales", "staff-profile"]);
  const resolvedTab = isStaff && !staffAllowedTabs.has(tabName) ? "pos" : tabName;

  if (state.activeTab === "pos" && resolvedTab !== "pos") {
    stopPosCameraScanner();
  }

  state.activeTab = resolvedTab;
  ensureListenersForTab(resolvedTab);
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === resolvedTab);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${resolvedTab}`);
  });
  closeMobileSidebar();
  renderActiveView();
  if (resolvedTab === "pos") {
    setTimeout(() => $("pos-barcode-input")?.focus(), 80);
  }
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
    navBadge?.classList.remove("hidden");
    if (navBadge) navBadge.textContent = totalAlerts > 99 ? "99+" : String(totalAlerts);
    topDot?.classList.remove("hidden");
  } else {
    navBadge?.classList.add("hidden");
    topDot?.classList.add("hidden");
  }

  const posCount = state.posCart.reduce((acc, item) => acc + (Number(item.qty) || 0), 0);
  const posBadge = $("nav-pos-cart-badge");
  if (posBadge) {
    if (posCount > 0) {
      posBadge.textContent = posCount > 99 ? "99+" : String(posCount);
      posBadge.classList.remove("hidden");
    } else {
      posBadge.classList.add("hidden");
    }
  }
}

function renderActiveView() {
  if (state.lockMode) return;
  switch (state.activeTab) {
    case "dashboard": renderDashboard(); break;
    case "pos": renderPosTab(); break;
    case "sales": renderSalesTab(); break;
    case "products": renderProductsTab(); break;
    case "inventory": renderInventoryTab(); break;
    case "barcodes": renderBarcodePrintTab(); break;
    case "purchase": renderPurchaseTab(); break;
    case "staff": renderStaffTab(); break;
    case "customers": renderCustomersTab(); break;
    case "suppliers": renderSuppliersTab(); break;
    case "reports": renderReportsTab(); break;
    case "settings": renderSettingsTab(); break;
    case "subscription": renderSubscriptionTab(); break;
    case "staff-profile": renderStaffProfileTab(); break;
  }
  if (state.posWizardOpen) {
    renderPosWizard();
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

  const dark = isDarkTheme();
  const gridStroke = dark ? "#2C264A" : "#EDE8F8";
  const axisTickColor = dark ? "#9E97BE" : "#7D7896";
  const xLabelColor = dark ? "#B9B2D6" : "#6B6782";
  const xLabelActiveColor = dark ? "#C4B5FD" : "#6428D9";

  let gridLines = "";
  for (let i = 0; i <= yTicks; i++) {
    const val = Math.round((maxVal / yTicks) * i);
    const y = pad.top + innerH - (i / yTicks) * innerH;
    const label = val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : String(val);
    gridLines += `
      <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="${gridStroke}" stroke-dasharray="${i === 0 ? "0" : "4 4"}" stroke-width="1" />
      <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="${axisTickColor}" font-size="${isCompact ? 10.5 : 11}" font-weight="500">${label}</text>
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
      return `<text x="${tx.toFixed(1)}" y="${height - 8}" text-anchor="${anchor}" fill="${xLabelColor}" font-size="${isCompact ? 10.5 : 11.5}" font-weight="600" class="chart-x-label" data-idx="${idx}">${escapeHtml(p.label)}</text>`;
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
      lbl.setAttribute("fill", isSelected ? xLabelActiveColor : xLabelColor);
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

  const dark = isDarkTheme();
  const trackStroke = dark ? "#362E5C" : "#E8E1FA";
  const mainTextFill = dark ? "#F3F0FF" : "#14112B";
  const subTextFill = dark ? "#B9B2D6" : "#6B6782";

  $("payment-donut-wrap").innerHTML = `
    <svg viewBox="0 0 160 160" width="162" height="162" aria-label="Payment method split">
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="${trackStroke}" stroke-width="26" />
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
      <text x="80" y="77" text-anchor="middle" fill="${mainTextFill}" font-size="14" font-weight="800">${grand > 0 ? upiPct + "%" : "0%"}</text>
      <text x="80" y="94" text-anchor="middle" fill="${subTextFill}" font-size="10.5" font-weight="600">UPI Share</text>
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
    tbody.innerHTML = `<tr><td colspan="8" class="empty-cell">No stock items match this filter.</td></tr>`;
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
          <td><button type="button" class="btn-outline btn-xs" data-print-variant="${escapeHtml(v.id)}">Print</button></td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("[data-print-variant]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vid = btn.dataset.printVariant;
      const current = state.barcodeQueue.get(vid) || 0;
      state.barcodeQueue.set(vid, Math.max(1, current));
      switchTab("barcodes");
      showToast("Added to Barcode Print Studio");
    });
  });
}

// ============================================================================
// TAB 4B: BARCODE PRINT STUDIO (A4 SHEET + THERMAL LABEL ROLL)
// ============================================================================
const BARCODE_FORMAT_LABELS = {
  "a4-3x8": "A4 Sheet 3×8",
  "a4-4x10": "A4 Sheet 4×10",
  "thermal-50x25": "Thermal 50×25mm",
  "thermal-50x30": "Thermal 50×30mm",
  "thermal-50x38": "Thermal 50×38mm",
};

const THERMAL_PAGE_DIMENSIONS = {
  "thermal-50x25": { widthMm: 50, heightMm: 25 },
  "thermal-50x30": { widthMm: 50, heightMm: 30 },
  "thermal-50x38": { widthMm: 50, heightMm: 38 },
};

function getBarcodePrintOptions() {
  return {
    format: state.barcodeFormat,
    showShop: $("bc-opt-shop") ? $("bc-opt-shop").checked : true,
    showVariant: $("bc-opt-variant") ? $("bc-opt-variant").checked : true,
    showPrice: $("bc-opt-price") ? $("bc-opt-price").checked : true,
  };
}

function buildBarcodeLabelHtml(variant, opts) {
  const shopName = state.activeShop?.shopName || "MY MERCHANT";
  const prodName = variant.productName || "Product";
  const metaParts = [variant.size, variant.colour].filter((x) => x && x !== "—");
  const code = String(variant.barcode || variant.sku || "000000").trim();
  const svg = generateCode128Svg(code, {
    height: opts.format === "thermal-50x25" ? 36 : opts.format === "thermal-50x30" ? 42 : 44,
    quietZone: 10,
  });

  return `
    <div class="barcode-label-card">
      ${opts.showShop ? `<div class="bc-shop-title">${escapeHtml(shopName)}</div>` : ""}
      <div class="bc-prod-title">${escapeHtml(prodName)}</div>
      ${opts.showVariant && metaParts.length ? `<div class="bc-meta-line">${escapeHtml(metaParts.join(" • "))}</div>` : ""}
      <div class="bc-svg-box">${svg}</div>
      <div class="bc-code-text">${escapeHtml(code)}</div>
      ${opts.showPrice ? `<div class="bc-price-line">MRP ${formatInr(variant.sellingPrice)}</div>` : ""}
    </div>
  `;
}

function renderBarcodePrintTab() {
  const activeVariants = state.variants.filter(isVariantActive);
  const q = (state.barcodeSearch || state.searchQuery || "").toLowerCase();
  const filtered = activeVariants.filter((v) => {
    if (!q) return true;
    return (
      String(v.productName || "").toLowerCase().includes(q) ||
      String(v.barcode || "").toLowerCase().includes(q) ||
      String(v.sku || "").toLowerCase().includes(q) ||
      String(v.size || "").toLowerCase().includes(q) ||
      String(v.colour || "").toLowerCase().includes(q)
    );
  });

  // Drop stale variant IDs
  const activeIds = new Set(activeVariants.map((v) => v.id));
  for (const key of Array.from(state.barcodeQueue.keys())) {
    if (!activeIds.has(key) || (state.barcodeQueue.get(key) || 0) <= 0) {
      state.barcodeQueue.delete(key);
    }
  }

  const listEl = $("barcode-variant-list");
  if (!listEl) return;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-mini">No stock variants available. Add a product first to print barcodes.</div>`;
  } else {
    listEl.innerHTML = filtered
      .map((v) => {
        const copies = state.barcodeQueue.get(v.id) || 0;
        const code = v.barcode || v.sku || "—";
        const stockQty = Math.max(0, Number(v.quantity) || 0);
        return `
          <div class="barcode-variant-row ${copies > 0 ? "selected" : ""}">
            <div class="barcode-var-info">
              <div class="barcode-var-name">${escapeHtml(v.productName || "Item")}</div>
              <div class="barcode-var-sub">${escapeHtml([v.size, v.colour].filter(Boolean).join(" / "))} • <span class="mono">${escapeHtml(code)}</span> • Stock: ${stockQty}</div>
            </div>
            <div class="qty-stepper">
              <button type="button" class="qty-step-btn" data-bc-dec="${escapeHtml(v.id)}" aria-label="Decrease copies">&minus;</button>
              <span class="qty-step-val">${copies}</span>
              <button type="button" class="qty-step-btn" data-bc-inc="${escapeHtml(v.id)}" aria-label="Increase copies">+</button>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-bc-dec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.bcDec;
        const next = Math.max(0, (state.barcodeQueue.get(id) || 0) - 1);
        if (next === 0) state.barcodeQueue.delete(id);
        else state.barcodeQueue.set(id, next);
        renderBarcodePrintTab();
      });
    });

    listEl.querySelectorAll("[data-bc-inc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.bcInc;
        const next = Math.min(200, (state.barcodeQueue.get(id) || 0) + 1);
        state.barcodeQueue.set(id, next);
        renderBarcodePrintTab();
      });
    });
  }

  // Render Live Preview
  const opts = getBarcodePrintOptions();
  const variantMap = new Map(activeVariants.map((v) => [v.id, v]));
  const labels = [];
  let totalCopies = 0;

  for (const [vid, copies] of state.barcodeQueue.entries()) {
    const v = variantMap.get(vid);
    if (!v || copies <= 0) continue;
    totalCopies += copies;
    const singleHtml = buildBarcodeLabelHtml(v, opts);
    for (let i = 0; i < copies; i += 1) {
      labels.push(singleHtml);
    }
  }

  $("barcode-total-count").textContent = String(totalCopies);
  const badge = $("barcode-format-badge");
  if (badge) badge.textContent = BARCODE_FORMAT_LABELS[opts.format] || opts.format;

  const stage = $("barcode-preview-stage");
  if (labels.length === 0) {
    stage.innerHTML = `<div class="empty-mini">Use <strong>+</strong> on any product variant on the left (or click <strong>+1 Each</strong> / <strong>Match Stock</strong>) to preview printable barcodes.</div>`;
  } else {
    const previewCap = 60;
    const previewSlice = labels.slice(0, previewCap).join("");
    const extraNotice =
      labels.length > previewCap
        ? `<div class="empty-mini" style="padding:12px;">Showing first ${previewCap} of ${labels.length} labels in preview. All ${labels.length} labels will be included when printing.</div>`
        : "";
    stage.innerHTML = `<div class="barcode-sheet-grid format-${escapeHtml(opts.format)}">${previewSlice}</div>${extraNotice}`;
  }
}

function handlePrintBarcodes() {
  const activeVariants = state.variants.filter(isVariantActive);
  const variantMap = new Map(activeVariants.map((v) => [v.id, v]));
  const opts = getBarcodePrintOptions();
  const labels = [];

  for (const [vid, copies] of state.barcodeQueue.entries()) {
    const v = variantMap.get(vid);
    if (!v || copies <= 0) continue;
    const singleHtml = buildBarcodeLabelHtml(v, opts);
    for (let i = 0; i < copies; i += 1) {
      labels.push(singleHtml);
    }
  }

  if (labels.length === 0) {
    showToast("Select at least 1 barcode label to print.", true);
    return;
  }

  const printRoot = $("print-only-root");
  printRoot.innerHTML = `<div class="barcode-sheet-grid format-${escapeHtml(opts.format)}">${labels.join("")}</div>`;

  let dynamicStyle = document.getElementById("dynamic-print-page-style");
  if (!dynamicStyle) {
    dynamicStyle = document.createElement("style");
    dynamicStyle.id = "dynamic-print-page-style";
    document.head.appendChild(dynamicStyle);
  }

  const thermalDim = THERMAL_PAGE_DIMENSIONS[opts.format];
  if (thermalDim) {
    dynamicStyle.textContent = `@media print { @page { size: ${thermalDim.widthMm}mm ${thermalDim.heightMm}mm; margin: 0; } html, body { margin: 0 !important; padding: 0 !important; } }`;
  } else {
    dynamicStyle.textContent = `@media print { @page { size: A4 portrait; margin: 6mm; } }`;
  }

  const cleanup = () => {
    if (dynamicStyle) dynamicStyle.textContent = "";
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);

  setTimeout(() => {
    window.print();
  }, 60);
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

  renderStaffInvites();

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
      : `No staff members joined yet. Click “+ Add New Staff” above to generate an invite code.`;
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

function buildStaffInviteShareText(inv) {
  const shopName = inv.shopName || state.activeShop?.shopName || "My Merchant Shop";
  return `You are invited to join ${shopName} on My Merchant app!\n\nStaff Name: ${inv.staffName}\nStaff ID: ${inv.staffCode}\nGoogle Email: ${inv.staffEmail}\nInvite Code: ${inv.inviteCode}\n\nOpen My Merchant Android app → Staff Login → Sign in with ${inv.staffEmail} and enter code ${inv.inviteCode}.`;
}

function renderStaffInvites() {
  const section = $("staff-invites-section");
  const listEl = $("staff-invites-list");
  const countPill = $("pending-invites-count");
  if (!section || !listEl) return;

  const pending = state.staffInvites.filter((inv) => String(inv.status || "").toUpperCase() === "PENDING");
  if (pending.length === 0) {
    section.classList.add("hidden");
    listEl.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");
  if (countPill) countPill.textContent = `${pending.length} Pending`;

  listEl.innerHTML = pending
    .map(
      (inv) => `
      <div class="invite-row">
        <div class="invite-row-main">
          <div class="invite-row-title">${escapeHtml(inv.staffName || "Staff")} <span style="font-weight:600;color:var(--text-muted)">(${escapeHtml(inv.staffCode || "STAFF")})</span></div>
          <div class="invite-row-sub">${escapeHtml(inv.staffMobile || "—")} • ${escapeHtml(inv.staffEmail || "—")} • Sent ${formatDateShort(toMillis(inv.createdAt))}</div>
        </div>
        <div class="invite-row-actions">
          <span class="invite-code-chip">${escapeHtml(inv.inviteCode || inv.id)}</span>
          <button type="button" class="btn-outline btn-xs" data-copy-invite="${escapeHtml(inv.inviteCode || inv.id)}">Copy Code</button>
          <button type="button" class="btn-outline btn-xs" data-copy-invite-msg="${escapeHtml(inv.inviteCode || inv.id)}">Copy Msg</button>
          <button type="button" class="btn-danger-outline" data-revoke-invite="${escapeHtml(inv.inviteCode || inv.id)}">Revoke</button>
        </div>
      </div>
    `
    )
    .join("");

  listEl.querySelectorAll("[data-copy-invite]").forEach((btn) => {
    btn.addEventListener("click", () => copyTextToClipboard(btn.dataset.copyInvite, "Invite code copied!"));
  });

  listEl.querySelectorAll("[data-copy-invite-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inv = pending.find((x) => (x.inviteCode || x.id) === btn.dataset.copyInviteMsg);
      if (inv) copyTextToClipboard(buildStaffInviteShareText(inv), "Share message copied!");
    });
  });

  listEl.querySelectorAll("[data-revoke-invite]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.dataset.revokeInvite;
      btn.disabled = true;
      try {
        await updateDoc(doc(db, "staffInvites", code), {
          status: "REVOKED",
          updatedAt: serverTimestamp(),
        });
        showToast(`Invite ${code} revoked`);
      } catch (err) {
        btn.disabled = false;
        showToast(err?.message || "Could not revoke invite", true);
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
const WEB_SHOP_TYPES = [
  "Garments & Clothing",
  "Footwear Store",
  "General / Kirana Store",
  "Electronics & Mobile",
  "Cosmetics & Beauty",
  "Pharmacy / Medical",
  "Jewellery & Accessories",
  "Hardware & Electricals",
  "Stationery & Books",
  "Cafe & Restaurant",
  "General Retail",
  "Other",
];

function getWebShopProfile(shopType) {
  const norm = String(shopType || "").trim().toLowerCase();
  if (norm.includes("footwear") || norm.includes("shoe")) {
    return {
      categories: ["Sneakers", "Sports Shoes", "Formal Shoes", "Sandals", "Slippers", "Loafers", "Heels & Flats", "Kids Footwear", "Other"],
      primaryLabel: "Colour",
      secondaryLabel: "Shoe Size",
      primaryPlaceholder: "Black",
      secondaryPlaceholder: "UK 8",
      namePlaceholder: "e.g. Running Mesh Sneakers",
      showGender: true,
      showFabric: false,
    };
  }
  if (norm.includes("kirana") || norm.includes("grocery") || norm.includes("supermarket")) {
    return {
      categories: ["Grocery & Staples", "Snacks & Biscuits", "Beverages", "Dairy & Bakery", "Personal Care", "Household & Cleaning", "Spices & Oil", "Packaged Food", "Other"],
      primaryLabel: "Flavour / Type",
      secondaryLabel: "Pack / Weight",
      primaryPlaceholder: "Regular",
      secondaryPlaceholder: "500g, 1kg, 1L",
      namePlaceholder: "e.g. Fortune Mustard Oil",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("electronic") || norm.includes("mobile")) {
    return {
      categories: ["Mobiles", "Chargers & Cables", "Earphones & Audio", "Covers & Glass", "Power Banks", "Smart Watches", "Appliances", "Computer Parts", "Other"],
      primaryLabel: "Colour / Model",
      secondaryLabel: "Storage / Spec",
      primaryPlaceholder: "Black",
      secondaryPlaceholder: "128GB, 1m, Standard",
      namePlaceholder: "e.g. 33W Type-C Fast Charger",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("cosmetic") || norm.includes("beauty")) {
    return {
      categories: ["Skincare", "Makeup", "Hair Care", "Perfumes & Deo", "Personal Hygiene", "Lipstick & Nails", "Gift Sets", "Other"],
      primaryLabel: "Shade / Variant",
      secondaryLabel: "Pack / Volume",
      primaryPlaceholder: "Classic",
      secondaryPlaceholder: "50ml, 100ml",
      namePlaceholder: "e.g. Vitamin C Face Serum",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("pharmacy") || norm.includes("medical") || norm.includes("chemist")) {
    return {
      categories: ["Tablets & Capsules", "Syrups & Drops", "OTC Wellness", "First Aid", "Baby Care", "Supplements", "Surgical & Devices", "Other"],
      primaryLabel: "Strength / Type",
      secondaryLabel: "Pack / Strip",
      primaryPlaceholder: "Standard",
      secondaryPlaceholder: "Strip 10, 100ml",
      namePlaceholder: "e.g. Paracetamol 500mg",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("jewel")) {
    return {
      categories: ["Necklaces", "Earrings", "Rings", "Bangles & Bracelets", "Chains", "Bridal Sets", "Watches", "Other"],
      primaryLabel: "Finish / Metal",
      secondaryLabel: "Unit / Size",
      primaryPlaceholder: "Gold Finish",
      secondaryPlaceholder: "1 Pc, Pair, Set",
      namePlaceholder: "e.g. Kundan Choker Set",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("hardware") || norm.includes("electrical")) {
    return {
      categories: ["Switches & Wires", "LED & Lighting", "Tools", "Plumbing", "Paints & Adhesives", "Fasteners & Locks", "Motors & Fans", "Other"],
      primaryLabel: "Grade / Finish",
      secondaryLabel: "Size / Unit",
      primaryPlaceholder: "Standard",
      secondaryPlaceholder: "1 Pc, 1m, 1kg",
      namePlaceholder: "e.g. 9W Cool White LED Bulb",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("stationery") || norm.includes("book")) {
    return {
      categories: ["Notebooks", "Pens & Pencils", "Art & Craft", "School Supplies", "Office Supplies", "Books", "Files & Folders", "Other"],
      primaryLabel: "Colour / Edition",
      secondaryLabel: "Pack / Size",
      primaryPlaceholder: "Standard",
      secondaryPlaceholder: "1 Pc, Pack of 5, A4",
      namePlaceholder: "e.g. Classmate Spiral Notebook",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("cafe") || norm.includes("restaurant") || norm.includes("food")) {
    return {
      categories: ["Snacks", "Fast Food", "Beverages", "Coffee & Tea", "Meals & Combos", "Bakery & Desserts", "Ice Cream", "Other"],
      primaryLabel: "Style / Flavour",
      secondaryLabel: "Portion",
      primaryPlaceholder: "Regular",
      secondaryPlaceholder: "Regular, Half, Full",
      namePlaceholder: "e.g. Cold Coffee / Veg Burger",
      showGender: false,
      showFabric: false,
    };
  }
  if (norm.includes("garment") || norm.includes("cloth") || norm.includes("fashion") || norm.includes("saree") || norm.includes("boutique")) {
    return {
      categories: ["Shirts", "T-Shirts", "Jeans", "Trousers", "Kurtis", "Sarees", "Dresses", "Kids Wear", "Jackets", "Other"],
      primaryLabel: "Colour",
      secondaryLabel: "Size",
      primaryPlaceholder: "Black, Blue",
      secondaryPlaceholder: "S, M, L, XL, Free",
      namePlaceholder: "e.g. Cotton Slim Fit Shirt",
      showGender: true,
      showFabric: true,
    };
  }
  return {
    categories: ["General Items", "Daily Needs", "Accessories", "Home & Kitchen", "Gifts & Toys", "Personal Care", "Other"],
    primaryLabel: "Type / Colour",
    secondaryLabel: "Pack / Size",
    primaryPlaceholder: "Standard",
    secondaryPlaceholder: "1 Pc, Small, Pack",
    namePlaceholder: "e.g. Stainless Steel Bottle",
    showGender: false,
    showFabric: false,
  };
}

function formatGstRateLabel(rate) {
  const n = Math.round((Number(rate) || 0) * 100) / 100;
  return Number.isInteger(n) ? String(n) : String(n).replace(/\.?0+$/, "");
}

function summarizeSaleGstSlabs(items) {
  const map = new Map();
  for (const item of items || []) {
    const rate = Math.round((Number(item.gstRate) || 0) * 100) / 100;
    const cgst = Number(item.cgstAmount) || 0;
    const sgst = Number(item.sgstAmount) || 0;
    if (rate <= 0 || (cgst <= 0 && sgst <= 0)) continue;
    const cur = map.get(rate) || { gstRate: rate, halfRate: rate / 2, taxableAmount: 0, cgstAmount: 0, sgstAmount: 0 };
    cur.taxableAmount += Number(item.taxableAmount) || 0;
    cur.cgstAmount += cgst;
    cur.sgstAmount += sgst;
    map.set(rate, cur);
  }
  return Array.from(map.values()).sort((a, b) => a.gstRate - b.gstRate);
}

function renderSettingsTab() {
  const shop = state.activeShop || {};
  const logoSrc = base64ToImgSrc(shop.logoBase64);
  const currentShopType = shop.shopType || "Garments & Clothing";
  const gstEnabled = shop.gstEnabled === true;
  const gstInclusive = shop.gstInclusive !== false;
  const defaultGstRate = Number(shop.defaultGstRate) || 0;
  const receiptPaperWidthMm = Number(shop.receiptPaperWidthMm) === 58 ? 58 : 80;

  const shopTypeOptions = WEB_SHOP_TYPES.map(
    (t) => `<option value="${escapeHtml(t)}" ${t.toLowerCase() === currentShopType.toLowerCase() ? "selected" : ""}>${escapeHtml(t)}</option>`
  ).join("");
  const gstSlabOptions = [0, 3, 5, 12, 18, 28]
    .map(
      (s) =>
        `<option value="${s}" ${Math.abs(defaultGstRate - s) < 0.01 ? "selected" : ""}>${
          s === 0 ? "0% (No GST)" : `${s}% (${formatGstRateLabel(s / 2)}% CGST + ${formatGstRateLabel(s / 2)}% SGST)`
        }</option>`
    )
    .join("");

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
          <div style="font-size:0.82rem;color:var(--text-secondary)">${escapeHtml(currentShopType)}</div>
        </div>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Owner Name</span><span class="kv-val">${escapeHtml(shop.ownerName || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Mobile Number</span><span class="kv-val mono">${escapeHtml(shop.mobileNumber || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Address</span><span class="kv-val">${escapeHtml(shop.address || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">GSTIN</span><span class="kv-val mono">${escapeHtml(shop.gstin || "Not Set")}</span></div>
        <div class="kv-row"><span class="kv-label">Platform &amp; Version</span><span class="kv-val">My Merchant v1.1 • Sarfu Tech</span></div>
      </div>
    </section>

    <section class="erp-card">
      <div class="card-header compact">
        <h2 class="card-title-upper">SHOP TYPE, GST &amp; MALL RECEIPT</h2>
      </div>
      <form id="settings-billing-form" class="erp-form" novalidate>
        <div class="form-field">
          <label for="settings-shop-type">Shop Type / Business Category</label>
          <select id="settings-shop-type">${shopTypeOptions}</select>
        </div>

        <label class="settings-toggle-row" for="settings-gst-enabled">
          <div>
            <strong style="display:block;font-size:0.86rem;">Enable GST Billing (CGST / SGST)</strong>
            <span style="font-size:0.76rem;color:var(--text-secondary);">Show rate-wise CGST &amp; SGST lines on bills &amp; thermal receipts</span>
          </div>
          <input type="checkbox" id="settings-gst-enabled" ${gstEnabled ? "checked" : ""} />
        </label>

        <div class="form-grid-2" id="settings-gst-fields-wrap" style="${gstEnabled ? "" : "opacity:0.55;"}">
          <div class="form-field">
            <label for="settings-gst-mode">GST Price Mode</label>
            <select id="settings-gst-mode" ${gstEnabled ? "" : "disabled"}>
              <option value="inclusive" ${gstInclusive ? "selected" : ""}>Tax Inclusive (MRP)</option>
              <option value="exclusive" ${!gstInclusive ? "selected" : ""}>Tax Exclusive (+ GST)</option>
            </select>
          </div>
          <div class="form-field">
            <label for="settings-default-gst">Default GST %</label>
            <select id="settings-default-gst" ${gstEnabled ? "" : "disabled"}>${gstSlabOptions}</select>
          </div>
        </div>

        <div class="form-field">
          <label for="settings-receipt-width">Mall Thermal Receipt Roll Width (Auto-Length)</label>
          <select id="settings-receipt-width">
            <option value="80" ${receiptPaperWidthMm === 80 ? "selected" : ""}>80mm — Standard Mall POS Roll</option>
            <option value="58" ${receiptPaperWidthMm === 58 ? "selected" : ""}>58mm — Mini Bluetooth Thermal Printer</option>
          </select>
        </div>

        <button type="submit" id="settings-save-billing-btn" class="btn-green" style="width:100%;">Save Billing &amp; Receipt Settings</button>
      </form>
    </section>

    <section class="erp-card danger-zone-card" style="grid-column: 1 / -1;">
      <div class="card-header compact">
        <h2 class="card-title-upper">LEGAL, PRIVACY &amp; ACCOUNT DELETION</h2>
      </div>
      <p class="page-sub" style="margin-top:0;">
        Review our Privacy Policy (DPDP Act 2023 &amp; GDPR aligned) and Terms &amp; Conditions, or permanently erase your My Merchant account and cloud records.
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="btn-outline legal-open-trigger" data-legal-doc="privacy">Read Privacy Policy</button>
        <button type="button" class="btn-outline legal-open-trigger" data-legal-doc="terms">Read Terms &amp; Conditions</button>
        <a href="./privacy.html" target="_blank" rel="noopener noreferrer" class="btn-outline btn-sm-link">Public Privacy URL</a>
      </div>

      <div class="danger-zone-banner">
        <div>
          <strong style="color:#DC2626;display:block;margin-bottom:3px;">Danger Zone — Delete Account &amp; All Shop Data</strong>
          <span style="font-size:0.82rem;color:var(--text-secondary);">
            Permanently erases your shop profile, inventory, barcodes, sales, customers, suppliers, expenses, staff invites, and user account.
          </span>
        </div>
        <button type="button" id="open-delete-account-modal-btn" class="btn-danger-outline">Delete My Account &amp; All Data</button>
      </div>
    </section>
  `;

  const gstCheckbox = $("settings-gst-enabled");
  const gstWrap = $("settings-gst-fields-wrap");
  const gstModeSel = $("settings-gst-mode");
  const gstRateSel = $("settings-default-gst");
  if (gstCheckbox) {
    gstCheckbox.addEventListener("change", () => {
      const on = gstCheckbox.checked;
      if (gstWrap) gstWrap.style.opacity = on ? "1" : "0.55";
      if (gstModeSel) gstModeSel.disabled = !on;
      if (gstRateSel) gstRateSel.disabled = !on;
    });
  }

  const billingForm = $("settings-billing-form");
  if (billingForm) {
    billingForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!state.activeShop) return;
      const btn = $("settings-save-billing-btn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Saving...";
      }
      try {
        const shopId = state.activeShop.shopId || state.activeShop.id;
        const nextShopType = $("settings-shop-type").value || "General Retail";
        const nextGstEnabled = Boolean($("settings-gst-enabled").checked);
        const nextGstInclusive = ($("settings-gst-mode").value || "inclusive") === "inclusive";
        const nextDefaultGst = Math.max(0, Math.min(28, Number($("settings-default-gst").value) || 0));
        const nextPaperWidth = Number($("settings-receipt-width").value) === 58 ? 58 : 80;
        await updateDoc(doc(db, "shops", shopId), {
          shopType: nextShopType,
          gstEnabled: nextGstEnabled,
          gstInclusive: nextGstInclusive,
          defaultGstRate: nextDefaultGst,
          receiptPaperWidthMm: nextPaperWidth,
          updatedAt: serverTimestamp(),
        });
        showToast("Shop type, GST & mall receipt settings saved and synced!");
      } catch (err) {
        console.error("Failed to save billing settings:", err);
        showToast(err?.message || "Could not update settings.", true);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Save Billing & Receipt Settings";
        }
      }
    });
  }

  $("settings-content-grid").querySelectorAll(".legal-open-trigger").forEach((btn) => {
    btn.addEventListener("click", () => openLegalModal(btn.dataset.legalDoc || "privacy"));
  });
  const delBtn = $("open-delete-account-modal-btn");
  if (delBtn) delBtn.addEventListener("click", openDeleteAccountModal);
}

// ============================================================================
// LIVE ADMIN WEBHOOK RELAY (Gmail Apps Script / Universal Alerts 24/7)
// ============================================================================
function formatIstTimestampNow() {
  try {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
    return `${formatted} IST`;
  } catch {
    return `${new Date().toLocaleString("en-IN")} IST`;
  }
}

async function dispatchShopWebAlert(eventName, details = {}, cfgOverride = null) {
  try {
    let cfg = cfgOverride || state.appConfig;
    if (!cfg || !cfg.telegramWebhookUrl) {
      const snap = await getDoc(doc(db, "appConfig", APP_CONFIG_DOC_ID));
      if (snap.exists()) {
        cfg = snap.data();
        state.appConfig = cfg;
      }
    }
    if (!cfg) return;

    const webhookUrl = String(cfg.telegramWebhookUrl || "").trim();
    if (!webhookUrl.startsWith("https://")) return;

    if (eventName === "NEW_SHOP_REGISTERED" && cfg.notifyOnNewAccount === false) return;
    if (eventName === "NEW_UTR_SUBMITTED" && cfg.notifyOnUtrSubmit === false) return;

    const payload = {
      event: eventName,
      projectName: "My Merchant",
      adminPanelUrl: String(cfg.adminPanelUrl || "").trim().slice(0, 500),
      timestampIst: formatIstTimestampNow(),
      ...details,
    };

    await fetch(webhookUrl, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn("Non-fatal Shop Web alert webhook dispatch failed:", err?.message || err);
  }
}

function getSubscriptionPlanOptions(cfg) {
  const mPrice = Math.max(1, Math.round(Number(cfg?.planPriceInr) || 299));
  const mDays = Math.max(1, Math.round(Number(cfg?.planDays) || 30));
  const hPrice = Math.max(1, Math.round(Number(cfg?.halfYearlyPriceInr) || 1699));
  const hDays = Math.max(1, Math.round(Number(cfg?.halfYearlyDays) || 180));
  const yPrice = Math.max(1, Math.round(Number(cfg?.yearlyPriceInr) || 2999));
  const yDays = Math.max(1, Math.round(Number(cfg?.yearlyDays) || 365));

  return [
    {
      type: "MONTHLY",
      title: "Monthly Plan",
      label: `Monthly — ${mDays} Days`,
      price: mPrice,
      days: mDays,
      tagline: `${mDays} Days • Full POS, Staff & Web Dashboard`,
      featured: false,
    },
    {
      type: "HALF_YEARLY",
      title: "Half Yearly Plan",
      label: `Half Yearly — ${hDays} Days`,
      price: hPrice,
      days: hDays,
      tagline: `${hDays} Days • Priority Support & Full Cloud Sync`,
      featured: false,
    },
    {
      type: "YEARLY",
      title: "Yearly Plan • Best Value",
      label: `Yearly — ${yDays} Days`,
      price: yPrice,
      days: yDays,
      tagline: `${yDays} Days • Maximum Annual Savings`,
      featured: true,
    },
  ];
}

async function copyTextWithFallback(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ============================================================================
// SHARED UPI RENEWAL CHECKOUT (Used by Subscription Tab + Owner Lock Gate)
// ============================================================================
function buildSubscriptionCheckoutMarkup(prefix = "sub") {
  const cfg = state.appConfig || {};
  const plans = getSubscriptionPlanOptions(cfg);
  const selectedPlan = plans.find((p) => p.type === state.subSelectedPlan) || plans[0];

  const upiId = String(cfg.ownerUpiId || "").trim();
  const upiName = String(cfg.ownerUpiName || "My Merchant • Sarfu Tech").trim();
  const qrSrc = base64ToImgSrc(cfg.ownerUpiQrBase64);
  const instructions = String(
    cfg.paymentInstructions ||
      cfg.instructions ||
      "Scan the QR code or copy the UPI ID above, pay the selected plan amount, then enter your 12-digit UTR number and attach your payment screenshot below."
  ).trim();

  const pendingReq = state.subscriptionRequests.find(
    (r) => String(r.status || "").toUpperCase() === "PENDING"
  );

  const planCardsHtml = plans
    .map((p) => {
      const isSelected = p.type === selectedPlan.type;
      return `
        <button
          type="button"
          class="plan-tier-card ${p.featured ? "featured" : ""} ${isSelected ? "selected" : ""}"
          data-sub-plan="${p.type}"
          aria-pressed="${isSelected ? "true" : "false"}"
        >
          ${isSelected ? `<span class="plan-selected-badge">✓ Selected</span>` : ""}
          <div class="kpi-label" ${p.featured ? 'style="color:var(--brand-primary);font-weight:700"' : ""}>${escapeHtml(p.title)}</div>
          <div class="plan-price">${formatInr(p.price)}</div>
          <div class="page-sub">${escapeHtml(p.tagline)}</div>
        </button>
      `;
    })
    .join("");

  const receiptPreviewHtml = state.subReceiptBase64
    ? `
      <div class="sub-receipt-thumb">
        <img src="data:image/jpeg;base64,${state.subReceiptBase64}" alt="Payment receipt screenshot" />
      </div>
      <div style="flex:1;min-width:140px">
        <div style="font-weight:700;font-size:0.84rem">Receipt Attached ✓</div>
        <div class="page-sub" style="margin-top:2px">${escapeHtml(state.subReceiptFileName || "Compressed screenshot ready")}</div>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
          <button type="button" id="${prefix}-pick-receipt-btn" class="btn-outline" style="padding:6px 12px;font-size:0.78rem">Change Image</button>
          <button type="button" id="${prefix}-clear-receipt-btn" class="btn-outline" style="padding:6px 12px;font-size:0.78rem;color:var(--danger-text);border-color:var(--danger-border)">Remove</button>
        </div>
      </div>
    `
    : `
      <div style="flex:1;min-width:180px">
        <div style="font-weight:700;font-size:0.85rem">Upload Payment Screenshot (Recommended)</div>
        <div class="page-sub" style="margin-top:2px">JPG/PNG auto-compressed for instant Admin verification</div>
      </div>
      <button type="button" id="${prefix}-pick-receipt-btn" class="btn-outline" style="padding:8px 14px;font-size:0.8rem">Choose Screenshot</button>
    `;

  return `
    <div class="plan-tiers-grid">
      ${planCardsHtml}
    </div>

    <div class="sub-checkout-grid" style="margin-top:16px;">
      <div class="sub-upi-panel">
        <div class="sub-payable-pill">
          Pay ${formatInr(selectedPlan.price)} &bull; ${escapeHtml(selectedPlan.label)}
        </div>

        <div class="sub-qr-frame">
          ${
            qrSrc
              ? `<img src="${qrSrc}" alt="My Merchant UPI QR Code" />`
              : `<div class="sub-qr-fallback">
                  <strong>UPI QR Not Uploaded</strong>
                  <span>Use the UPI ID below to complete payment</span>
                </div>`
          }
        </div>

        <div class="sub-payee-name">${escapeHtml(upiName)}</div>

        ${
          upiId
            ? `<div class="sub-upi-copy-row">
                <span class="sub-upi-id-text">${escapeHtml(upiId)}</span>
                <button type="button" id="${prefix}-copy-upi-btn" class="btn-outline" style="padding:6px 12px;font-size:0.78rem;flex-shrink:0">Copy UPI ID</button>
              </div>`
            : `<div class="page-sub">UPI ID will appear once configured by Admin.</div>`
        }

        <div class="sub-instructions-box">${escapeHtml(instructions)}</div>
      </div>

      <form id="${prefix}-utr-submit-form" class="erp-form sub-proof-form">
        ${
          pendingReq
            ? `<div class="sub-pending-notice">
                <strong>Pending Request Under Review:</strong> UTR <span class="mono">${escapeHtml(pendingReq.utrNumber || "")}</span> (${formatInr(pendingReq.amountInr)}) is waiting for Admin approval.
              </div>`
            : ""
        }

        <div class="form-field">
          <label for="${prefix}-selected-plan-readonly">Selected Plan &amp; Payable Amount</label>
          <input
            type="text"
            id="${prefix}-selected-plan-readonly"
            readonly
            value="${escapeHtml(`${selectedPlan.label} — ${formatInr(selectedPlan.price)}`)}"
          />
        </div>

        <div class="form-field">
          <label for="${prefix}-utr-input">UTR / Transaction Reference Number *</label>
          <input
            type="text"
            id="${prefix}-utr-input"
            class="mono"
            required
            minlength="6"
            maxlength="64"
            autocomplete="off"
            placeholder="e.g. 423519874512"
            value="${escapeHtml(state.subUtrDraft)}"
          />
          <small class="page-sub">Enter the 12-digit UTR / UPI Ref ID from GPay, PhonePe, Paytm, or BHIM</small>
        </div>

        <div class="form-field">
          <label>Payment Screenshot</label>
          <input type="file" id="${prefix}-receipt-file-input" accept="image/*" class="hidden" />
          <div class="sub-receipt-dropzone" id="${prefix}-receipt-dropzone">
            ${receiptPreviewHtml}
          </div>
        </div>

        <button type="submit" id="${prefix}-utr-submit-btn" class="btn-green" style="width:100%" ${state.subSubmitting ? "disabled" : ""}>
          ${state.subSubmitting ? "Submitting Renewal Request..." : `Submit Renewal Request (${formatInr(selectedPlan.price)})`}
        </button>
      </form>
    </div>
  `;
}

function bindSubscriptionCheckoutEvents(container, prefix = "sub", onRerender = renderSubscriptionTab) {
  if (!container) return;
  const cfg = state.appConfig || {};
  const plans = getSubscriptionPlanOptions(cfg);
  const selectedPlan = plans.find((p) => p.type === state.subSelectedPlan) || plans[0];
  const upiId = String(cfg.ownerUpiId || "").trim();

  container.querySelectorAll("[data-sub-plan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextType = btn.dataset.subPlan;
      if (nextType && nextType !== state.subSelectedPlan) {
        state.subSelectedPlan = nextType;
        onRerender();
      }
    });
  });

  const copyUpiBtn = $(`${prefix}-copy-upi-btn`);
  if (copyUpiBtn && upiId) {
    copyUpiBtn.addEventListener("click", async () => {
      const ok = await copyTextWithFallback(upiId);
      showToast(ok ? `UPI ID copied: ${upiId}` : "Could not copy UPI ID — please select and copy manually.", !ok);
    });
  }

  const utrInput = $(`${prefix}-utr-input`);
  if (utrInput) {
    utrInput.addEventListener("input", (e) => {
      state.subUtrDraft = e.target.value;
    });
  }

  const fileInput = $(`${prefix}-receipt-file-input`);
  const pickBtn = $(`${prefix}-pick-receipt-btn`);
  const clearBtn = $(`${prefix}-clear-receipt-btn`);
  if (pickBtn && fileInput) {
    pickBtn.addEventListener("click", () => fileInput.click());
  }
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      state.subReceiptBase64 = "";
      state.subReceiptFileName = "";
      onRerender();
    });
  }
  if (fileInput) {
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      if (!file.type || !file.type.startsWith("image/")) {
        showToast("Please select a valid image file (JPG, PNG, or WebP).", true);
        return;
      }
      try {
        let compressed = await compressImageFileToBase64(file, 900, 0.72);
        if (compressed.length > 420000) {
          compressed = await compressImageFileToBase64(file, 640, 0.62);
        }
        if (compressed.length > 440000) {
          showToast("Screenshot is still too large. Please upload a smaller image.", true);
          return;
        }
        state.subReceiptBase64 = compressed;
        state.subReceiptFileName = file.name || "receipt.jpg";
        showToast("Payment screenshot attached!");
        onRerender();
      } catch (err) {
        console.error("Receipt compression failed:", err);
        showToast("Could not process image. Please try another screenshot.", true);
      }
    });
  }

  const subForm = $(`${prefix}-utr-submit-form`);
  if (subForm) {
    subForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (state.subSubmitting || !state.activeShop || !state.user) return;

      const cleanUtr = String($(`${prefix}-utr-input`)?.value || "").trim();
      if (cleanUtr.length < 6 || cleanUtr.length > 64) {
        showToast("Please enter a valid UTR / Transaction Reference (6 to 64 characters).", true);
        return;
      }

      const duplicatePending = state.subscriptionRequests.find(
        (r) =>
          String(r.status || "").toUpperCase() === "PENDING" &&
          String(r.utrNumber || "").trim().toLowerCase() === cleanUtr.toLowerCase()
      );
      if (duplicatePending) {
        showToast("This UTR number is already submitted and pending Admin review.", true);
        return;
      }

      state.subSubmitting = true;
      const submitBtn = $(`${prefix}-utr-submit-btn`);
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting Renewal Request...";
      }

      try {
        const shop = state.activeShop;
        const shopId = shop.shopId || shop.id;
        const shopName = String(shop.shopName || "My Shop").trim().slice(0, 100);
        const ownerName = String(shop.ownerName || state.user.displayName || "Owner").trim().slice(0, 80);
        const rawMobile = String(shop.mobileNumber || "").trim();
        const ownerMobile = rawMobile.length >= 8 ? rawMobile.slice(0, 20) : "0000000000";

        const reqId = `req_${shopId.slice(0, 14)}_${Date.now()}_${randomAlphaNum(5).toLowerCase()}`;
        const hasReceipt = Boolean(state.subReceiptBase64);

        const reqPayload = {
          shopId,
          shopName,
          ownerUid: state.user.uid,
          ownerName,
          ownerMobile,
          amountInr: Math.max(1, Math.round(selectedPlan.price)),
          planType: selectedPlan.type,
          planDays: Math.max(1, Math.round(selectedPlan.days)),
          planLabel: selectedPlan.label.slice(0, 80),
          utrNumber: cleanUtr,
          status: "PENDING",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (hasReceipt) {
          reqPayload.receiptBase64 = state.subReceiptBase64;
        }

        await setDoc(doc(db, "subscriptionRequests", reqId), reqPayload);

        state.subUtrDraft = "";
        state.subReceiptBase64 = "";
        state.subReceiptFileName = "";
        showToast("Renewal request submitted! Admin will verify & activate your plan shortly.");

        dispatchShopWebAlert("NEW_UTR_SUBMITTED", {
          shopName,
          ownerName,
          mobileNumber: ownerMobile,
          amountInr: reqPayload.amountInr,
          planDays: reqPayload.planDays,
          planLabel: reqPayload.planLabel,
          utrNumber: cleanUtr,
          hasReceipt,
          shopId,
        });
      } catch (err) {
        console.error("Subscription UTR submit failed:", err);
        showToast(err?.message || "Could not submit renewal request. Please try again.", true);
      } finally {
        state.subSubmitting = false;
        onRerender();
      }
    });
  }
}

// ============================================================================
// TAB 11: SUBSCRIPTION (Live UPI QR + Plan Picker + UTR & Screenshot Proof)
// ============================================================================
function renderSubscriptionTab() {
  const sub = state.subscription || {};
  const now = Date.now();
  const paidExp = Number(sub.paidExpiryMillis) || 0;
  const trialExp = Number(sub.trialExpiryMillis) || 0;
  const activeExp = Math.max(paidExp, trialExp);
  const daysLeft = activeExp > now ? Math.ceil((activeExp - now) / 86400000) : 0;
  const isPaid = paidExp > now;
  const statusLabel = isPaid ? "Pro Active" : trialExp > now ? "Free Trial Active" : "Renewal Needed";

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

  const wrap = $("subscription-content-wrap");
  wrap.innerHTML = `
    <div class="sub-hero-banner">
      <div>
        <div style="font-size:0.75rem;font-weight:800;letter-spacing:0.08em;opacity:0.9">MY MERCHANT PRO</div>
        <h2>${statusLabel}</h2>
        <p>${activeExp > 0 ? `Valid until ${formatDateShort(activeExp)} (${daysLeft} days remaining)` : "Select a plan below, pay via UPI QR / UPI ID, and submit your UTR right here from Chrome."}</p>
      </div>
      <div style="text-align:right">
        <div style="font-size:0.8rem;opacity:0.85">Powered By</div>
        <strong style="font-size:1.1rem">Sarfu Tech</strong>
      </div>
    </div>

    <section class="erp-card" style="margin-top:18px" id="sub-checkout-host">
      <div class="card-header compact">
        <div>
          <h2 class="card-title-upper">PAY VIA UPI &amp; ACTIVATE SUBSCRIPTION</h2>
          <p class="page-sub" style="margin-top:4px">Pay for your selected plan and submit UTR + screenshot for quick activation</p>
        </div>
      </div>
      ${buildSubscriptionCheckoutMarkup("sub")}
    </section>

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

  bindSubscriptionCheckoutEvents($("sub-checkout-host"), "sub", renderSubscriptionTab);
}

// ============================================================================
// TAB 1B: LIVE BARCODE POS BILLING COUNTER (Camera + USB/BT Scanner + Search)
// ============================================================================
let posAudioCtx = null;
function playPosBeep(isError = false) {
  if (!state.posSoundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!posAudioCtx) posAudioCtx = new AudioCtx();
    if (posAudioCtx.state === "suspended") posAudioCtx.resume().catch(() => {});
    const osc = posAudioCtx.createOscillator();
    const gain = posAudioCtx.createGain();
    osc.type = isError ? "sawtooth" : "sine";
    osc.frequency.setValueAtTime(isError ? 260 : 1240, posAudioCtx.currentTime);
    gain.gain.setValueAtTime(0.08, posAudioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, posAudioCtx.currentTime + (isError ? 0.2 : 0.09));
    osc.connect(gain);
    gain.connect(posAudioCtx.destination);
    osc.start();
    osc.stop(posAudioCtx.currentTime + (isError ? 0.21 : 0.1));
  } catch {
    // ignore audio restrictions
  }
}

async function stopPosCameraScanner() {
  if (state.posCameraActive) {
    state.posCameraActive = false;
    await stopCameraBarcodeScanner();
  }
  $("pos-camera-card")?.classList.add("hidden");
  const toggleBtn = $("pos-camera-toggle-btn");
  const toggleLbl = $("pos-camera-toggle-label");
  if (toggleBtn) toggleBtn.classList.remove("active");
  if (toggleLbl) toggleLbl.textContent = "Start Camera Barcode Scan";
  const statusEl = $("pos-camera-status");
  if (statusEl) statusEl.textContent = "Point camera at product barcode to add automatically.";
}

async function startPosCameraScanner() {
  if (state.lockMode) return;
  const card = $("pos-camera-card");
  const videoEl = $("pos-camera-video");
  const toggleBtn = $("pos-camera-toggle-btn");
  const toggleLbl = $("pos-camera-toggle-label");
  const statusEl = $("pos-camera-status");
  if (!card || !videoEl) return;

  if (state.posCameraActive) {
    await stopPosCameraScanner();
    return;
  }

  await stopCameraBarcodeScanner();
  card.classList.remove("hidden");
  if (toggleBtn) toggleBtn.classList.add("active");
  if (toggleLbl) toggleLbl.textContent = "Stop Camera Scanner";
  if (statusEl) statusEl.textContent = "Starting camera...";
  state.posCameraActive = true;

  try {
    await startCameraBarcodeScanner({
      videoEl,
      fallbackContainerId: "pos-camera-html5-region",
      onStatus: (msg) => {
        if (statusEl) statusEl.textContent = msg;
      },
      onDetected: (code) => {
        const clean = String(code || "").trim();
        if (!clean) return;
        const now = Date.now();
        if (clean === state.lastPosScanCode && now - state.lastPosScanAt < 1300) {
          return;
        }
        state.lastPosScanCode = clean;
        state.lastPosScanAt = now;
        handlePosBarcodeSubmit(clean, true);
      },
    });
  } catch (err) {
    await stopPosCameraScanner();
    showToast(err?.message || "Could not start camera barcode scanner.", true);
  }
}

function getPosMaxDiscountPct() {
  if (state.sessionRole !== "STAFF") return 100;
  const pct = Number(state.activeShop?.maxCashierDiscountPct);
  return Number.isFinite(pct) && pct >= 0 ? Math.min(100, pct) : 15;
}

function canAllowOutOfStockSale() {
  if (state.sessionRole === "STAFF") return false;
  return state.activeShop?.allowOutOfStockOverride === true;
}

function findVariantByBarcodeOrSku(rawCode) {
  const code = String(rawCode || "").trim().toLowerCase();
  if (!code) return null;
  const active = state.variants.filter(isVariantActive);
  return (
    active.find((v) => String(v.barcode || "").trim().toLowerCase() === code) ||
    active.find((v) => String(v.sku || "").trim().toLowerCase() === code) ||
    null
  );
}

function addVariantToPosCart(variant, qtyDelta = 1) {
  if (!variant) return false;
  const available = Math.round(Number(variant.quantity) || 0);
  const existing = state.posCart.find((c) => c.variantId === variant.id);
  const nextQty = (existing ? existing.qty : 0) + qtyDelta;

  if (nextQty <= 0) {
    state.posCart = state.posCart.filter((c) => c.variantId !== variant.id);
    if (state.posCart.length === 0 && state.posStep > 1 && state.posStep < 5) {
      state.posStep = 1;
    }
    renderPosWizard();
    renderPosTab();
    renderAllBadges();
    return true;
  }

  if (!canAllowOutOfStockSale()) {
    if (available <= 0) {
      playPosBeep(true);
      showToast(`"${variant.productName || "Item"}" is out of stock!`, true);
      return false;
    }
    if (nextQty > available) {
      playPosBeep(true);
      showToast(`Only ${available} unit(s) available in stock for ${variant.productName || "this item"}.`, true);
      return false;
    }
  }

  if (existing) {
    existing.qty = nextQty;
  } else {
    state.posCart.push({ variantId: variant.id, qty: nextQty });
  }
  const subParts = [variant.size, variant.colour].filter(Boolean).join(" / ");
  state.posLastScannedInfo = {
    label: subParts ? `${variant.productName || "Item"} (${subParts})` : variant.productName || "Item",
    price: Number(variant.sellingPrice) || 0,
    qtyInCart: nextQty,
  };
  playPosBeep(false);
  renderPosWizard();
  renderPosTab();
  renderAllBadges();
  return true;
}

function handlePosBarcodeSubmit(rawInput, fromCamera = false) {
  const code = String(rawInput || "").trim();
  if (!code) return;
  const matched = findVariantByBarcodeOrSku(code);
  if (matched) {
    const added = addVariantToPosCart(matched, 1);
    if (added) {
      const label = [matched.productName, matched.size, matched.colour].filter(Boolean).join(" • ");
      showToast(`Added: ${label}`);
    }
    if (!fromCamera) {
      const input = $("pos-barcode-input");
      if (input) {
        input.value = "";
        input.focus();
      }
      state.posSearch = "";
      $("pos-barcode-clear-btn")?.classList.add("hidden");
      renderPosCatalog();
    }
    return;
  }

  // If typed manually (not exact barcode), check if single catalog match exists
  const lower = code.toLowerCase();
  const fuzzyMatches = state.variants.filter(
    (v) =>
      isVariantActive(v) &&
      (String(v.productName || "").toLowerCase().includes(lower) ||
        String(v.barcode || "").toLowerCase().includes(lower) ||
        String(v.sku || "").toLowerCase().includes(lower))
  );
  if (!fromCamera && fuzzyMatches.length === 1) {
    addVariantToPosCart(fuzzyMatches[0], 1);
    const input = $("pos-barcode-input");
    if (input) {
      input.value = "";
      input.focus();
    }
    state.posSearch = "";
    $("pos-barcode-clear-btn")?.classList.add("hidden");
    renderPosCatalog();
    return;
  }

  playPosBeep(true);
  showToast(`No product found for barcode "${code}".`, true);
}

function computePosCartSummary() {
  const shop = state.activeShop || {};
  const gstEnabled = shop.gstEnabled === true;
  const gstInclusive = shop.gstInclusive !== false;
  const defaultGstRate = Number(shop.defaultGstRate) || 0;
  const variantMap = new Map(state.variants.map((v) => [v.id, v]));
  const productMap = new Map(state.products.map((p) => [p.id, p]));

  const lines = [];
  let subtotal = 0;
  let totalCost = 0;
  let itemCount = 0;

  for (const entry of state.posCart) {
    const v = variantMap.get(entry.variantId);
    if (!v) continue;
    const p = productMap.get(v.productId);
    const qty = Math.max(1, Math.round(Number(entry.qty) || 1));
    const unitPrice = Math.max(0, Number(v.sellingPrice) || Number(p?.defaultSellingPrice) || 0);
    const costUnitPrice = Math.max(0, Number(v.weightedAvgCost) || Number(v.purchasePrice) || Number(p?.purchasePrice) || 0);
    const grossLine = unitPrice * qty;
    const gstRate = gstEnabled ? Math.max(0, Math.min(28, Number(v.gstRate ?? p?.gstRate ?? defaultGstRate) || 0)) : 0;
    const hsnCode = String(v.hsnCode || p?.hsnCode || "").trim().slice(0, 20);

    subtotal += grossLine;
    totalCost += costUnitPrice * qty;
    itemCount += qty;

    lines.push({
      variant: v,
      product: p,
      qty,
      unitPrice,
      costUnitPrice,
      grossLine,
      gstRate,
      hsnCode,
    });
  }

  const maxPct = getPosMaxDiscountPct();
  const maxDiscountAllowed = Math.max(0, Math.round((subtotal * maxPct) / 100));
  const rawDisc = Math.max(0, Number(state.posDiscountInr) || 0);
  const totalDiscount = Math.min(rawDisc, maxDiscountAllowed, subtotal);

  // Allocate bill discount proportionally across lines & calculate GST per line
  let taxableSubtotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let finalTotal = 0;

  const computedLines = lines.map((line) => {
    const share = subtotal > 0 ? line.grossLine / subtotal : 0;
    const lineDiscount = Math.round(totalDiscount * share * 100) / 100;
    const discountedAmount = Math.max(0, line.grossLine - lineDiscount);
    const finalUnitPrice = line.qty > 0 ? Math.round((discountedAmount / line.qty) * 100) / 100 : line.unitPrice;

    let taxableAmount = discountedAmount;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let lineTotal = discountedAmount;

    if (gstEnabled && line.gstRate > 0) {
      if (gstInclusive) {
        taxableAmount = discountedAmount / (1 + line.gstRate / 100);
        const tax = discountedAmount - taxableAmount;
        cgstAmount = tax / 2;
        sgstAmount = tax / 2;
        lineTotal = discountedAmount;
      } else {
        taxableAmount = discountedAmount;
        const tax = (discountedAmount * line.gstRate) / 100;
        cgstAmount = tax / 2;
        sgstAmount = tax / 2;
        lineTotal = discountedAmount + tax;
      }
    }

    taxableAmount = Math.round(taxableAmount * 100) / 100;
    cgstAmount = Math.round(cgstAmount * 100) / 100;
    sgstAmount = Math.round(sgstAmount * 100) / 100;
    lineTotal = Math.round(lineTotal * 100) / 100;

    taxableSubtotal += taxableAmount;
    cgstTotal += cgstAmount;
    sgstTotal += sgstAmount;
    finalTotal += lineTotal;

    return {
      ...line,
      lineDiscount,
      finalUnitPrice,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      lineTotal,
    };
  });

  taxableSubtotal = Math.round(taxableSubtotal * 100) / 100;
  cgstTotal = Math.round(cgstTotal * 100) / 100;
  sgstTotal = Math.round(sgstTotal * 100) / 100;
  const totalTax = Math.round((cgstTotal + sgstTotal) * 100) / 100;
  finalTotal = Math.round(finalTotal * 100) / 100;

  return {
    lines: computedLines,
    itemCount,
    subtotal: Math.round(subtotal * 100) / 100,
    totalCost: Math.round(totalCost * 100) / 100,
    maxPct,
    maxDiscountAllowed,
    totalDiscount: Math.round(totalDiscount * 100) / 100,
    gstEnabled,
    gstInclusive,
    taxableSubtotal,
    cgstTotal,
    sgstTotal,
    totalTax,
    finalTotal,
  };
}

function openPosWizard({ step = null, autoStartCamera = false } = {}) {
  if (state.lockMode || !state.activeShop) return;
  ensureLazyListener("customers");

  if (state.posCompletedReceipt && state.posCart.length === 0 && step === null) {
    state.posCompletedReceipt = null;
    state.posStep = 1;
  } else if (step !== null) {
    if (step >= 2 && step <= 4 && state.posCart.length === 0) {
      state.posStep = 1;
    } else if (step === 5 && !state.posCompletedReceipt) {
      state.posStep = 1;
    } else {
      state.posStep = step;
    }
  } else if (state.posStep < 1 || state.posStep > 5) {
    state.posStep = 1;
  }

  state.posWizardOpen = true;
  document.body.classList.add("pos-wizard-open");
  $("dashboard-shell")?.classList.add("pos-bg-blurred");
  $("pos-wizard-backdrop")?.classList.remove("hidden");
  renderPosWizard();

  if (state.posStep === 1) {
    if (autoStartCamera) {
      setTimeout(() => startPosCameraScanner(), 120);
    } else if (window.innerWidth > 780) {
      setTimeout(() => $("pos-barcode-input")?.focus(), 80);
    }
  }
}

function closePosWizard() {
  if (!state.posWizardOpen) return;
  stopPosCameraScanner();
  state.posWizardOpen = false;
  document.body.classList.remove("pos-wizard-open");
  $("dashboard-shell")?.classList.remove("pos-bg-blurred");
  $("pos-wizard-backdrop")?.classList.add("hidden");
  renderPosTab();
}

function startFreshPosBill({ autoStartCamera = false } = {}) {
  state.posCart = [];
  state.posDiscountInr = 0;
  state.posCustomerId = "";
  state.posPaymentMethod = "CASH";
  state.posCashReceived = "";
  state.posLastScannedInfo = null;
  state.posCompletedReceipt = null;
  state.posSearch = "";
  state.posStep = 1;
  const inp = $("pos-barcode-input");
  if (inp) inp.value = "";
  $("pos-barcode-clear-btn")?.classList.add("hidden");
  renderPosWizard();
  renderPosTab();
  renderAllBadges();
  if (autoStartCamera) {
    setTimeout(() => startPosCameraScanner(), 120);
  }
}

function setPosStep(nextStep) {
  const target = Number(nextStep) || 1;
  if (target < 1 || target > 5) return;

  if (target >= 2 && target <= 4 && state.posCart.length === 0) {
    playPosBeep(true);
    showToast("Scan a barcode or tap at least 1 product first.", true);
    return;
  }
  if (target === 5 && !state.posCompletedReceipt) {
    return;
  }
  if (target < 5 && state.posStep === 5) {
    startFreshPosBill();
    return;
  }
  if (state.posStep === 1 && target !== 1) {
    stopPosCameraScanner();
  }

  state.posStep = target;
  const bodyEl = $("pos-wiz-body");
  if (bodyEl) bodyEl.scrollTop = 0;
  renderPosWizard();
}

function renderPosTab() {
  const subEl = $("pos-header-sub");
  if (subEl && state.activeShop) {
    const cashier =
      state.sessionRole === "STAFF"
        ? getStaffName(state.activeStaffMember) || state.user?.displayName || "Counter Staff"
        : state.activeShop.ownerName || state.user?.displayName || "Owner";
    subEl.textContent = `Counter: ${cashier} • ${state.activeShop.shopName || "Shop"} • Scan → Cart → Bargain → UPI/Cash → Bill`;
  }

  // Draft bill resume banner
  const draftBar = $("pos-launcher-draft-pill");
  const draftTxt = $("pos-launcher-draft-text");
  const summary = computePosCartSummary();
  if (draftBar && draftTxt) {
    if (summary.itemCount > 0) {
      draftTxt.textContent = `Active cart: ${summary.itemCount} ${summary.itemCount === 1 ? "item" : "items"} • ${formatInr(summary.finalTotal)}`;
      draftBar.classList.remove("hidden");
    } else {
      draftBar.classList.add("hidden");
    }
  }

  // Today's counter stats
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayStartMs = startOfToday.getTime();
  const todaySales = state.sales.filter((s) => toMillis(s.createdAt) >= todayStartMs);
  const todayRev = todaySales.reduce((acc, s) => acc + (Number(s.finalTotal) || 0), 0);
  const todayItems = todaySales.reduce((acc, s) => acc + (Number(s.itemCount) || 0), 0);
  const activeStockCount = state.variants.filter((v) => isVariantActive(v) && (Number(v.quantity) || 0) > 0).length;

  const kpisEl = $("pos-launcher-kpis");
  if (kpisEl) {
    kpisEl.innerHTML = `
      <article class="kpi-card">
        <div class="kpi-body">
          <div class="kpi-label">Today's Counter Bills</div>
          <div class="kpi-value-row"><span class="kpi-value">${formatNumber(todaySales.length)}</span></div>
        </div>
      </article>
      <article class="kpi-card">
        <div class="kpi-body">
          <div class="kpi-label">Today's Collection</div>
          <div class="kpi-value-row"><span class="kpi-value">${formatInr(todayRev)}</span></div>
        </div>
      </article>
      <article class="kpi-card">
        <div class="kpi-body">
          <div class="kpi-label">Items Sold Today / In-Stock SKUs</div>
          <div class="kpi-value-row"><span class="kpi-value">${formatNumber(todayItems)} / ${formatNumber(activeStockCount)}</span></div>
        </div>
      </article>
    `;
  }

  // Today's recent bills list
  const recentBody = $("pos-launcher-recent-body");
  if (recentBody) {
    if (todaySales.length === 0) {
      recentBody.innerHTML = `<tr><td colspan="5" class="empty-cell">No bills created today yet. Tap "Scan Barcode" above to start selling!</td></tr>`;
    } else {
      recentBody.innerHTML = todaySales
        .slice(0, 8)
        .map(
          (s) => `
          <tr class="clickable-row" data-pos-sale-id="${escapeHtml(s.id)}">
            <td>${escapeHtml(formatDateTime(toMillis(s.createdAt)))}</td>
            <td class="mono"><strong>${escapeHtml(s.invoiceNumber || s.id.slice(0, 8))}</strong></td>
            <td>${escapeHtml(s.customerName || "Walk-in")}</td>
            <td><span class="status-pill ${s.paymentMethod === "QR" ? "status-completed" : "status-neutral"}">${s.paymentMethod === "QR" ? "UPI / QR" : "Cash"}</span></td>
            <td><strong>${formatInr(s.finalTotal)}</strong></td>
          </tr>
        `
        )
        .join("");

      recentBody.querySelectorAll("[data-pos-sale-id]").forEach((row) => {
        row.addEventListener("click", () => {
          const sale = state.sales.find((x) => x.id === row.dataset.posSaleId);
          if (sale) openSaleDetailModal(sale);
        });
      });
    }
  }
}

function renderPosWizard() {
  if (!state.posWizardOpen) return;

  const soundBtn = $("pos-sound-toggle-btn");
  if (soundBtn) soundBtn.textContent = state.posSoundEnabled ? "Beep: ON" : "Beep: OFF";

  const wizSub = $("pos-wizard-sub");
  if (wizSub && state.activeShop) {
    const cashier =
      state.sessionRole === "STAFF"
        ? getStaffName(state.activeStaffMember) || state.user?.displayName || "Counter Staff"
        : state.activeShop.ownerName || state.user?.displayName || "Owner";
    wizSub.textContent = `${state.activeShop.shopName || "My Merchant"} • ${cashier}`;
  }

  // Step progress strip state
  const step = state.posStep;
  const hasCart = state.posCart.length > 0;
  const hasBill = Boolean(state.posCompletedReceipt);

  $("pos-wiz-stepper")
    ?.querySelectorAll("[data-pos-step]")
    .forEach((pill) => {
      const n = Number(pill.dataset.posStep);
      pill.classList.toggle("active", n === step);
      pill.classList.toggle("done", n < step || (hasBill && n <= 5));
      if (n === 5) {
        pill.disabled = !hasBill;
      } else if (n >= 2 && n <= 4) {
        pill.disabled = !hasCart || hasBill;
      } else {
        pill.disabled = false;
      }
    });

  // Toggle active scene panel
  for (let i = 1; i <= 5; i++) {
    $(`pos-scene-${i}`)?.classList.toggle("active", i === step);
  }

  const summary = computePosCartSummary();

  if (step === 1) {
    renderPosLastScanBanner();
    renderPosCatalog();
  } else if (step === 2) {
    renderPosCustomerDropdown();
    renderPosCartScene(summary);
  } else if (step === 3) {
    renderPosBargainScene(summary);
  } else if (step === 4) {
    renderPosPaymentScene(summary);
  } else if (step === 5) {
    renderPosBillScene();
  }

  renderPosWizardFooter(summary);
}

function renderPosLastScanBanner() {
  const banner = $("pos-last-scan-banner");
  if (!banner) return;
  const info = state.posLastScannedInfo;
  if (!info || state.posCart.length === 0) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
    return;
  }
  banner.classList.remove("hidden");
  banner.innerHTML = `
    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
      &#10003; Added: <strong>${escapeHtml(info.label)}</strong> &bull; ${formatInr(info.price)} (${info.qtyInCart} in cart)
    </span>
    <button type="button" id="pos-last-scan-cart-btn" class="btn-green btn-xs" style="flex-shrink:0;">View Cart &rarr;</button>
  `;
  $("pos-last-scan-cart-btn")?.addEventListener("click", () => setPosStep(2));
}

function renderPosCatalog() {
  const pillsWrap = $("pos-category-pills");
  const grid = $("pos-catalog-grid");
  const countEl = $("pos-catalog-count");
  if (!grid || !pillsWrap) return;

  const activeVars = state.variants.filter(isVariantActive);
  const categories = ["ALL", ...Array.from(new Set(activeVars.map((v) => v.category).filter(Boolean))).sort()];
  if (!categories.includes(state.posCategory)) state.posCategory = "ALL";

  pillsWrap.innerHTML = categories
    .slice(0, 14)
    .map(
      (cat) => `
      <button type="button" class="pill-filter ${cat === state.posCategory ? "active" : ""}" data-pos-cat="${escapeHtml(cat)}">
        ${cat === "ALL" ? "All" : escapeHtml(cat)}
      </button>
    `
    )
    .join("");

  pillsWrap.querySelectorAll("[data-pos-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.posCategory = btn.dataset.posCat || "ALL";
      renderPosCatalog();
    });
  });

  const q = String(state.posSearch || "").trim().toLowerCase();
  const filtered = activeVars
    .filter((v) => {
      if (state.posCategory !== "ALL" && v.category !== state.posCategory) return false;
      if (!q) return true;
      return (
        String(v.productName || "").toLowerCase().includes(q) ||
        String(v.barcode || "").toLowerCase().includes(q) ||
        String(v.sku || "").toLowerCase().includes(q) ||
        String(v.size || "").toLowerCase().includes(q) ||
        String(v.colour || "").toLowerCase().includes(q) ||
        String(v.category || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aStock = (Number(a.quantity) || 0) > 0 ? 1 : 0;
      const bStock = (Number(b.quantity) || 0) > 0 ? 1 : 0;
      if (aStock !== bStock) return bStock - aStock;
      return String(a.productName || "").localeCompare(String(b.productName || ""));
    });

  if (countEl) {
    countEl.textContent = `TAP TO ADD (${formatNumber(filtered.length)} ITEMS)`;
  }

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-mini" style="grid-column:1 / -1;">No matching products found. Try scanning a barcode or clearing search.</div>`;
    return;
  }

  const cartQtyMap = new Map(state.posCart.map((c) => [c.variantId, c.qty]));
  const productMap = new Map(state.products.map((p) => [p.id, p]));
  const defThresh = Number(state.activeShop?.lowStockDefaultThreshold) || 5;

  grid.innerHTML = filtered
    .slice(0, 60)
    .map((v) => {
      const qty = Math.round(Number(v.quantity) || 0);
      const inCartQty = cartQtyMap.get(v.id) || 0;
      const thresh = Number(v.lowStockThreshold) || defThresh;
      const stockCls = qty <= 0 ? "out" : qty <= thresh ? "low" : "";
      const stockTxt = qty <= 0 ? "Out" : `${qty} left`;
      const prod = productMap.get(v.productId);
      const imgSrc = base64ToImgSrc(v.photoBase64 || prod?.photoBase64);
      const variantSub = [v.size, v.colour].filter(Boolean).join(" / ");

      return `
        <button type="button" class="pos-prod-card ${inCartQty > 0 ? "in-cart" : ""} ${qty <= 0 ? "out-of-stock" : ""}" data-pos-add-vid="${escapeHtml(v.id)}">
          <div>
            <div class="pos-prod-top">
              <div class="pos-prod-thumb">${imgSrc ? `<img src="${imgSrc}" alt="" />` : escapeHtml(initialsOf(v.productName))}</div>
              ${inCartQty > 0 ? `<span class="status-pill status-completed">${inCartQty} in cart</span>` : `<span class="pos-stock-chip ${stockCls}">${stockTxt}</span>`}
            </div>
            <div class="pos-prod-title" style="margin-top:8px;">${escapeHtml(v.productName || "Item")}</div>
            ${variantSub ? `<div class="pos-prod-variant">${escapeHtml(variantSub)}</div>` : ""}
            <div class="pos-prod-barcode mono">${escapeHtml(v.barcode || v.sku || "")}</div>
          </div>
          <div class="pos-prod-foot">
            <span class="pos-prod-price">${formatInr(v.sellingPrice)}</span>
            <span style="font-size:0.74rem;font-weight:800;color:var(--brand-primary);">${inCartQty > 0 ? "+1 More" : "+ Add"}</span>
          </div>
        </button>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-pos-add-vid]").forEach((card) => {
    card.addEventListener("click", () => {
      const v = state.variants.find((x) => x.id === card.dataset.posAddVid);
      if (v) addVariantToPosCart(v, 1);
    });
  });
}

function renderPosCustomerDropdown() {
  const sel = $("pos-customer-select");
  if (!sel) return;
  const current = state.posCustomerId || "";
  const sorted = [...state.customers].sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  sel.innerHTML =
    `<option value="">Walk-in Customer</option>` +
    sorted
      .map((c) => {
        const mob = getContactMobile(c);
        const lbl = mob ? `${c.name || "Customer"} (${mob})` : c.name || "Customer";
        return `<option value="${escapeHtml(c.id)}" ${c.id === current ? "selected" : ""}>${escapeHtml(lbl)}</option>`;
      })
      .join("");
}

function renderPosCartScene(summary) {
  const countPill = $("pos-cart-count-pill");
  const itemsWrap = $("pos-cart-items");
  const miniTotals = $("pos-cart-mini-totals");

  if (countPill) {
    countPill.textContent = `${summary.itemCount} ${summary.itemCount === 1 ? "item" : "items"}`;
  }

  if (itemsWrap) {
    if (summary.lines.length === 0) {
      itemsWrap.innerHTML = `
        <div class="pos-empty-cart">
          <strong>Cart is empty</strong>
          <span>Go back to Step 1 to scan a barcode or tap products.</span>
        </div>
      `;
    } else {
      itemsWrap.innerHTML = summary.lines
        .map((line) => {
          const v = line.variant;
          const sub = [v.size, v.colour].filter(Boolean).join(" / ");
          return `
            <div class="pos-cart-row">
              <div class="pos-cart-row-info">
                <div class="pos-cart-row-name">${escapeHtml(v.productName || "Item")}</div>
                <div class="pos-cart-row-sub">${escapeHtml(sub)} &bull; ${formatInr(line.unitPrice)} each</div>
              </div>
              <div class="pos-cart-row-right">
                <div class="pos-qty-stepper">
                  <button type="button" data-pos-qty-dec="${escapeHtml(v.id)}" aria-label="Decrease quantity">&minus;</button>
                  <span>${line.qty}</span>
                  <button type="button" data-pos-qty-inc="${escapeHtml(v.id)}" aria-label="Increase quantity">+</button>
                </div>
                <div class="pos-cart-line-total">${formatInr(line.grossLine)}</div>
                <button type="button" class="pos-cart-remove-btn" data-pos-qty-del="${escapeHtml(v.id)}" aria-label="Remove item">&times;</button>
              </div>
            </div>
          `;
        })
        .join("");

      itemsWrap.querySelectorAll("[data-pos-qty-inc]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const v = state.variants.find((x) => x.id === btn.dataset.posQtyInc);
          if (v) addVariantToPosCart(v, 1);
        });
      });
      itemsWrap.querySelectorAll("[data-pos-qty-dec]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const v = state.variants.find((x) => x.id === btn.dataset.posQtyDec);
          if (v) addVariantToPosCart(v, -1);
        });
      });
      itemsWrap.querySelectorAll("[data-pos-qty-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.posCart = state.posCart.filter((c) => c.variantId !== btn.dataset.posQtyDel);
          if (state.posCart.length === 0) state.posStep = 1;
          renderPosWizard();
          renderPosTab();
          renderAllBadges();
        });
      });
    }
  }

  if (miniTotals) {
    miniTotals.innerHTML = `
      <div class="pos-total-row"><span>Total Items</span><strong>${summary.itemCount} pcs</strong></div>
      <div class="pos-total-row grand"><span>Cart Subtotal</span><strong>${formatInr(summary.subtotal)}</strong></div>
    `;
  }
}

function renderPosBargainScene(summary) {
  const hero = $("pos-bargain-hero");
  const chipsWrap = $("pos-bargain-chips");
  const discInput = $("pos-discount-input");
  const finalPriceInput = $("pos-final-price-input");
  const discHint = $("pos-discount-limit-hint");
  const totalsWrap = $("pos-totals-box");

  if (discHint) {
    discHint.textContent =
      state.sessionRole === "STAFF"
        ? `Staff Max: ${summary.maxPct}% (${formatInr(summary.maxDiscountAllowed)})`
        : `Max allowed: ${formatInr(summary.maxDiscountAllowed)}`;
  }

  if (hero) {
    hero.innerHTML = `
      <div class="pos-bargain-metric">
        <span>Original Bill</span>
        <strong>${formatInr(summary.subtotal)}</strong>
      </div>
      <div class="pos-bargain-metric">
        <span>Bargain Off</span>
        <strong>-${formatInr(summary.totalDiscount)}</strong>
      </div>
      <div class="pos-bargain-metric highlight">
        <span>Final Payable</span>
        <strong>${formatInr(summary.finalTotal)}</strong>
      </div>
    `;
  }

  if (chipsWrap) {
    const pct5 = Math.round(summary.subtotal * 0.05);
    const pct10 = Math.round(summary.subtotal * 0.1);
    const presets = [
      { label: "No Discount", amt: 0 },
      { label: "₹20 Off", amt: 20 },
      { label: "₹50 Off", amt: 50 },
      { label: "₹100 Off", amt: 100 },
      ...(pct5 > 0 ? [{ label: `5% (₹${pct5})`, amt: pct5 }] : []),
      ...(pct10 > 0 ? [{ label: `10% (₹${pct10})`, amt: pct10 }] : []),
    ].filter((p, idx, arr) => p.amt <= summary.maxDiscountAllowed && arr.findIndex((x) => x.amt === p.amt) === idx);

    chipsWrap.innerHTML = presets
      .map(
        (p) => `
        <button type="button" class="pos-chip-btn ${Math.round(summary.totalDiscount) === p.amt ? "active" : ""}" data-bargain-amt="${p.amt}">
          ${escapeHtml(p.label)}
        </button>
      `
      )
      .join("");

    chipsWrap.querySelectorAll("[data-bargain-amt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.posDiscountInr = Number(btn.dataset.bargainAmt) || 0;
        renderPosWizard();
      });
    });
  }

  if (discInput && document.activeElement !== discInput) {
    discInput.value = summary.totalDiscount > 0 ? String(Math.round(summary.totalDiscount)) : "";
  }
  if (finalPriceInput && document.activeElement !== finalPriceInput) {
    const netBeforeTax = Math.max(0, Math.round(summary.subtotal - summary.totalDiscount));
    finalPriceInput.value = String(netBeforeTax);
  }

  if (totalsWrap) {
    const gstRows =
      summary.gstEnabled && summary.totalTax > 0
        ? `
          <div class="pos-total-row">
            <span>${summary.gstInclusive ? "Taxable Value (Incl. GST)" : "Taxable Value"}</span>
            <strong>₹${summary.taxableSubtotal.toFixed(2)}</strong>
          </div>
          <div class="pos-total-row">
            <span>CGST + SGST</span>
            <strong>₹${summary.cgstTotal.toFixed(2)} + ₹${summary.sgstTotal.toFixed(2)}</strong>
          </div>
        `
        : "";
    totalsWrap.innerHTML = `
      <div class="pos-total-row"><span>Subtotal (${summary.itemCount} pcs)</span><strong>₹${summary.subtotal.toFixed(2)}</strong></div>
      ${summary.totalDiscount > 0 ? `<div class="pos-total-row"><span>Bargain Discount</span><strong style="color:var(--danger-text);">-₹${summary.totalDiscount.toFixed(2)}</strong></div>` : ""}
      ${gstRows}
      <div class="pos-total-row grand"><span>Final Payable</span><strong>${formatInr(summary.finalTotal)}</strong></div>
    `;
  }
}

function renderPosPaymentScene(summary) {
  const banner = $("pos-pay-summary-banner");
  const cashPanel = $("pos-cash-tender-panel");
  const upiPanel = $("pos-upi-qr-panel");
  const cashChips = $("pos-cash-quick-chips");
  const cashInput = $("pos-cash-received-input");
  const changeBadge = $("pos-cash-change-badge");

  const customer = state.posCustomerId ? state.customers.find((c) => c.id === state.posCustomerId) : null;
  if (banner) {
    banner.innerHTML = `
      <div>
        <div class="selector-micro-label">FINAL PAYABLE AMOUNT</div>
        <div style="font-size:0.82rem;color:var(--text-secondary);margin-top:2px;">
          ${summary.itemCount} ${summary.itemCount === 1 ? "item" : "items"}
          ${summary.totalDiscount > 0 ? ` &bull; Bargain Saved ${formatInr(summary.totalDiscount)}` : ""}
          &bull; ${escapeHtml(customer?.name || "Walk-in Customer")}
        </div>
      </div>
      <div class="pos-pay-summary-amount">${formatInr(summary.finalTotal)}</div>
    `;
  }

  $("pos-payment-tabs")
    ?.querySelectorAll("[data-pay-method]")
    .forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.payMethod === state.posPaymentMethod);
    });

  if (state.posPaymentMethod === "QR") {
    cashPanel?.classList.add("hidden");
    if (upiPanel) {
      const qrSrc = base64ToImgSrc(state.activeShop?.customerUpiQrBase64);
      const qrLbl = String(state.activeShop?.customerUpiLabel || state.activeShop?.shopName || "Shop UPI QR").trim();
      upiPanel.classList.remove("hidden");
      upiPanel.innerHTML = qrSrc
        ? `
          <div style="font-size:0.82rem;font-weight:800;color:var(--brand-primary);">COLLECT ${formatInr(summary.finalTotal)} VIA UPI</div>
          <div class="pos-upi-qr-frame"><img src="${qrSrc}" alt="Shop Customer UPI QR" /></div>
          <div style="font-size:0.86rem;font-weight:800;">${escapeHtml(qrLbl)}</div>
          <div style="font-size:0.76rem;color:var(--text-secondary);">Verify UPI payment received on your phone, then tap Proceed Payment below.</div>
        `
        : `
          <div style="font-size:0.86rem;font-weight:800;">Shop Customer UPI QR Not Uploaded Yet</div>
          <div style="font-size:0.78rem;color:var(--text-secondary);">Collect ${formatInr(summary.finalTotal)} on your counter QR stand, then tap Proceed Payment below. (Owner can upload Shop QR in the Android app Settings.)</div>
        `;
    }
  } else {
    upiPanel?.classList.add("hidden");
    cashPanel?.classList.remove("hidden");
    const exact = Math.round(summary.finalTotal);
    const round100 = Math.ceil(exact / 100) * 100;
    const round500 = Math.ceil(exact / 500) * 500;
    const tenderOptions = Array.from(new Set([exact, round100, round500, 500, 1000, 2000].filter((n) => n >= exact))).slice(0, 5);
    const entered = state.posCashReceived !== "" ? Number(state.posCashReceived) : exact;

    if (cashChips) {
      cashChips.innerHTML = tenderOptions
        .map(
          (amt, idx) => `
          <button type="button" class="pos-chip-btn ${entered === amt ? "active" : ""}" data-cash-tender="${amt}">
            ${idx === 0 ? `Exact (${formatInr(amt)})` : formatInr(amt)}
          </button>
        `
        )
        .join("");
      cashChips.querySelectorAll("[data-cash-tender]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.posCashReceived = String(btn.dataset.cashTender || "");
          renderPosPaymentScene(computePosCartSummary());
        });
      });
    }

    if (cashInput && document.activeElement !== cashInput) {
      cashInput.value = state.posCashReceived;
    }
    if (changeBadge) {
      const diff = Math.round((Number.isFinite(entered) ? entered : exact) - exact);
      if (state.posCashReceived === "" || diff === 0) {
        changeBadge.classList.remove("short");
        changeBadge.textContent = "Exact Cash";
      } else if (diff > 0) {
        changeBadge.classList.remove("short");
        changeBadge.textContent = `Return Change: ${formatInr(diff)}`;
      } else {
        changeBadge.classList.add("short");
        changeBadge.textContent = `Short by ${formatInr(Math.abs(diff))}`;
      }
    }
  }
}

function renderPosBillScene() {
  const host = $("pos-bill-scene-body");
  if (!host || !state.posCompletedReceipt) return;
  const { sale, items } = state.posCompletedReceipt;
  const waUrl = buildWhatsAppReceiptUrl(sale, items);
  const defaultWidth = Number(state.activeShop?.receiptPaperWidthMm) === 58 ? 58 : 80;

  const rows = items
    .map(
      (i) => `
      <tr>
        <td><strong>${escapeHtml(i.productName)}</strong> <span style="color:var(--text-muted)">${escapeHtml([i.size, i.colour].filter(Boolean).join("/"))}</span></td>
        <td>${formatNumber(i.quantity)}</td>
        <td>${formatInr(i.finalUnitPrice)}</td>
        <td><strong>${formatInr(i.lineTotal)}</strong></td>
      </tr>
    `
    )
    .join("");

  host.innerHTML = `
    <div class="pos-bill-hero-check">
      <div class="pos-bill-check-circle" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      </div>
      <h3 style="margin:0;font-size:1.2rem;font-weight:800;">Bill Generated &amp; Saved!</h3>
      <div style="font-size:0.82rem;color:var(--text-secondary);margin-top:3px;">
        Invoice <strong class="mono">${escapeHtml(sale.invoiceNumber)}</strong> &bull; Stock synced live to App &amp; Cloud
      </div>
    </div>

    <div class="pos-bill-actions-grid">
      <button type="button" id="pos-bill-print-80" class="${defaultWidth === 80 ? "btn-green" : "btn-outline"} pos-bill-action-btn">Print 80mm Bill</button>
      <button type="button" id="pos-bill-print-58" class="${defaultWidth === 58 ? "btn-green" : "btn-outline"} pos-bill-action-btn">Print 58mm Bill</button>
      <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn-outline pos-bill-action-btn">WhatsApp Bill</a>
    </div>

    <div class="pos-bill-receipt-card">
      <div class="kv-list" style="margin-bottom:12px;">
        <div class="kv-row"><span class="kv-label">Shop</span><span class="kv-val"><strong>${escapeHtml(state.activeShop?.shopName || "My Merchant")}</strong></span></div>
        <div class="kv-row"><span class="kv-label">Bill No</span><span class="kv-val mono">${escapeHtml(sale.invoiceNumber)}</span></div>
        <div class="kv-row"><span class="kv-label">Customer</span><span class="kv-val">${escapeHtml(sale.customerName || "Walk-in")} ${sale.customerMobile ? `(${escapeHtml(sale.customerMobile)})` : ""}</span></div>
        <div class="kv-row"><span class="kv-label">Payment</span><span class="kv-val">${sale.paymentMethod === "QR" ? "UPI / QR (Received)" : "Cash"}</span></div>
        ${Number(sale.totalDiscount) > 0 ? `<div class="kv-row"><span class="kv-label">Bargain Discount</span><span class="kv-val" style="color:var(--danger-text);">-${formatInr(sale.totalDiscount)}</span></div>` : ""}
        <div class="kv-row"><span class="kv-label">Grand Total</span><span class="kv-val" style="font-size:1.1rem;color:var(--brand-primary);"><strong>${formatInr(sale.finalTotal)}</strong></span></div>
      </div>

      <div class="table-scroll">
        <table class="erp-table">
          <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  `;

  $("pos-bill-print-80")?.addEventListener("click", () => printThermalReceiptFromWeb(sale, items, 80));
  $("pos-bill-print-58")?.addEventListener("click", () => printThermalReceiptFromWeb(sale, items, 58));
}

function renderPosWizardFooter(summary) {
  const left = $("pos-wiz-footer-left");
  const right = $("pos-wiz-footer-right");
  if (!left || !right) return;

  const step = state.posStep;
  if (step === 1) {
    left.innerHTML = `
      <div class="pos-wiz-cart-pill-summary">
        <span>${summary.itemCount} ${summary.itemCount === 1 ? "item" : "items"} in cart</span>
        <strong>${formatInr(summary.subtotal)}</strong>
      </div>
    `;
    right.innerHTML = `
      <button type="button" id="pos-foot-next-btn" class="btn-green pos-wiz-primary-btn" ${summary.itemCount === 0 ? "disabled" : ""}>
        ${summary.itemCount === 0 ? "Scan / Tap Item" : `Go to Cart (${summary.itemCount}) &rarr;`}
      </button>
    `;
    $("pos-foot-next-btn")?.addEventListener("click", () => setPosStep(2));
  } else if (step === 2) {
    left.innerHTML = `<button type="button" id="pos-foot-back-btn" class="btn-outline pos-wiz-back-btn">&larr; Scan</button>`;
    right.innerHTML = `
      <button type="button" id="pos-foot-next-btn" class="btn-green pos-wiz-primary-btn" ${summary.itemCount === 0 ? "disabled" : ""}>
        Next: Bargain (${formatInr(summary.subtotal)}) &rarr;
      </button>
    `;
    $("pos-foot-back-btn")?.addEventListener("click", () => setPosStep(1));
    $("pos-foot-next-btn")?.addEventListener("click", () => setPosStep(3));
  } else if (step === 3) {
    left.innerHTML = `<button type="button" id="pos-foot-back-btn" class="btn-outline pos-wiz-back-btn">&larr; Cart</button>`;
    right.innerHTML = `
      <button type="button" id="pos-foot-next-btn" class="btn-green pos-wiz-primary-btn">
        Choose Payment (${formatInr(summary.finalTotal)}) &rarr;
      </button>
    `;
    $("pos-foot-back-btn")?.addEventListener("click", () => setPosStep(2));
    $("pos-foot-next-btn")?.addEventListener("click", () => setPosStep(4));
  } else if (step === 4) {
    const payLabel = state.posPaymentMethod === "QR" ? "UPI Received" : "Cash";
    left.innerHTML = `<button type="button" id="pos-foot-back-btn" class="btn-outline pos-wiz-back-btn" ${state.posSubmitting ? "disabled" : ""}>&larr; Bargain</button>`;
    right.innerHTML = `
      <button type="button" id="pos-foot-proceed-btn" class="btn-green pos-wiz-primary-btn" ${state.posSubmitting || summary.lines.length === 0 ? "disabled" : ""}>
        ${state.posSubmitting ? "Processing Bill..." : `Proceed (${payLabel}) &mdash; ${formatInr(summary.finalTotal)} &#10003;`}
      </button>
    `;
    $("pos-foot-back-btn")?.addEventListener("click", () => setPosStep(3));
    $("pos-foot-proceed-btn")?.addEventListener("click", handlePosCompleteSale);
  } else if (step === 5) {
    left.innerHTML = `<button type="button" id="pos-foot-close-btn" class="btn-outline pos-wiz-back-btn">Close</button>`;
    right.innerHTML = `<button type="button" id="pos-foot-new-btn" class="btn-green pos-wiz-primary-btn">+ Start Next Bill (Scan)</button>`;
    $("pos-foot-close-btn")?.addEventListener("click", closePosWizard);
    $("pos-foot-new-btn")?.addEventListener("click", () => startFreshPosBill({ autoStartCamera: false }));
  }
}

async function handlePosQuickAddCustomer() {
  const shop = state.activeShop;
  const user = state.user;
  if (!shop || !user) return;

  const name = String($("pos-new-cust-name")?.value || "").trim();
  const mobile = String($("pos-new-cust-mobile")?.value || "").trim();
  if (name.length < 1 || name.length > 100) {
    showToast("Please enter customer name.", true);
    return;
  }
  if (mobile.length < 8 || mobile.length > 20 || mobile.replace(/\D/g, "").length < 8) {
    showToast("Please enter a valid mobile number (at least 8 digits).", true);
    return;
  }

  const saveBtn = $("pos-new-cust-save");
  if (saveBtn) saveBtn.disabled = true;

  try {
    const shopId = shop.shopId || shop.id;
    const ownerUid = shop.ownerUid || user.uid;
    const memberUids = Array.isArray(shop.memberUids) && shop.memberUids.includes(ownerUid) ? shop.memberUids : [ownerUid];
    const custRef = doc(collection(db, "customers"));
    await setDoc(custRef, {
      shopId,
      ownerUid,
      memberUids,
      name,
      mobile,
      marketingConsent: false,
      totalPurchases: 0,
      purchaseCount: 0,
      lastPurchaseMillis: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    state.posCustomerId = custRef.id;
    $("pos-new-cust-name").value = "";
    $("pos-new-cust-mobile").value = "";
    $("pos-quick-customer-form")?.classList.add("hidden");
    showToast(`Customer "${name}" added & selected!`);
    renderPosCustomerDropdown();
  } catch (err) {
    console.error("Quick add customer failed:", err);
    showToast(err?.message || "Could not add customer.", true);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function handlePosCompleteSale() {
  if (state.posSubmitting || state.lockMode || !state.activeShop || !state.user) return;
  const summary = computePosCartSummary();
  if (summary.lines.length === 0) return;

  // Verify stock once more right before write
  if (!canAllowOutOfStockSale()) {
    for (const line of summary.lines) {
      const avail = Math.round(Number(line.variant.quantity) || 0);
      if (line.qty > avail) {
        playPosBeep(true);
        showToast(`Insufficient stock for ${line.variant.productName || "Item"} (${avail} left).`, true);
        return;
      }
    }
  }

  state.posSubmitting = true;
  renderPosWizard();

  try {
    const shop = state.activeShop;
    const user = state.user;
    const shopId = shop.shopId || shop.id;
    const ownerUid = shop.ownerUid || user.uid;
    const memberUids = Array.isArray(shop.memberUids) && shop.memberUids.includes(ownerUid) ? shop.memberUids : [ownerUid];
    const isStaff = state.sessionRole === "STAFF";
    const staffName = (
      isStaff
        ? getStaffName(state.activeStaffMember) || user.displayName || "Counter Staff"
        : shop.ownerName || user.displayName || "Owner"
    ).slice(0, 80);

    const nextSeq = Math.max(1, Math.round(Number(shop.nextInvoiceSeq) || 1001));
    const invoiceNumber = `MM-${nextSeq}`;
    const operationId = `webpos_${Date.now()}_${randomAlphaNum(6).toLowerCase()}`;
    const nowMillis = Date.now();
    const method = state.posPaymentMethod === "QR" ? "QR" : "CASH";
    const confirmStatus = method === "QR" ? "VERIFIED" : "CASH_RECEIVED";

    const selectedCustomer = state.posCustomerId
      ? state.customers.find((c) => c.id === state.posCustomerId) || null
      : null;

    const saleRef = doc(collection(db, "sales"));
    const saleId = saleRef.id;

    const salePayload = {
      shopId,
      ownerUid,
      memberUids,
      invoiceNumber,
      operationId,
      subtotal: summary.subtotal,
      totalDiscount: summary.totalDiscount,
      finalTotal: summary.finalTotal,
      totalCost: summary.totalCost,
      itemCount: summary.itemCount,
      paymentMethod: method,
      paymentConfirmationStatus: confirmStatus,
      status: "COMPLETED",
      refundedAmount: 0,
      staffUserId: user.uid,
      staffName,
      staffRole: isStaff ? "STAFF" : "OWNER",
      gstEnabled: summary.gstEnabled,
      gstInclusive: summary.gstInclusive,
      taxableSubtotal: summary.taxableSubtotal,
      cgstTotal: summary.cgstTotal,
      sgstTotal: summary.sgstTotal,
      totalTax: summary.totalTax,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (selectedCustomer) {
      salePayload.customerId = selectedCustomer.id;
      salePayload.customerName = String(selectedCustomer.name || "").slice(0, 100);
      const mob = getContactMobile(selectedCustomer);
      if (mob) salePayload.customerMobile = mob.slice(0, 20);
    }
    if (method === "QR") {
      salePayload.upiVerifiedBy = user.uid;
      salePayload.upiVerifiedAtMillis = nowMillis;
    }

    const batch = writeBatch(db);
    batch.set(saleRef, salePayload);

    const createdItemsForReceipt = [];
    const defThresh = Number(shop.lowStockDefaultThreshold) || 5;

    for (const line of summary.lines) {
      const v = line.variant;
      const itemRef = doc(collection(db, "saleItems"));
      const sku = String(v.sku || v.barcode || "SKU-001").trim();
      const safeSku = sku.length >= 3 ? sku.slice(0, 64) : `SKU-${sku}`.slice(0, 64);
      const safeCategory = String(v.category || line.product?.category || "General").trim().slice(0, 60) || "General";
      const safeColour = String(v.colour || "Standard").trim().slice(0, 40) || "Standard";
      const safeSize = String(v.size || "Standard").trim().slice(0, 24) || "Standard";
      const safeName = String(v.productName || line.product?.name || "Item").trim().slice(0, 120) || "Item";

      const itemPayload = {
        shopId,
        ownerUid,
        memberUids,
        staffUserId: user.uid,
        saleId,
        productId: String(v.productId || v.id),
        variantId: v.id,
        productName: safeName,
        category: safeCategory,
        colour: safeColour,
        size: safeSize,
        sku: safeSku,
        quantity: line.qty,
        returnedQty: 0,
        originalUnitPrice: line.unitPrice,
        discountAmount: line.lineDiscount,
        finalUnitPrice: line.finalUnitPrice,
        costUnitPrice: line.costUnitPrice,
        lineTotal: line.lineTotal,
        gstRate: line.gstRate,
        hsnCode: line.hsnCode,
        taxableAmount: line.taxableAmount,
        cgstAmount: line.cgstAmount,
        sgstAmount: line.sgstAmount,
        createdAt: serverTimestamp(),
      };
      batch.set(itemRef, itemPayload);
      createdItemsForReceipt.push(itemPayload);

      // Decrement productVariant quantity (strictly { quantity, updatedAt } for Staff rule compliance)
      const oldQty = Math.round(Number(v.quantity) || 0);
      const newQty = oldQty - line.qty;
      batch.update(doc(db, "productVariants", v.id), {
        quantity: newQty,
        updatedAt: serverTimestamp(),
      });

      // Append auditable stockMovement
      const movRef = doc(collection(db, "stockMovements"));
      batch.set(movRef, {
        shopId,
        ownerUid,
        memberUids,
        variantId: v.id,
        productName: safeName,
        variantLabel: `${safeSize} / ${safeColour}`.slice(0, 80),
        sku: safeSku,
        movementType: "SALE",
        previousQty: oldQty,
        quantityChange: -line.qty,
        newQty,
        reason: `Web POS Sale ${invoiceNumber}`,
        userId: user.uid,
        referenceId: saleId,
        createdAt: serverTimestamp(),
      });

      // Emit Low / Out of Stock alert notification if threshold crossed
      const threshold = Number(v.lowStockThreshold) || defThresh;
      if (newQty <= threshold) {
        const notifRef = doc(collection(db, "notifications"));
        batch.set(notifRef, {
          shopId,
          ownerUid,
          memberUids,
          type: newQty <= 0 ? "OUT_OF_STOCK" : "LOW_STOCK",
          title: newQty <= 0 ? `Out of Stock: ${safeName}`.slice(0, 120) : `Low Stock: ${safeName}`.slice(0, 120),
          message: `${safeName} (${safeSize}/${safeColour}) now has ${newQty} unit(s) remaining after bill ${invoiceNumber}.`.slice(0, 400),
          referenceId: v.id,
          read: false,
          createdAt: serverTimestamp(),
        });
      }
    }

    // Payment ledger record
    const payRef = doc(collection(db, "payments"));
    const payPayload = {
      shopId,
      ownerUid,
      memberUids,
      saleId,
      invoiceNumber,
      amount: summary.finalTotal,
      method,
      confirmationStatus: confirmStatus,
      staffUserId: user.uid,
      confirmedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    };
    if (method === "QR") {
      payPayload.verifiedBy = user.uid;
      payPayload.verifiedAtMillis = nowMillis;
    }
    batch.set(payRef, payPayload);

    // Increment shop invoice sequence (strictly { nextInvoiceSeq, updatedAt } for Staff rule compliance)
    batch.update(doc(db, "shops", shopId), {
      nextInvoiceSeq: nextSeq + 1,
      updatedAt: serverTimestamp(),
    });

    // Update linked customer lifetime totals
    if (selectedCustomer) {
      batch.update(doc(db, "customers", selectedCustomer.id), {
        totalPurchases: Math.round(((Number(selectedCustomer.totalPurchases) || 0) + summary.finalTotal) * 100) / 100,
        purchaseCount: Math.round((Number(selectedCustomer.purchaseCount) || 0) + 1),
        lastPurchaseMillis: nowMillis,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    // Advance seamlessly to Step 5 (Bill / Receipt) inside the same blurred wizard
    const completedSaleObj = { id: saleId, ...salePayload, createdAt: nowMillis };
    state.posCompletedReceipt = { sale: completedSaleObj, items: createdItemsForReceipt };
    state.posCart = [];
    state.posDiscountInr = 0;
    state.posCustomerId = "";
    state.posPaymentMethod = "CASH";
    state.posCashReceived = "";
    state.posLastScannedInfo = null;
    state.posStep = 5;
    playPosBeep(false);
    renderPosTab();
    renderAllBadges();
    showToast(`Bill ${invoiceNumber} saved! (${formatInr(summary.finalTotal)})`);
    const bodyEl = $("pos-wiz-body");
    if (bodyEl) bodyEl.scrollTop = 0;
    renderPosWizard();
  } catch (err) {
    console.error("POS checkout failed:", err);
    playPosBeep(true);
    showToast(err?.message || "Could not complete sale. Please try again.", true);
  } finally {
    state.posSubmitting = false;
    renderPosWizard();
  }
}

function buildWhatsAppReceiptUrl(sale, items) {
  const shop = state.activeShop || {};
  const lines = [
    `*${(shop.shopName || "My Merchant").toUpperCase()}*`,
    `Bill No: ${sale.invoiceNumber || sale.id}`,
    `Date: ${formatDateTime(toMillis(sale.createdAt) || Date.now())}`,
    `Payment: ${sale.paymentMethod === "QR" ? "UPI / QR" : "Cash"}`,
    "------------------------",
    ...items.map((li) => `${li.productName} x${li.quantity} = ₹${(Number(li.lineTotal) || 0).toFixed(2)}`),
    "------------------------",
    ...(Number(sale.totalDiscount) > 0 ? [`Discount: -₹${Number(sale.totalDiscount).toFixed(2)}`] : []),
    `*Grand Total: ₹${(Number(sale.finalTotal) || 0).toFixed(2)}*`,
    "",
    "Thank you for shopping with us!",
  ];
  const digits = String(sale.customerMobile || "").replace(/\D/g, "");
  const phonePrefix = digits.length === 10 ? `91${digits}` : digits.length >= 11 ? digits : "";
  return `https://wa.me/${phonePrefix}?text=${encodeURIComponent(lines.join("\n"))}`;
}

function openPostSaleReceiptModal(sale, items) {
  const waUrl = buildWhatsAppReceiptUrl(sale, items);
  const defaultWidth = Number(state.activeShop?.receiptPaperWidthMm) === 58 ? 58 : 80;
  const rows = items
    .map(
      (i) => `
      <tr>
        <td><strong>${escapeHtml(i.productName)}</strong> <span style="color:var(--text-muted)">${escapeHtml([i.size, i.colour].filter(Boolean).join("/"))}</span></td>
        <td>${formatNumber(i.quantity)}</td>
        <td>${formatInr(i.finalUnitPrice)}</td>
        <td><strong>${formatInr(i.lineTotal)}</strong></td>
      </tr>
    `
    )
    .join("");

  openModal(
    `Sale Complete — ${sale.invoiceNumber}`,
    `
      <div class="pos-receipt-success-banner">
        <div>
          <strong style="color:#059669;display:block;font-size:0.94rem;">Bill Saved &amp; Stock Updated ✓</strong>
          <span style="font-size:0.78rem;color:var(--text-secondary);">Synced live to Android App &amp; Cloud Firestore</span>
        </div>
        <strong style="font-size:1.15rem;color:var(--brand-primary);">${formatInr(sale.finalTotal)}</strong>
      </div>

      <div class="invoice-print-bar">
        <div>
          <strong style="font-size:0.86rem;display:block;">Instant Receipt Actions</strong>
          <span style="font-size:0.75rem;color:var(--text-secondary);">Print on thermal roll or share directly on WhatsApp</span>
        </div>
        <div class="invoice-print-actions">
          <button type="button" id="pos-print-80-btn" class="${defaultWidth === 80 ? "btn-green" : "btn-outline"} btn-xs">Print 80mm</button>
          <button type="button" id="pos-print-58-btn" class="${defaultWidth === 58 ? "btn-green" : "btn-outline"} btn-xs">Print 58mm</button>
          <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn-outline btn-xs" style="text-decoration:none;">WhatsApp Bill</a>
        </div>
      </div>

      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Bill Number</span><span class="kv-val mono">${escapeHtml(sale.invoiceNumber)}</span></div>
        <div class="kv-row"><span class="kv-label">Customer</span><span class="kv-val">${escapeHtml(sale.customerName || "Walk-in")} ${sale.customerMobile ? `(${escapeHtml(sale.customerMobile)})` : ""}</span></div>
        <div class="kv-row"><span class="kv-label">Payment</span><span class="kv-val">${sale.paymentMethod === "QR" ? "UPI / QR (Received)" : "Cash"}</span></div>
        ${Number(sale.totalDiscount) > 0 ? `<div class="kv-row"><span class="kv-label">Discount</span><span class="kv-val">-${formatInr(sale.totalDiscount)}</span></div>` : ""}
      </div>

      <div class="table-scroll">
        <table class="erp-table">
          <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>

      <div style="margin-top:14px;display:flex;justify-content:flex-end;">
        <button type="button" id="pos-new-bill-done-btn" class="btn-green">Start Next Bill &rarr;</button>
      </div>
    `
  );

  $("pos-print-80-btn")?.addEventListener("click", () => printThermalReceiptFromWeb(sale, items, 80));
  $("pos-print-58-btn")?.addEventListener("click", () => printThermalReceiptFromWeb(sale, items, 58));
  $("pos-new-bill-done-btn")?.addEventListener("click", () => {
    closeModal();
    setTimeout(() => $("pos-barcode-input")?.focus(), 60);
  });
}

// ============================================================================
// TAB 12: COUNTER STAFF PROFILE
// ============================================================================
function renderStaffProfileTab() {
  const wrap = $("staff-profile-wrap");
  if (!wrap) return;
  const m = state.activeStaffMember || {};
  const shop = state.activeShop || {};
  const user = state.user || {};

  const staffName = getStaffName(m) || user.displayName || "Counter Staff";
  const staffMobile = getStaffMobile(m) || "—";
  const staffEmail = getStaffEmail(m) || user.email || "—";
  const imgSrc = base64ToImgSrc(m.photoBase64) || user.photoURL || "";

  const completed = state.sales.filter((s) => s.status !== "REFUNDED");
  const todayStart = startOfTodayMillis();
  const todaySales = completed.filter((s) => toMillis(s.createdAt) >= todayStart);
  const todayTotal = todaySales.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const allTotal = completed.reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const cashTotal = completed.filter((s) => !isUpiPaymentMethod(s.paymentMethod)).reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);
  const upiTotal = completed.filter((s) => isUpiPaymentMethod(s.paymentMethod)).reduce((a, s) => a + (Number(s.finalTotal) || 0), 0);

  wrap.innerHTML = `
    <section class="erp-card">
      <div class="card-header compact">
        <h2 class="card-title-upper">COUNTER STAFF IDENTITY</h2>
        <span class="status-pill status-completed">Active Counter</span>
      </div>
      <div class="staff-profile-hero">
        <div class="staff-profile-avatar">
          ${imgSrc ? `<img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(staffName)}" referrerpolicy="no-referrer" />` : escapeHtml(initialsOf(staffName))}
        </div>
        <div>
          <div style="font-size:1.15rem;font-weight:800;">${escapeHtml(staffName)}</div>
          <div style="font-size:0.84rem;color:var(--text-secondary);">Staff ID: <span class="mono">${escapeHtml(m.staffCode || "STAFF")}</span></div>
          <div style="font-size:0.8rem;color:var(--text-muted);">${escapeHtml(staffEmail)}</div>
        </div>
      </div>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Connected Shop</span><span class="kv-val">${escapeHtml(shop.shopName || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Shop Owner</span><span class="kv-val">${escapeHtml(shop.ownerName || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Staff Mobile</span><span class="kv-val">${escapeHtml(staffMobile)}</span></div>
        <div class="kv-row"><span class="kv-label">Max Bill Discount</span><span class="kv-val">${getPosMaxDiscountPct()}%</span></div>
        <div class="kv-row"><span class="kv-label">Counter Permissions</span><span class="kv-val">POS Billing, My Sales, Profile</span></div>
      </div>
      <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" id="staff-profile-goto-pos-btn" class="btn-green">Open POS Billing</button>
        <button type="button" id="staff-profile-signout-btn" class="btn-outline" style="color:var(--danger-text);border-color:var(--danger-border);">Sign Out</button>
      </div>
    </section>

    <section class="erp-card">
      <div class="card-header compact">
        <h2 class="card-title-upper">MY BILLING PERFORMANCE</h2>
      </div>
      <div class="mini-kpi-row" style="grid-template-columns:repeat(2,minmax(0,1fr));">
        <div class="mini-kpi-card"><div class="mini-kpi-label">Today's Sales</div><div class="mini-kpi-val">${formatInr(todayTotal)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Today's Bills</div><div class="mini-kpi-val">${formatNumber(todaySales.length)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Total Revenue</div><div class="mini-kpi-val">${formatInr(allTotal)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Total Bills</div><div class="mini-kpi-val">${formatNumber(completed.length)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">Cash Collected</div><div class="mini-kpi-val">${formatInr(cashTotal)}</div></div>
        <div class="mini-kpi-card"><div class="mini-kpi-label">UPI Collected</div><div class="mini-kpi-val">${formatInr(upiTotal)}</div></div>
      </div>
    </section>
  `;

  $("staff-profile-goto-pos-btn")?.addEventListener("click", () => switchTab("pos"));
  $("staff-profile-signout-btn")?.addEventListener("click", handleSignOut);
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

function printThermalReceiptFromWeb(sale, items, widthMm = 80) {
  const paperWidth = Number(widthMm) === 58 ? 58 : 80;
  const shop = state.activeShop || {};
  const slabs = summarizeSaleGstSlabs(items);
  const hasGst = sale.gstEnabled === true && ((Number(sale.totalTax) || 0) > 0 || slabs.length > 0);
  const methodLabel = sale.paymentMethod === "QR" ? "UPI / QR" : "CASH";

  const itemRowsHtml = (items || [])
    .map((li) => {
      const variantLabel = [li.colour, li.size].filter(Boolean).join("/");
      const gstBadge =
        Number(li.gstRate) > 0 && ((Number(li.cgstAmount) || 0) > 0 || (Number(li.sgstAmount) || 0) > 0)
          ? `GST ${formatGstRateLabel(li.gstRate)}%${li.hsnCode ? ` | HSN ${escapeHtml(li.hsnCode)}` : ""}`
          : "";
      return `
        <tr>
          <td>${formatNumber(li.quantity)}</td>
          <td>
            <div>${escapeHtml(li.productName || "Item")}</div>
            ${variantLabel ? `<div class="tr-sub-item">${escapeHtml(variantLabel)} @ ${(Number(li.finalUnitPrice ?? li.originalUnitPrice) || 0).toFixed(2)}</div>` : ""}
            ${gstBadge ? `<div class="tr-sub-item">${gstBadge}</div>` : ""}
          </td>
          <td>${(Number(li.lineTotal) || 0).toFixed(2)}</td>
        </tr>
      `;
    })
    .join("");

  const taxRowsHtml = hasGst
    ? `
      <div class="tr-row"><span>${sale.gstInclusive !== false ? "Taxable Val (Incl)" : "Taxable Value"}</span><span>${(Number(sale.taxableSubtotal) || slabs.reduce((s, x) => s + x.taxableAmount, 0)).toFixed(2)}</span></div>
      ${slabs
        .map((slab) => {
          const half = formatGstRateLabel(slab.halfRate);
          return `
            <div class="tr-row"><span>CGST@${half}%</span><span>${slab.cgstAmount.toFixed(2)}</span></div>
            <div class="tr-row"><span>SGST@${half}%</span><span>${slab.sgstAmount.toFixed(2)}</span></div>
          `;
        })
        .join("")}
    `
    : "";

  const receiptHtml = `
    <div class="thermal-receipt-sheet width-${paperWidth}mm">
      <div class="tr-center">
        <div class="tr-shop-name">${escapeHtml((shop.shopName || "MY MERCHANT").toUpperCase())}</div>
        ${shop.address ? `<div>${escapeHtml(shop.address)}</div>` : ""}
        ${shop.mobileNumber ? `<div>Ph: ${escapeHtml(shop.mobileNumber)}</div>` : ""}
        ${shop.gstin ? `<div><strong>GSTIN: ${escapeHtml(shop.gstin)}</strong></div>` : ""}
        <div style="margin-top:3px;font-weight:700;">${hasGst ? "TAX INVOICE" : "RETAIL RECEIPT"}</div>
      </div>
      <div class="tr-divider"></div>
      <div class="tr-row"><span>Bill: ${escapeHtml(sale.invoiceNumber || sale.id)}</span><span>${methodLabel}</span></div>
      <div class="tr-row"><span>Date: ${escapeHtml(formatDateTime(toMillis(sale.createdAt)))}</span></div>
      <div class="tr-row"><span>Cashier: ${escapeHtml(sale.staffName || shop.ownerName || "Owner")}</span></div>
      ${sale.customerName ? `<div class="tr-row"><span>Cust: ${escapeHtml(sale.customerName)}</span><span>${escapeHtml(sale.customerMobile || "")}</span></div>` : ""}
      <div class="tr-divider"></div>
      <table class="tr-table">
        <thead>
          <tr><th style="width:14%;">Qty</th><th>Item</th><th>Amt</th></tr>
        </thead>
        <tbody>${itemRowsHtml}</tbody>
      </table>
      <div class="tr-divider"></div>
      <div class="tr-row"><span>Items: ${formatNumber(sale.itemCount || items.length)}</span><span>Subtotal: ${(Number(sale.subtotal) || 0).toFixed(2)}</span></div>
      ${Number(sale.totalDiscount) > 0 ? `<div class="tr-row"><span>Discount</span><span>-${Number(sale.totalDiscount).toFixed(2)}</span></div>` : ""}
      ${taxRowsHtml}
      <div class="tr-divider"></div>
      <div class="tr-row tr-grand"><span>GRAND TOTAL</span><span>Rs.${(Number(sale.finalTotal) || 0).toFixed(2)}</span></div>
      <div class="tr-divider"></div>
      <div class="tr-center" style="margin-top:4px;">
        <div><strong>Thanks For Your Visit!</strong></div>
        <div class="tr-sub-item">Powered by My Merchant</div>
      </div>
    </div>
  `;

  const printRoot = $("print-only-root");
  printRoot.innerHTML = receiptHtml;

  let dynamicStyle = document.getElementById("dynamic-print-page-style");
  if (!dynamicStyle) {
    dynamicStyle = document.createElement("style");
    dynamicStyle.id = "dynamic-print-page-style";
    document.head.appendChild(dynamicStyle);
  }
  dynamicStyle.textContent = `@media print { @page { size: ${paperWidth}mm auto; margin: 0; } }`;

  const cleanup = () => {
    if (dynamicStyle) dynamicStyle.textContent = "";
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  setTimeout(() => {
    window.print();
  }, 60);
}

function openSaleDetailModal(saleId) {
  const sale = state.sales.find((s) => s.id === saleId);
  if (!sale) return;
  const items = state.saleItems.filter((i) => i.saleId === saleId);
  const methodLabel = sale.paymentMethod === "QR" ? "UPI (Received)" : "Cash";
  const slabs = summarizeSaleGstSlabs(items);
  const hasGst = sale.gstEnabled === true && ((Number(sale.totalTax) || 0) > 0 || slabs.length > 0);

  const rows =
    items.length === 0
      ? `<tr><td colspan="4" class="empty-cell">No itemized lines stored.</td></tr>`
      : items
          .map((i) => {
            const gstLine =
              Number(i.gstRate) > 0 && ((Number(i.cgstAmount) || 0) > 0 || (Number(i.sgstAmount) || 0) > 0)
                ? `<div style="font-size:0.74rem;color:var(--brand-primary);margin-top:2px;">${
                    i.hsnCode ? `HSN ${escapeHtml(i.hsnCode)} • ` : ""
                  }GST ${formatGstRateLabel(i.gstRate)}% (CGST ₹${(Number(i.cgstAmount) || 0).toFixed(2)} + SGST ₹${(Number(i.sgstAmount) || 0).toFixed(2)})</div>`
                : "";
            return `
              <tr>
                <td>
                  <strong>${escapeHtml(i.productName || "Item")}</strong>
                  <span style="color:var(--text-muted)">${escapeHtml([i.size, i.colour].filter(Boolean).join("/"))}</span>
                  ${gstLine}
                </td>
                <td>${formatNumber(i.quantity)}</td>
                <td>${formatInr(i.finalUnitPrice ?? i.originalUnitPrice ?? i.unitPrice)}</td>
                <td><strong>${formatInr(i.lineTotal)}</strong></td>
              </tr>
            `;
          })
          .join("");

  const gstSummaryRows = hasGst
    ? `
      <div class="kv-row">
        <span class="kv-label">${sale.gstInclusive !== false ? "Taxable Value (Incl. GST)" : "Taxable Value"}</span>
        <span class="kv-val">₹${(Number(sale.taxableSubtotal) || slabs.reduce((s, x) => s + x.taxableAmount, 0)).toFixed(2)}</span>
      </div>
      ${slabs
        .map((slab) => {
          const half = formatGstRateLabel(slab.halfRate);
          return `
            <div class="kv-row"><span class="kv-label">CGST @ ${half}%</span><span class="kv-val">₹${slab.cgstAmount.toFixed(2)}</span></div>
            <div class="kv-row"><span class="kv-label">SGST @ ${half}%</span><span class="kv-val">₹${slab.sgstAmount.toFixed(2)}</span></div>
          `;
        })
        .join("")}
    `
    : "";

  openModal(
    `Invoice ${sale.invoiceNumber || sale.id}`,
    `
      <div class="invoice-print-bar">
        <div>
          <strong style="font-size:0.86rem;display:block;">Mall Thermal Receipt (Auto-Length)</strong>
          <span style="font-size:0.75rem;color:var(--text-secondary);">Choose 80mm mall roll or 58mm mini thermal printer</span>
        </div>
        <div class="invoice-print-actions">
          <button type="button" id="print-receipt-80mm-btn" class="btn-green btn-xs">Print 80mm Roll</button>
          <button type="button" id="print-receipt-58mm-btn" class="btn-outline btn-xs">Print 58mm Mini</button>
        </div>
      </div>

      <div class="kv-list">
        <div class="kv-row"><span class="kv-label">Date &amp; Time</span><span class="kv-val">${formatDateTime(toMillis(sale.createdAt))}</span></div>
        <div class="kv-row"><span class="kv-label">Billed By</span><span class="kv-val">${escapeHtml(sale.staffName || state.activeShop?.ownerName || "Owner")} (${escapeHtml(sale.staffRole || "OWNER")})</span></div>
        <div class="kv-row"><span class="kv-label">Customer</span><span class="kv-val">${escapeHtml(sale.customerName || "Walk-in")} ${sale.customerMobile ? `(${escapeHtml(sale.customerMobile)})` : ""}</span></div>
        <div class="kv-row"><span class="kv-label">Payment Method</span><span class="kv-val">${methodLabel}</span></div>
        <div class="kv-row"><span class="kv-label">Discount</span><span class="kv-val">${Number(sale.totalDiscount) > 0 ? "-" + formatInr(sale.totalDiscount) : "₹0"}</span></div>
        ${gstSummaryRows}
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

  const btn80 = $("print-receipt-80mm-btn");
  const btn58 = $("print-receipt-58mm-btn");
  if (btn80) btn80.addEventListener("click", () => printThermalReceiptFromWeb(sale, items, 80));
  if (btn58) btn58.addEventListener("click", () => printThermalReceiptFromWeb(sale, items, 58));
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
// ADD PRODUCT MODAL (SCAN BARCODE [CAMERA + USB] + MANUAL ENTRY)
// ============================================================================
function createVariantRowEl(defaults = {}) {
  const row = document.createElement("div");
  row.className = "variant-row-card";
  const defPurchase = defaults.purchasePrice ?? ($("prod-purchase-price")?.value || "");
  const defSelling = defaults.sellingPrice ?? ($("prod-selling-price")?.value || "");
  const profile = getWebShopProfile(state.activeShop?.shopType);

  row.innerHTML = `
    <div class="form-field">
      <label>${escapeHtml(profile.secondaryLabel)}</label>
      <input type="text" class="var-size" maxlength="24" value="${escapeHtml(defaults.size || "Standard")}" placeholder="${escapeHtml(profile.secondaryPlaceholder)}" />
    </div>
    <div class="form-field">
      <label>${escapeHtml(profile.primaryLabel)}</label>
      <input type="text" class="var-colour" maxlength="40" value="${escapeHtml(defaults.colour || "Standard")}" placeholder="${escapeHtml(profile.primaryPlaceholder)}" />
    </div>
    <div class="form-field">
      <label>Purchase ₹</label>
      <input type="number" class="var-purchase" min="0" step="0.01" value="${escapeHtml(defPurchase)}" placeholder="0" />
    </div>
    <div class="form-field">
      <label>Selling ₹</label>
      <input type="number" class="var-selling" min="0" step="0.01" value="${escapeHtml(defSelling)}" placeholder="0" />
    </div>
    <div class="form-field">
      <label>Stock Qty</label>
      <input type="number" class="var-qty" min="0" max="1000000" value="${escapeHtml(defaults.quantity ?? 1)}" />
    </div>
    <div class="form-field">
      <label>Barcode (Auto if blank)</label>
      <input type="text" class="var-barcode mono" maxlength="64" value="${escapeHtml(defaults.barcode || "")}" placeholder="Auto CODE 128" />
    </div>
    <button type="button" class="btn-remove-var" title="Remove variant" aria-label="Remove variant">&times;</button>
  `;

  row.querySelector(".btn-remove-var").addEventListener("click", () => {
    const list = $("variant-rows-list");
    if (list.children.length <= 1) {
      showToast("At least 1 variant is required.", true);
      return;
    }
    row.remove();
  });
  return row;
}

function resetAddProductForm(prefillBarcode = "") {
  $("add-product-form").reset();
  $("add-product-error-box").classList.add("hidden");
  $("prod-low-stock").value = String(Number(state.activeShop?.lowStockDefaultThreshold) || 5);

  const profile = getWebShopProfile(state.activeShop?.shopType);
  const nameInput = $("prod-name");
  if (nameInput) nameInput.placeholder = profile.namePlaceholder;
  const catList = $("prod-category-suggestions");
  if (catList) {
    catList.innerHTML = profile.categories.map((c) => `<option value="${escapeHtml(c)}"></option>`).join("");
  }
  const genderWrap = $("prod-gender-wrap");
  if (genderWrap) genderWrap.classList.toggle("hidden", !profile.showGender);
  if (!profile.showGender && $("prod-gender")) $("prod-gender").value = "General";
  const fabricWrap = $("prod-fabric-wrap");
  if (fabricWrap) fabricWrap.classList.toggle("hidden", !profile.showFabric);

  const gstSelect = $("prod-gst-rate");
  if (gstSelect) {
    const defRate = state.activeShop?.gstEnabled === true ? Number(state.activeShop?.defaultGstRate) || 0 : 0;
    gstSelect.value = String(defRate);
  }
  const hsnInput = $("prod-hsn-code");
  if (hsnInput) hsnInput.value = "";

  state.addProductPhotoBase64 = "";
  const prev = $("prod-photo-preview");
  prev.innerHTML = "";
  prev.classList.add("hidden");

  const list = $("variant-rows-list");
  list.innerHTML = "";
  list.appendChild(createVariantRowEl({ barcode: prefillBarcode, quantity: 1 }));
}

function setAddProductMode(mode) {
  state.addProductMode = mode === "scan" ? "scan" : "manual";
  $("add-product-mode-tabs").querySelectorAll(".mode-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.addMode === state.addProductMode);
  });
  $("add-product-scan-pane").classList.toggle("hidden", state.addProductMode !== "scan");
  $("add-product-form").classList.toggle("hidden", state.addProductMode !== "manual");

  if (state.addProductMode === "scan") {
    const usbInput = $("usb-barcode-input");
    if (usbInput) setTimeout(() => usbInput.focus(), 60);
  } else {
    stopWebCameraUi();
  }
}

function openAddProductModal(initialMode = "manual") {
  if (!state.activeShop) {
    showToast("Please wait for shop data to finish loading.", true);
    return;
  }
  resetAddProductForm("");
  $("scan-result-panel").classList.add("hidden");
  $("scan-result-panel").innerHTML = "";
  $("usb-barcode-input").value = "";
  setAddProductMode(initialMode);
  $("add-product-modal-backdrop").classList.remove("hidden");
}

async function closeAddProductModal() {
  await stopWebCameraUi();
  $("add-product-modal-backdrop").classList.add("hidden");
}

async function stopWebCameraUi() {
  await stopCameraBarcodeScanner();
  const wrap = $("camera-viewport-wrap");
  const startBtn = $("start-camera-scan-btn");
  const stopBtn = $("stop-camera-scan-btn");
  const status = $("camera-scan-status");
  if (wrap) wrap.classList.add("hidden");
  if (startBtn) startBtn.classList.remove("hidden");
  if (stopBtn) stopBtn.classList.add("hidden");
  if (status) status.textContent = "Click Start Camera to scan with phone or laptop webcam.";
}

async function startWebCameraUi() {
  const wrap = $("camera-viewport-wrap");
  const videoEl = $("camera-scan-video");
  const startBtn = $("start-camera-scan-btn");
  const stopBtn = $("stop-camera-scan-btn");
  const status = $("camera-scan-status");

  wrap.classList.remove("hidden");
  startBtn.classList.add("hidden");
  stopBtn.classList.remove("hidden");
  status.textContent = "Starting camera...";

  try {
    await startCameraBarcodeScanner({
      videoEl,
      fallbackContainerId: "camera-html5-region",
      onStatus: (msg) => {
        if (status) status.textContent = msg;
      },
      onDetected: (code) => {
        $("usb-barcode-input").value = code;
        showToast(`Scanned: ${code}`);
        handleScannedBarcodeLookup(code);
      },
    });
  } catch (err) {
    await stopWebCameraUi();
    if (status) status.textContent = err?.message || "Could not start camera.";
    showToast(err?.message || "Camera scanner unavailable.", true);
  }
}

function handleScannedBarcodeLookup(rawCode) {
  const code = String(rawCode || "").trim();
  const panel = $("scan-result-panel");
  if (!code) {
    showToast("Enter or scan a barcode first.", true);
    return;
  }

  const lower = code.toLowerCase();
  const matched = state.variants.find(
    (v) =>
      isVariantActive(v) &&
      (String(v.barcode || "").trim().toLowerCase() === lower ||
        String(v.sku || "").trim().toLowerCase() === lower)
  );

  panel.classList.remove("hidden");
  if (matched) {
    panel.classList.add("found-match");
    const curQty = Number(matched.quantity) || 0;
    panel.innerHTML = `
      <div class="scan-match-head">
        <div>
          <span class="status-pill status-completed" style="margin-bottom:4px;">Found in Inventory</span>
          <div style="font-weight:800;font-size:1rem;">${escapeHtml(matched.productName || "Product")}</div>
          <div style="font-size:0.8rem;color:var(--text-secondary);">
            ${escapeHtml([matched.size, matched.colour].filter(Boolean).join(" • "))} •
            <span class="mono">${escapeHtml(matched.barcode || matched.sku)}</span> •
            Selling: <strong>${formatInr(matched.sellingPrice)}</strong> •
            Current Stock: <strong>${formatNumber(curQty)}</strong>
          </div>
        </div>
      </div>
      <div class="scan-restock-row">
        <label for="quick-restock-qty" style="font-size:0.8rem;font-weight:700;">Add Stock Qty:</label>
        <input type="number" id="quick-restock-qty" min="1" max="100000" value="1" />
        <button type="button" id="quick-restock-submit-btn" class="btn-green">+ Add Stock Now</button>
        <button type="button" id="quick-restock-print-btn" class="btn-outline">Print Barcode</button>
      </div>
    `;

    $("quick-restock-submit-btn").addEventListener("click", async () => {
      const addQty = Math.round(Number($("quick-restock-qty").value) || 0);
      if (addQty < 1) {
        showToast("Enter a valid quantity to add.", true);
        return;
      }
      await handleQuickRestockVariant(matched, addQty);
    });

    $("quick-restock-print-btn").addEventListener("click", async () => {
      state.barcodeQueue.set(matched.id, Math.max(1, state.barcodeQueue.get(matched.id) || 1));
      await closeAddProductModal();
      switchTab("barcodes");
      showToast("Added to Barcode Print Studio");
    });
  } else {
    panel.classList.remove("found-match");
    panel.innerHTML = `
      <div class="scan-match-head">
        <div>
          <span class="status-pill status-warning" style="margin-bottom:4px;">New Barcode</span>
          <div style="font-weight:800;font-size:0.96rem;">Barcode <span class="mono">${escapeHtml(code)}</span> is not in stock yet.</div>
          <div style="font-size:0.8rem;color:var(--text-secondary);">Click below to add this as a new product with the barcode pre-filled.</div>
        </div>
        <button type="button" id="use-scanned-barcode-btn" class="btn-green">Create Product with Barcode &rarr;</button>
      </div>
    `;
    $("use-scanned-barcode-btn").addEventListener("click", () => {
      const firstBarcodeInput = $("variant-rows-list").querySelector(".var-barcode");
      if (firstBarcodeInput) firstBarcodeInput.value = code;
      setAddProductMode("manual");
      $("prod-name").focus();
      showToast(`Barcode ${code} filled into Manual Entry`);
    });
  }
}

async function handleQuickRestockVariant(variant, addQty) {
  const shop = state.activeShop;
  const user = state.user;
  if (!shop || !user) return;

  const btn = $("quick-restock-submit-btn");
  if (btn) btn.disabled = true;

  try {
    const shopId = shop.shopId || shop.id;
    const ownerUid = shop.ownerUid || user.uid;
    const memberUids = Array.isArray(shop.memberUids) && shop.memberUids.length ? shop.memberUids : [ownerUid];
    const oldQty = Math.round(Number(variant.quantity) || 0);
    const newQty = oldQty + addQty;

    const batch = writeBatch(db);
    batch.update(doc(db, "productVariants", variant.id), {
      quantity: newQty,
      updatedAt: serverTimestamp(),
    });
    const movRef = doc(collection(db, "stockMovements"));
    batch.set(movRef, {
      shopId,
      ownerUid,
      memberUids,
      variantId: variant.id,
      productName: String(variant.productName || "Item").slice(0, 120),
      variantLabel: `${variant.size || "Free"} / ${variant.colour || "Standard"}`.slice(0, 80),
      sku: String(variant.sku || "SKU-000").slice(0, 64),
      movementType: "MANUAL_ADJUSTMENT",
      previousQty: oldQty,
      quantityChange: addQty,
      newQty,
      reason: "Web Barcode Scan Quick Restock",
      userId: user.uid,
      referenceId: String(variant.productId || variant.id).slice(0, 128),
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    showToast(`Added +${addQty} stock to ${variant.productName} (Total: ${newQty})`);
    handleScannedBarcodeLookup(variant.barcode || variant.sku);
  } catch (err) {
    console.error("Quick restock failed:", err);
    showToast(err?.message || "Could not update stock.", true);
    if (btn) btn.disabled = false;
  }
}

async function handleAddProductSubmit(e) {
  e.preventDefault();
  const shop = state.activeShop;
  const user = state.user;
  if (!shop || !user) return;

  const errBox = $("add-product-error-box");
  const showErr = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove("hidden");
  };
  errBox.classList.add("hidden");

  const name = ($("prod-name").value || "").trim();
  const category = ($("prod-category").value || "").trim();
  const profile = getWebShopProfile(shop.shopType);
  const gender = profile.showGender ? ($("prod-gender").value || "Unisex").trim() : "General";
  const brand = ($("prod-brand").value || "").trim();
  const fabric = profile.showFabric ? ($("prod-fabric").value || "").trim() : "";
  const supplierName = ($("prod-supplier").value || "").trim();
  const description = ($("prod-description").value || "").trim();
  const defaultPurchase = Math.max(0, Number($("prod-purchase-price").value) || 0);
  const defaultSelling = Math.max(0, Number($("prod-selling-price").value) || 0);
  const lowStockThreshold = Math.max(0, Math.min(10000, Math.round(Number($("prod-low-stock").value) || 5)));
  const gstRate = Math.max(0, Math.min(28, Number($("prod-gst-rate")?.value) || 0));
  const hsnCode = ($("prod-hsn-code")?.value || "").trim().slice(0, 20);

  if (name.length < 1 || name.length > 120) {
    showErr("Please enter a valid Product Name.");
    return;
  }
  if (category.length < 1 || category.length > 60) {
    showErr("Please enter a Product Category (e.g. Shirts, Jeans, General).");
    return;
  }
  if (defaultSelling <= 0 && !Array.from($("variant-rows-list").querySelectorAll(".var-selling")).some((i) => Number(i.value) > 0)) {
    showErr("Please enter a Selling Price greater than ₹0.");
    return;
  }

  const rowEls = Array.from($("variant-rows-list").querySelectorAll(".variant-row-card"));
  if (rowEls.length === 0) {
    showErr("Add at least 1 stock variant.");
    return;
  }

  const submitBtn = $("add-product-submit-btn");
  submitBtn.disabled = true;
  submitBtn.textContent = "Saving...";

  try {
    const shopId = shop.shopId || shop.id;
    const ownerUid = shop.ownerUid || user.uid;
    const memberUids = Array.isArray(shop.memberUids) && shop.memberUids.length ? shop.memberUids : [ownerUid];

    let nextSeq = Math.max(1, Math.round(Number(shop.nextSkuSeq) || 1));
    const baseSku = generateBaseSku(category, name, nextSeq);
    const productRef = doc(collection(db, "products"));
    const productId = productRef.id;

    const productPayload = {
      shopId,
      ownerUid,
      memberUids,
      name,
      category,
      gender,
      brand,
      fabric,
      pattern: "",
      description,
      supplierName,
      purchasePrice: defaultPurchase,
      defaultSellingPrice: defaultSelling,
      gstRate,
      hsnCode,
      baseSku,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (state.addProductPhotoBase64) {
      productPayload.photoBase64 = state.addProductPhotoBase64;
    }

    const batch = writeBatch(db);
    batch.set(productRef, productPayload);

    const createdVariantIds = [];
    for (const rowEl of rowEls) {
      const size = (rowEl.querySelector(".var-size").value || "Standard").trim().slice(0, 24) || "Standard";
      const colour = (rowEl.querySelector(".var-colour").value || "Standard").trim().slice(0, 40) || "Standard";
      const vPurchase = Math.max(0, Number(rowEl.querySelector(".var-purchase").value) || defaultPurchase);
      const vSelling = Math.max(0, Number(rowEl.querySelector(".var-selling").value) || defaultSelling);
      const vQty = Math.max(0, Math.min(1000000, Math.round(Number(rowEl.querySelector(".var-qty").value) || 0)));
      const rawBc = (rowEl.querySelector(".var-barcode").value || "").trim().slice(0, 64);

      const sku = generateVariantSku(category, colour, size, nextSeq);
      const barcode = rawBc.length >= 4 ? rawBc : generateInternalBarcode(shopId, nextSeq);
      const barcodeFormat = detectBarcodeFormat(barcode);
      nextSeq += 1;

      const variantRef = doc(collection(db, "productVariants"));
      createdVariantIds.push(variantRef.id);

      const variantPayload = {
        shopId,
        ownerUid,
        memberUids,
        productId,
        productName: name,
        category,
        colour,
        size,
        sku,
        barcode,
        barcodeFormat,
        purchasePrice: vPurchase,
        weightedAvgCost: vPurchase,
        sellingPrice: vSelling,
        gstRate,
        hsnCode,
        quantity: vQty,
        lowStockThreshold,
        archived: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (state.addProductPhotoBase64) {
        variantPayload.photoBase64 = state.addProductPhotoBase64;
      }

      batch.set(variantRef, variantPayload);

      if (vQty > 0) {
        const movRef = doc(collection(db, "stockMovements"));
        batch.set(movRef, {
          shopId,
          ownerUid,
          memberUids,
          variantId: variantRef.id,
          productName: name,
          variantLabel: `${size} / ${colour}`.slice(0, 80),
          sku,
          movementType: "OPENING_STOCK",
          previousQty: 0,
          quantityChange: vQty,
          newQty: vQty,
          reason: "Opening Stock (Owner Web Dashboard)",
          userId: user.uid,
          referenceId: productId,
          createdAt: serverTimestamp(),
        });
      }
    }

    batch.update(doc(db, "shops", shopId), {
      nextSkuSeq: nextSeq,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    // Pre-queue the newly added variants in Barcode Print Studio for convenience
    createdVariantIds.forEach((vid) => {
      state.barcodeQueue.set(vid, 1);
    });

    await closeAddProductModal();
    showToast(`Product "${name}" added with ${createdVariantIds.length} variant(s)!`);
  } catch (err) {
    console.error("Add product failed:", err);
    showErr(err?.message || "Could not save product. Please check fields and try again.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Save Product";
  }
}

// ============================================================================
// ADD NEW STAFF MODAL (GENERATES STAFF INVITE CODE)
// ============================================================================
function openAddStaffModal() {
  if (!state.activeShop) {
    showToast("Please wait for shop data to load.", true);
    return;
  }
  $("add-staff-form").reset();
  $("add-staff-error-box").classList.add("hidden");
  $("add-staff-form").classList.remove("hidden");
  $("staff-invite-success").classList.add("hidden");
  state.addStaffPhotoBase64 = "";
  state.lastGeneratedInvite = null;
  const prev = $("staff-photo-preview");
  prev.innerHTML = "";
  prev.classList.add("hidden");
  $("add-staff-modal-backdrop").classList.remove("hidden");
  setTimeout(() => $("staff-input-name")?.focus(), 50);
}

function closeAddStaffModal() {
  $("add-staff-modal-backdrop").classList.add("hidden");
}

async function handleAddStaffSubmit(e) {
  e.preventDefault();
  const shop = state.activeShop;
  const user = state.user;
  if (!shop || !user) return;

  const errBox = $("add-staff-error-box");
  const showErr = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove("hidden");
  };
  errBox.classList.add("hidden");

  const staffName = ($("staff-input-name").value || "").trim();
  const staffMobile = ($("staff-input-mobile").value || "").trim();
  const staffEmail = ($("staff-input-email").value || "").trim().toLowerCase();

  if (staffName.length < 2 || staffName.length > 80) {
    showErr("Please enter the staff member's full name.");
    return;
  }
  if (staffMobile.length < 8 || staffMobile.length > 20 || staffMobile.replace(/\D/g, "").length < 8) {
    showErr("Please enter a valid mobile number (at least 8 digits).");
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staffEmail) || staffEmail.length > 160) {
    showErr("Please enter a valid Google email address for the staff member.");
    return;
  }

  const submitBtn = $("add-staff-submit-btn");
  submitBtn.disabled = true;
  submitBtn.textContent = "Generating...";

  try {
    const shopId = shop.shopId || shop.id;
    const shopName = String(shop.shopName || "My Merchant Shop").slice(0, 100);
    const inviteCode = `MM${randomAlphaNum(6)}`;
    const staffCode = `STF-${randomDigits(4)}`;

    const invitePayload = {
      inviteCode,
      staffCode,
      shopId,
      shopName,
      ownerUid: user.uid,
      staffName,
      staffMobile,
      staffEmail,
      role: "STAFF",
      status: "PENDING",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (state.addStaffPhotoBase64) {
      invitePayload.photoBase64 = state.addStaffPhotoBase64;
    }

    await setDoc(doc(db, "staffInvites", inviteCode), invitePayload);

    if (shop.staffEnabled === false) {
      await updateDoc(doc(db, "shops", shopId), {
        staffEnabled: true,
        updatedAt: serverTimestamp(),
      });
    }

    state.lastGeneratedInvite = invitePayload;
    $("invite-success-title").textContent = `Invite Ready for ${staffName}`;
    $("invite-generated-code").textContent = inviteCode;
    $("invite-generated-staffcode").textContent = `Staff ID: ${staffCode}`;
    $("add-staff-form").classList.add("hidden");
    $("staff-invite-success").classList.remove("hidden");
    showToast(`Staff invite ${inviteCode} created!`);
  } catch (err) {
    console.error("Create staff invite failed:", err);
    showErr(err?.message || "Could not create staff invite.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Generate Staff Invite";
  }
}

// ============================================================================
// HELP & SUPPORT MODAL (Email + Instagram Only)
// ============================================================================
function openSupportModal() {
  $("owner-dropdown")?.classList.add("hidden");
  closeMobileSidebar();
  $("support-modal-backdrop").classList.remove("hidden");
}

function closeSupportModal() {
  $("support-modal-backdrop").classList.add("hidden");
}

// ============================================================================
// LEGAL DOCUMENTS MODAL & PERMANENT ACCOUNT DELETION (DPDP 2023 / GDPR)
// ============================================================================
const LEGAL_DOCUMENTS = {
  privacy: {
    title: "Privacy Policy",
    subtitle: "My Merchant • Effective December 2026 • DPDP Act 2023 & GDPR Aligned",
    href: "./privacy.html",
    sections: [
      {
        title: "1. Overview & Legal Alignment",
        body: "My Merchant (Android App & Owner Web Dashboard) is operated by Sarfu Tech. Our data practices follow India's Digital Personal Data Protection (DPDP) Act, 2023 and GDPR principles of data minimization, transparency, security, and user-controlled erasure.",
      },
      {
        title: "2. Information We Collect",
        body: "• Account Identity: Google Sign-In name, verified email, Firebase UID, and owner mobile number.\n• Shop & Business Records: Shop profile, optional GSTIN, logo, UPI QR image, products, barcodes, stock ledger, invoices, purchases, expenses, and suppliers.\n• Customer & Staff Records: Names, optional mobile numbers, emails, and sales records entered by the Shop Owner (who acts as Data Fiduciary/Controller for customer and staff entries).\n• Camera Access: Used strictly on-device when scanning barcodes or capturing optional photos.",
      },
      {
        title: "3. How We Use & Protect Your Data",
        body: "• Authenticate securely via Google Sign-In & Firebase Authentication.\n• Sync live business records across Android and Web via Google Cloud Firestore protected by strict per-shop zero-trust security rules.\n• Process trials, manual subscription UTR verification, and support requests.\n• We NEVER sell, rent, or trade your data to advertisers or third-party brokers.",
      },
      {
        title: "4. Infrastructure & Internal Alerts",
        body: "• Google Firebase (Authentication & Cloud Firestore) provides HTTPS/TLS encrypted storage and access rules.\n• Limited onboarding and manual renewal UTR alert details (owner name, shop name, email/mobile, plan, UTR) may be sent to Sarfu Tech's internal support alert channel solely for account activation and payment verification.",
      },
      {
        title: "5. Permanent Account & Data Deletion",
        body: "You can permanently delete your entire account, owned shop(s), products, barcodes, sales, customers, suppliers, expenses, staff invites, subscription records, and profile anytime from Settings -> Delete My Account & All Data (Android or Web Dashboard), or by emailing smd640089@gmail.com.",
      },
      {
        title: "6. Contact & Grievance Officer",
        body: "Operator: Sarfu Tech (My Merchant)\nSupport & Grievance Email: smd640089@gmail.com (response within 72 hours)\nInstagram: @sarfu.tech",
      },
    ],
  },
  terms: {
    title: "Terms & Conditions",
    subtitle: "My Merchant • Effective December 2026",
    href: "./terms.html",
    sections: [
      {
        title: "1. Acceptance of Terms",
        body: "By signing in, creating a shop, or using My Merchant (Android App or Owner Web Dashboard), you confirm you are at least 18 years old and agree to these Terms & Conditions and our Privacy Policy.",
      },
      {
        title: "2. Permitted Business Use",
        body: "Sarfu Tech grants a limited, revocable license to use My Merchant for lawful retail inventory, POS billing, barcode printing, staff management, and reporting. Reverse engineering, security tampering, or unauthorized access to other shops is strictly prohibited.",
      },
      {
        title: "3. Merchant Tax, GST & Billing Responsibility",
        body: "The Shop Owner is solely responsible for invoice accuracy, GSTIN registration, applicable GST/tax calculation and filing, statutory bookkeeping, and legally compliant consumer receipts.",
      },
      {
        title: "4. Customer Consent & Staff Access",
        body: "Shop Owners must obtain valid customer consent before storing customer phone numbers or sending promotional messages under applicable privacy laws, and must promptly revoke deactivated staff accounts.",
      },
      {
        title: "5. Trials, Renewals & Account Deletion",
        body: "Eligible new shops receive a free trial; continued full access requires an active subscription plan verified via manual UTR review. You may permanently delete your account and cloud shop data anytime from Settings. Contact smd640089@gmail.com or @sarfu.tech for support.",
      },
      {
        title: "6. Service Availability & Liability",
        body: "My Merchant is provided on an \"as-is\" basis backed by Google Cloud Firestore. Sarfu Tech is not liable for indirect business losses, internet outages, merchant tax errors, or data permanently erased by the account holder.",
      },
    ],
  },
};

function openLegalModal(docKey = "privacy") {
  const docObj = LEGAL_DOCUMENTS[docKey] || LEGAL_DOCUMENTS.privacy;
  $("legal-modal-title").textContent = docObj.title;
  $("legal-modal-subtitle").textContent = docObj.subtitle;
  $("legal-modal-fullpage-link").setAttribute("href", docObj.href);
  $("legal-modal-body").innerHTML = docObj.sections
    .map(
      (s) => `
      <div class="legal-modal-section">
        <h4>${escapeHtml(s.title)}</h4>
        <p>${escapeHtml(s.body)}</p>
      </div>`
    )
    .join("");
  $("legal-modal-backdrop").classList.remove("hidden");
}

function closeLegalModal() {
  $("legal-modal-backdrop").classList.add("hidden");
}

function openDeleteAccountModal() {
  $("delete-account-error-box").classList.add("hidden");
  $("delete-account-error-box").textContent = "";
  $("delete-account-confirm-input").value = "";
  $("delete-account-submit-btn").disabled = true;
  $("delete-account-submit-btn").textContent = "Delete Account Forever";
  $("delete-account-modal-backdrop").classList.remove("hidden");
  setTimeout(() => $("delete-account-confirm-input")?.focus(), 40);
}

function closeDeleteAccountModal() {
  $("delete-account-modal-backdrop").classList.add("hidden");
}

async function deleteRefsInBatches(refs) {
  if (!refs || refs.length === 0) return;
  const CHUNK = 380;
  for (let i = 0; i < refs.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(i, i + CHUNK)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

async function handlePermanentDeleteAccount() {
  const user = auth.currentUser;
  if (!user) return;
  const typed = ($("delete-account-confirm-input").value || "").trim().toUpperCase();
  if (typed !== "DELETE") return;

  const submitBtn = $("delete-account-submit-btn");
  const cancelBtn = $("delete-account-cancel-btn");
  const errBox = $("delete-account-error-box");
  errBox.classList.add("hidden");
  submitBtn.disabled = true;
  cancelBtn.disabled = true;
  submitBtn.textContent = "Deleting All Cloud Data...";

  try {
    const uid = user.uid;
    await stopCameraBarcodeScanner();
    clearSubscriptions();

    // 1. Find all owned shops
    const ownedShopsSnap = await getDocs(query(collection(db, "shops"), where("ownerUid", "==", uid)));
    const ownedShopIds = new Set(ownedShopsSnap.docs.map((d) => d.id));

    // 2. Delete parent shops/{shopId} FIRST so isOwnerPurgingDeletedShop(existing()) unlocks
    if (ownedShopsSnap.docs.length > 0) {
      await deleteRefsInBatches(ownedShopsSnap.docs.map((d) => d.ref));
    }

    // 3. Delete subscription docs for owned shops
    for (const shopId of ownedShopIds) {
      try {
        await deleteDoc(doc(db, "subscriptions", shopId));
      } catch {
        // Ignore if doc does not exist
      }
    }

    // 4. Purge all owned shop-scoped collections
    if (ownedShopIds.size > 0) {
      const memberScopedCols = [
        "products",
        "productVariants",
        "sales",
        "saleItems",
        "payments",
        "purchases",
        "purchaseItems",
        "stockMovements",
        "suppliers",
        "customers",
        "expenses",
        "notifications",
        "auditLogs",
      ];
      for (const colName of memberScopedCols) {
        try {
          const snap = await getDocs(query(collection(db, colName), where("memberUids", "array-contains", uid)));
          const refs = snap.docs
            .filter((d) => {
              const data = d.data() || {};
              return data.ownerUid === uid && ownedShopIds.has(data.shopId);
            })
            .map((d) => d.ref);
          await deleteRefsInBatches(refs);
        } catch (colErr) {
          console.warn(`Purge skipped/partial on ${colName}:`, colErr);
        }
      }

      const ownerScopedCols = ["shopMembers", "staffInvites", "subscriptionRequests"];
      for (const colName of ownerScopedCols) {
        try {
          const snap = await getDocs(query(collection(db, colName), where("ownerUid", "==", uid)));
          await deleteRefsInBatches(snap.docs.map((d) => d.ref));
        } catch (colErr) {
          console.warn(`Purge skipped/partial on ${colName}:`, colErr);
        }
      }
    }

    // 5. Remove this user's own staff memberships (if any) and user profile doc
    try {
      const staffSnap = await getDocs(query(collection(db, "shopMembers"), where("staffUid", "==", uid)));
      await deleteRefsInBatches(staffSnap.docs.map((d) => d.ref));
    } catch {
      // Ignore if none
    }
    try {
      await deleteDoc(doc(db, "users", uid));
    } catch {
      // Ignore if already absent
    }

    // 6. Delete Firebase Auth account (with graceful re-auth fallback if recent login required)
    try {
      await deleteUser(user);
    } catch (authErr) {
      if (authErr?.code === "auth/requires-recent-login") {
        try {
          await reauthenticateWithPopup(user, googleProvider);
          await deleteUser(auth.currentUser);
        } catch {
          await signOut(auth);
        }
      } else {
        await signOut(auth);
      }
    }

    state.ownedShops = [];
    state.activeShop = null;
    state.staffInvites = [];
    state.barcodeQueue.clear();
    closeDeleteAccountModal();
    showScreen("auth");
    showToast("Your account and all shop data have been permanently deleted.");
  } catch (err) {
    errBox.textContent = err?.message || "Could not complete account deletion. Please try again.";
    errBox.classList.remove("hidden");
    submitBtn.disabled = false;
    submitBtn.textContent = "Delete Account Forever";
  } finally {
    cancelBtn.disabled = false;
  }
}

// ============================================================================
// EVENT BINDINGS
// ============================================================================
// Initialize theme label state on boot
applyTheme(isDarkTheme() ? "dark" : "light");

document.querySelectorAll(".theme-toggle-trigger").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    $("owner-dropdown")?.classList.add("hidden");
    toggleTheme();
  });
});

document.querySelectorAll(".support-open-trigger").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    openSupportModal();
  });
});

document.querySelectorAll(".legal-open-trigger").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openLegalModal(btn.dataset.legalDoc || "privacy");
  });
});

$("legal-modal-close").addEventListener("click", closeLegalModal);
$("legal-modal-ok-btn").addEventListener("click", closeLegalModal);
$("legal-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("legal-modal-backdrop")) closeLegalModal();
});

$("auth-consent-checkbox")?.addEventListener("change", () => {
  if ($("auth-consent-checkbox").checked) {
    $("auth-consent-box")?.classList.remove("error");
    $("auth-consent-error")?.classList.add("hidden");
  }
});

$("delete-account-confirm-input").addEventListener("input", (e) => {
  const ok = (e.target.value || "").trim().toUpperCase() === "DELETE";
  $("delete-account-submit-btn").disabled = !ok;
});
$("delete-account-modal-close").addEventListener("click", closeDeleteAccountModal);
$("delete-account-cancel-btn").addEventListener("click", closeDeleteAccountModal);
$("delete-account-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("delete-account-modal-backdrop")) closeDeleteAccountModal();
});
$("delete-account-submit-btn").addEventListener("click", handlePermanentDeleteAccount);

$("support-modal-close").addEventListener("click", closeSupportModal);
$("support-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("support-modal-backdrop")) closeSupportModal();
});
$("copy-support-email-btn").addEventListener("click", () => {
  copyTextToClipboard(SUPPORT_EMAIL, `Copied ${SUPPORT_EMAIL}`);
});

$("owner-google-signin-btn").addEventListener("click", () => handleOwnerSignIn("login"));
$("owner-create-shop-signin-btn").addEventListener("click", () => handleOwnerSignIn("create"));
$("onboard-switch-account-btn").addEventListener("click", handleSignOut);
$("create-shop-form").addEventListener("submit", (e) => {
  const onboardCheck = $("onboard-consent-checkbox");
  if (onboardCheck && !onboardCheck.checked) {
    e.preventDefault();
    const errBox = $("create-shop-error-box");
    errBox.textContent = "Please accept the Privacy Policy and Terms & Conditions to create your shop.";
    errBox.classList.remove("hidden");
    return;
  }
  handleCreateNewShop(e);
});
$("blocked-signout-btn").addEventListener("click", handleSignOut);
$("signout-btn").addEventListener("click", handleSignOut);

document.querySelectorAll(".nav-link[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    switchTab(target);
    if (target === "pos") {
      openPosWizard();
    }
  });
});

document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $("owner-dropdown").classList.add("hidden");
    const target = btn.dataset.jumpTab;
    if (target === "pos") {
      openPosWizard();
    } else {
      switchTab(target);
    }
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
    state.barcodeQueue.clear();
    attachShopListeners(selected);
    showToast(`Switched to ${selected.shopName || "Shop"}`);
  }
});

// Add Product triggers & events
$("quick-add-product-btn").addEventListener("click", () => openAddProductModal("manual"));
document.querySelectorAll(".open-add-product-manual").forEach((btn) => {
  btn.addEventListener("click", () => openAddProductModal("manual"));
});
document.querySelectorAll(".open-add-product-scan").forEach((btn) => {
  btn.addEventListener("click", () => openAddProductModal("scan"));
});
$("add-product-mode-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest(".mode-tab-btn");
  if (!btn) return;
  setAddProductMode(btn.dataset.addMode);
});
$("add-product-modal-close").addEventListener("click", closeAddProductModal);
$("add-product-cancel-btn").addEventListener("click", closeAddProductModal);
$("add-product-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("add-product-modal-backdrop")) closeAddProductModal();
});
$("add-variant-row-btn").addEventListener("click", () => {
  $("variant-rows-list").appendChild(createVariantRowEl());
});
$("add-product-form").addEventListener("submit", handleAddProductSubmit);

$("usb-barcode-lookup-btn").addEventListener("click", () => {
  handleScannedBarcodeLookup($("usb-barcode-input").value);
});
$("usb-barcode-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    handleScannedBarcodeLookup(e.target.value);
  }
});
$("start-camera-scan-btn").addEventListener("click", startWebCameraUi);
$("stop-camera-scan-btn").addEventListener("click", stopWebCameraUi);

$("prod-photo-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  const prev = $("prod-photo-preview");
  if (!file) {
    state.addProductPhotoBase64 = "";
    prev.innerHTML = "";
    prev.classList.add("hidden");
    return;
  }
  try {
    const raw = await compressImageFileToBase64(file, 480, 0.72);
    state.addProductPhotoBase64 = raw;
    prev.innerHTML = `<img src="data:image/jpeg;base64,${raw}" alt="Product preview" />`;
    prev.classList.remove("hidden");
  } catch (err) {
    showToast(err?.message || "Could not process image", true);
    e.target.value = "";
  }
});

// Barcode Print Studio events
$("barcode-format-select").addEventListener("change", (e) => {
  state.barcodeFormat = e.target.value;
  renderBarcodePrintTab();
});
["bc-opt-shop", "bc-opt-variant", "bc-opt-price"].forEach((id) => {
  $(id)?.addEventListener("change", renderBarcodePrintTab);
});
$("barcode-variant-search").addEventListener("input", (e) => {
  state.barcodeSearch = (e.target.value || "").trim();
  renderBarcodePrintTab();
});
$("bc-select-all-btn").addEventListener("click", () => {
  const q = state.barcodeSearch.toLowerCase();
  state.variants
    .filter(isVariantActive)
    .filter((v) => !q || String(v.productName || "").toLowerCase().includes(q) || String(v.barcode || "").toLowerCase().includes(q))
    .forEach((v) => {
      state.barcodeQueue.set(v.id, (state.barcodeQueue.get(v.id) || 0) + 1);
    });
  renderBarcodePrintTab();
});
$("bc-match-stock-btn").addEventListener("click", () => {
  state.barcodeQueue.clear();
  state.variants.filter(isVariantActive).forEach((v) => {
    const qty = Math.min(100, Math.max(0, Math.round(Number(v.quantity) || 0)));
    if (qty > 0) state.barcodeQueue.set(v.id, qty);
  });
  renderBarcodePrintTab();
});
$("bc-clear-btn").addEventListener("click", () => {
  state.barcodeQueue.clear();
  renderBarcodePrintTab();
});
$("print-barcodes-btn").addEventListener("click", handlePrintBarcodes);

// Add Staff events
$("open-add-staff-btn").addEventListener("click", openAddStaffModal);
$("add-staff-modal-close").addEventListener("click", closeAddStaffModal);
$("add-staff-cancel-btn").addEventListener("click", closeAddStaffModal);
$("add-staff-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("add-staff-modal-backdrop")) closeAddStaffModal();
});
$("add-staff-form").addEventListener("submit", handleAddStaffSubmit);
$("copy-invite-code-btn").addEventListener("click", () => {
  if (state.lastGeneratedInvite) {
    copyTextToClipboard(state.lastGeneratedInvite.inviteCode, "Invite code copied!");
  }
});
$("copy-invite-msg-btn").addEventListener("click", () => {
  if (state.lastGeneratedInvite) {
    copyTextToClipboard(buildStaffInviteShareText(state.lastGeneratedInvite), "Share message copied!");
  }
});
$("add-another-staff-btn").addEventListener("click", openAddStaffModal);

$("staff-photo-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  const prev = $("staff-photo-preview");
  if (!file) {
    state.addStaffPhotoBase64 = "";
    prev.innerHTML = "";
    prev.classList.add("hidden");
    return;
  }
  try {
    const raw = await compressImageFileToBase64(file, 360, 0.72);
    state.addStaffPhotoBase64 = raw;
    prev.innerHTML = `<img src="data:image/jpeg;base64,${raw}" alt="Staff preview" />`;
    prev.classList.remove("hidden");
  } catch (err) {
    showToast(err?.message || "Could not process photo", true);
    e.target.value = "";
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

  const isStaffSession = state.sessionRole === "STAFF";
  const sections = [];

  if (matchedProducts.length > 0) {
    const targetTab = isStaffSession ? "pos" : "products";
    sections.push(`
      <div class="search-results-group">
        <div class="search-group-head"><span>Products &amp; Stock</span><span>${matchedProducts.length}</span></div>
        ${matchedProducts
          .map((p) => {
            const pVars = state.variants.filter((v) => v.productId === p.id && isVariantActive(v));
            const stock = pVars.reduce((a, v) => a + Math.max(0, Number(v.quantity) || 0), 0);
            const price = pVars.length ? Number(pVars[0].sellingPrice) || Number(p.defaultSellingPrice) || 0 : Number(p.defaultSellingPrice) || 0;
            return `
              <button type="button" class="search-result-item" data-search-action="tab" data-target-tab="${targetTab}" data-set-query="${escapeHtml(p.name || raw)}">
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
        <div class="search-group-head"><span>${isStaffSession ? "My Bills" : "Bills &amp; Invoices"}</span><span>${matchedSales.length}</span></div>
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

  if (!isStaffSession && matchedStaff.length > 0) {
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

  if (!isStaffSession && matchedCustomers.length > 0) {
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

  if (!isStaffSession && matchedSuppliers.length > 0) {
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
$("quick-pos-btn")?.addEventListener("click", () => openPosWizard());
$("quick-barcode-btn").addEventListener("click", () => switchTab("barcodes"));
$("quick-export-btn").addEventListener("click", exportSalesCsv);
$("quick-settings-btn").addEventListener("click", () => switchTab("settings"));
$("export-sales-csv-btn").addEventListener("click", exportSalesCsv);
$("reports-export-btn").addEventListener("click", exportSalesCsv);

// POS Counter Launcher Buttons
$("pos-launcher-open-btn")?.addEventListener("click", () => openPosWizard({ step: 1 }));
$("pos-launcher-search-btn")?.addEventListener("click", () => openPosWizard({ step: 1 }));
$("pos-launcher-camera-btn")?.addEventListener("click", () => openPosWizard({ step: 1, autoStartCamera: true }));
$("pos-launcher-resume-btn")?.addEventListener("click", () => openPosWizard({ step: 2 }));

// Blurred POS Wizard Header, Stepper & Backdrop Events
$("pos-wizard-close-btn")?.addEventListener("click", () => {
  if (!state.posSubmitting) closePosWizard();
});
$("pos-wizard-backdrop")?.addEventListener("click", (e) => {
  if (e.target === $("pos-wizard-backdrop") && !state.posSubmitting) {
    closePosWizard();
  }
});
$("pos-wiz-stepper")?.addEventListener("click", (e) => {
  const pill = e.target.closest("[data-pos-step]");
  if (!pill || pill.disabled) return;
  setPosStep(Number(pill.dataset.posStep));
});
$("pos-cart-add-more-btn")?.addEventListener("click", () => setPosStep(1));

// Auth Role Switcher & Staff Activation Events
setAuthRoleMode(state.authRole);
$("auth-role-tabs")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-auth-role]");
  if (!btn) return;
  setAuthRoleMode(btn.dataset.authRole);
});
$("staff-activation-form")?.addEventListener("submit", handleStaffActivationSubmit);
$("staff-act-switch-owner-btn")?.addEventListener("click", () => {
  setAuthRoleMode("OWNER");
  if (state.user) {
    openCreateShopOnboarding(state.user);
  } else {
    showScreen("auth");
  }
});
$("staff-act-signout-btn")?.addEventListener("click", handleSignOut);

// Live Barcode POS Billing Events (Inside Step-by-Step Wizard)
$("pos-barcode-input")?.addEventListener("input", (e) => {
  state.posSearch = (e.target.value || "").trim();
  $("pos-barcode-clear-btn")?.classList.toggle("hidden", !state.posSearch);
  renderPosCatalog();
});
$("pos-barcode-input")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    handlePosBarcodeSubmit(e.target.value, false);
  }
});
$("pos-barcode-clear-btn")?.addEventListener("click", () => {
  state.posSearch = "";
  const inp = $("pos-barcode-input");
  if (inp) {
    inp.value = "";
    inp.focus();
  }
  $("pos-barcode-clear-btn")?.classList.add("hidden");
  renderPosCatalog();
});
$("pos-barcode-add-btn")?.addEventListener("click", () => {
  handlePosBarcodeSubmit($("pos-barcode-input")?.value || "", false);
});
$("pos-sound-toggle-btn")?.addEventListener("click", () => {
  state.posSoundEnabled = !state.posSoundEnabled;
  const btn = $("pos-sound-toggle-btn");
  if (btn) btn.textContent = state.posSoundEnabled ? "Beep: ON" : "Beep: OFF";
  if (state.posSoundEnabled) playPosBeep(false);
});
$("pos-camera-toggle-btn")?.addEventListener("click", startPosCameraScanner);
$("pos-camera-stop-btn")?.addEventListener("click", stopPosCameraScanner);
$("pos-clear-cart-btn")?.addEventListener("click", () => {
  if (state.posCart.length === 0) return;
  state.posCart = [];
  state.posDiscountInr = 0;
  state.posLastScannedInfo = null;
  state.posStep = 1;
  renderPosWizard();
  renderPosTab();
  renderAllBadges();
  showToast("Cart cleared");
});
$("pos-customer-select")?.addEventListener("change", (e) => {
  state.posCustomerId = e.target.value || "";
});
$("pos-quick-customer-toggle")?.addEventListener("click", () => {
  const box = $("pos-quick-customer-form");
  if (!box) return;
  box.classList.toggle("hidden");
  if (!box.classList.contains("hidden")) {
    setTimeout(() => $("pos-new-cust-name")?.focus(), 40);
  }
});
$("pos-new-cust-cancel")?.addEventListener("click", () => {
  $("pos-quick-customer-form")?.classList.add("hidden");
});
$("pos-new-cust-save")?.addEventListener("click", handlePosQuickAddCustomer);
$("pos-discount-input")?.addEventListener("input", (e) => {
  const raw = Math.max(0, Number(e.target.value) || 0);
  state.posDiscountInr = raw;
  renderPosWizard();
});
$("pos-final-price-input")?.addEventListener("input", (e) => {
  const summary = computePosCartSummary();
  const desiredFinal = Math.max(0, Number(e.target.value) || 0);
  const neededDiscount = Math.max(0, Math.round(summary.subtotal - desiredFinal));
  state.posDiscountInr = Math.min(neededDiscount, summary.maxDiscountAllowed, summary.subtotal);
  renderPosWizard();
});
$("pos-payment-tabs")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pay-method]");
  if (!btn) return;
  state.posPaymentMethod = btn.dataset.payMethod === "QR" ? "QR" : "CASH";
  renderPosWizard();
});
$("pos-cash-received-input")?.addEventListener("input", (e) => {
  state.posCashReceived = e.target.value;
  renderPosPaymentScene(computePosCartSummary());
});

$("detail-modal-close").addEventListener("click", closeModal);
$("detail-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === $("detail-modal-backdrop")) closeModal();
});

// Close any open modal with Escape key
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (state.posWizardOpen && !state.posSubmitting) {
    closePosWizard();
    return;
  }
  if (!$("legal-modal-backdrop").classList.contains("hidden")) closeLegalModal();
  if (!$("delete-account-modal-backdrop").classList.contains("hidden")) closeDeleteAccountModal();
  if (!$("add-product-modal-backdrop").classList.contains("hidden")) closeAddProductModal();
  if (!$("add-staff-modal-backdrop").classList.contains("hidden")) closeAddStaffModal();
  if (!$("support-modal-backdrop").classList.contains("hidden")) closeSupportModal();
  if (!$("detail-modal-backdrop").classList.contains("hidden")) closeModal();
});
