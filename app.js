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
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import {
  FIREBASE_CONFIG,
  FIRESTORE_DATABASE_ID,
  ALLOWED_ADMIN_EMAIL,
  AUTHORIZED_ADMIN_LABEL,
  APP_CONFIG_DOC_ID,
  PUBLIC_RELEASES_COLLECTION,
  DEFAULT_APP_CONFIG,
  OWNBAZAAR_DATABASE_ID,
  OWNBAZAAR_CONFIG_DOC_ID,
  OWNBAZAAR_COLLECTIONS,
  DEFAULT_OWNBAZAAR_CONFIG,
} from "./firebase-config.js";

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (Asia/Kolkata)
const MAX_QR_BASE64_LEN = 340_000; // Safely below 450,000 firestore.rules cap
const MAX_ICON_BASE64_LEN = 160_000; // Safely below 220,000 firestore.rules cap
const VASTRAOS_TABS = new Set(["overview", "approvals", "billing", "shops", "system"]);
const OWNBAZAAR_TABS = new Set([
  "ob-overview",
  "ob-approvals",
  "ob-billing",
  "ob-stores",
  "ob-orders",
  "ob-system",
]);

// Initialize dedicated named Firebase App so Owner Web Dashboard logins on the same origin never disturb Admin Auth
const firebaseApp = initializeApp(FIREBASE_CONFIG, "sarfu-tech-admin-console");
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp, FIRESTORE_DATABASE_ID);
const obDb = getFirestore(firebaseApp, OWNBAZAAR_DATABASE_ID);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// Application State
const state = {
  user: null,
  viewingStorefront: false,
  activeTab: "hub",
  appConfig: { ...DEFAULT_APP_CONFIG },
  appConfigLoaded: false,
  pendingQrBase64: "",
  requests: [],
  shops: [],
  subscriptions: new Map(), // shopId -> sub doc
  users: new Map(), // uid -> user doc
  publicReleases: [],
  storeFilter: "ALL",
  storeSearch: "",
  utrFilter: "PENDING",
  utrSearch: "",
  shopFilter: "ALL",
  shopSearch: "",
  extendShopId: null,
  extendTargetApp: "MY_MERCHANT", // "MY_MERCHANT" | "OWNBAZAAR"
  manageMode: "monthly", // "monthly" | "paid-days" | "trial-days"
  pendingReleaseIconBase64: "",
  pendingConfirmAction: null,
  unsubscribers: [],
  publicUnsubscriber: null,

  // OwnBazaar Live State (Separate Named Firestore Database)
  obConfig: { ...DEFAULT_OWNBAZAAR_CONFIG },
  obConfigLoaded: false,
  obPendingQrBase64: "",
  obSyncError: "",
  obRequests: [],
  obCancelCollectionReqs: [],
  obCancelAltCollectionReqs: [],
  obStores: [],
  obProducts: [],
  obOrders: [],
  obSubscriptions: new Map(), // storeId -> sub doc
  obUsers: new Map(), // uid -> user doc
  obUtrFilter: "PENDING",
  obUtrSearch: "",
  obStoreFilter: "ALL",
  obStoreSearch: "",
  obOrderFilter: "ALL",
  obOrderSearch: "",
  obAlertsSeeded: { stores: false, requests: false, cancels: false },
};

// DOM References
const $ = (id) => document.getElementById(id);

const els = {
  // Top-Level Views & Public Storefront
  publicView: $("public-view"),
  appShell: $("app-shell"),
  openAdminLoginBtn: $("open-admin-login-btn"),
  returnAdminBtn: $("return-admin-btn"),
  sidebarViewStoreBtn: $("sidebar-view-store-btn"),
  topbarViewStoreBtn: $("topbar-view-store-btn"),
  storeTotalCount: $("store-total-count"),
  storeFilterPills: $("store-filter-pills"),
  storeCountAll: $("store-count-all"),
  storeCountApp: $("store-count-app"),
  storeCountGame: $("store-count-game"),
  storeCountTool: $("store-count-tool"),
  storeSearchInput: $("store-search-input"),
  publicReleasesGrid: $("public-releases-grid"),
  storeYear: $("store-year"),

  // Admin Login Modal
  adminLoginModal: $("admin-login-modal"),
  authErrorBox: $("auth-error-box"),
  unauthorizedDomainGuide: $("unauthorized-domain-guide"),
  currentHostnameCode: $("current-hostname-code"),
  copyHostnameBtn: $("copy-hostname-btn"),
  googleSigninBtn: $("google-signin-btn"),
  googleSigninLabel: $("google-signin-label"),

  // Shell & Topbar
  signoutBtn: $("signout-btn"),
  topbarBackHubBtn: $("topbar-back-hub-btn"),
  vastraosSubnav: $("vastraos-subnav"),
  ownbazaarSubnav: $("ownbazaar-subnav"),
  subnavPendingBadge: $("subnav-pending-badge"),
  obSubnavPendingBadge: $("ob-subnav-pending-badge"),
  pageTitle: $("page-title"),
  topbarMaintChip: $("topbar-maint-chip"),
  navPendingBadge: $("nav-pending-badge"),
  mobilePendingBadge: $("mobile-pending-badge"),
  obNavPendingBadge: $("ob-nav-pending-badge"),
  obMobilePendingBadge: $("ob-mobile-pending-badge"),
  obNavStoresCount: $("ob-nav-stores-count"),
  obNavOrdersCount: $("ob-nav-orders-count"),
  obNavMaintDot: $("ob-nav-maint-dot"),
  navShopsCount: $("nav-shops-count"),
  navReleasesCount: $("nav-releases-count"),
  navTgDot: $("nav-tg-dot"),
  navMaintDot: $("nav-maint-dot"),
  adminAvatar: $("admin-avatar"),
  adminDisplayName: $("admin-display-name"),
  adminEmailLabel: $("admin-email-label"),
  toastContainer: $("toast-container"),

  // Sarfu Hub
  hubTotalEarnings: $("hub-total-earnings"),
  hubEarningsSub: $("hub-earnings-sub"),
  hubTelegramChip: $("hub-telegram-chip"),
  hubTgDot: $("hub-tg-dot"),
  hubTgLabel: $("hub-tg-label"),
  hubMetricPending: $("hub-metric-pending"),
  hubMetricPaid: $("hub-metric-paid"),
  hubMetricTrial: $("hub-metric-trial"),
  hubMetricReleases: $("hub-metric-releases"),
  slotVastraShops: $("slot-vastra-shops"),
  slotVastraPending: $("slot-vastra-pending"),
  slotVastraTrial: $("slot-vastra-trial"),
  slotObStores: $("slot-ob-stores"),
  slotObOrders: $("slot-ob-orders"),
  slotObPending: $("slot-ob-pending"),
  slotObCancelWrap: $("slot-ob-cancel-wrap"),
  slotObCancels: $("slot-ob-cancels"),
  slotObTrial: $("slot-ob-trial"),
  slotReleasesLive: $("slot-releases-live"),

  // VastraOS Overview
  kpiPending: $("kpi-pending"),
  kpiActivePaid: $("kpi-active-paid"),
  kpiActiveTrial: $("kpi-active-trial"),
  kpiTrialSub: $("kpi-trial-sub"),
  kpiExpired: $("kpi-expired"),
  kpiRevenue: $("kpi-revenue"),
  kpiRevenueSub: $("kpi-revenue-sub"),
  overviewPendingList: $("overview-pending-list"),
  overviewConfigSummary: $("overview-config-summary"),

  // UTR Approvals
  utrFilterPills: $("utr-filter-pills"),
  utrSearchInput: $("utr-search-input"),
  utrRequestsList: $("utr-requests-list"),
  countReqPending: $("count-req-pending"),
  countReqApproved: $("count-req-approved"),
  countReqRejected: $("count-req-rejected"),
  countReqAll: $("count-req-all"),

  // Billing, Trial & QR
  billingForm: $("billing-form"),
  cfgUpiId: $("cfg-upi-id"),
  cfgUpiName: $("cfg-upi-name"),
  cfgPlanPrice: $("cfg-plan-price"),
  cfgHalfYearlyPrice: $("cfg-halfyearly-price"),
  cfgYearlyPrice: $("cfg-yearly-price"),
  cfgWebDashboardUrl: $("cfg-web-dashboard-url"),
  cfgTrialDays: $("cfg-trial-days"),
  cfgInstructions: $("cfg-instructions"),
  qrDropzone: $("qr-dropzone"),
  qrFileInput: $("qr-file-input"),
  qrPickBtn: $("qr-pick-btn"),
  qrClearBtn: $("qr-clear-btn"),
  qrUploadPreviewWrap: $("qr-upload-preview-wrap"),
  qrUploadPreviewImg: $("qr-upload-preview-img"),
  qrSizeHint: $("qr-size-hint"),
  billingLastUpdated: $("billing-last-updated"),
  saveBillingBtn: $("save-billing-btn"),
  previewPriceTitle: $("preview-price-title"),
  previewTrialLabel: $("preview-trial-label"),
  previewPayeeName: $("preview-payee-name"),
  previewUpiId: $("preview-upi-id"),
  previewQrImg: $("preview-qr-img"),
  previewQrEmpty: $("preview-qr-empty"),
  previewInstructions: $("preview-instructions"),

  // Shops
  shopFilterPills: $("shop-filter-pills"),
  shopSearchInput: $("shop-search-input"),
  shopsTableBody: $("shops-table-body"),
  shopsEmptyState: $("shops-empty-state"),
  countShopAll: $("count-shop-all"),
  countShopActive: $("count-shop-active"),
  countShopTrial: $("count-shop-trial"),
  countShopPending: $("count-shop-pending"),
  countShopExpired: $("count-shop-expired"),
  countShopSuspended: $("count-shop-suspended"),

  // System & Updates
  systemForm: $("system-form"),
  sysMaintToggle: $("sys-maint-toggle"),
  maintWarningBanner: $("maint-warning-banner"),
  sysMaintMsg: $("sys-maint-msg"),
  sysLatestCode: $("sys-latest-code"),
  sysLatestName: $("sys-latest-name"),
  sysMinCode: $("sys-min-code"),
  sysUpdateUrl: $("sys-update-url"),
  sysUpdateNotes: $("sys-update-notes"),
  saveSystemBtn: $("save-system-btn"),

  // Global Releases & Instant APK Link Publisher
  releaseForm: $("release-form"),
  releaseFormTitle: $("release-form-title"),
  releaseResetBtn: $("release-reset-btn"),
  relEditId: $("rel-edit-id"),
  relProjectSlot: $("rel-project-slot"),
  relCategory: $("rel-category"),
  relAppName: $("rel-app-name"),
  relFileSize: $("rel-file-size"),
  relVersionName: $("rel-version-name"),
  relVersionCode: $("rel-version-code"),
  relDownloadUrl: $("rel-download-url"),
  relUrlHint: $("rel-url-hint"),
  relIconFileInput: $("rel-icon-file-input"),
  relIconPreview: $("rel-icon-preview"),
  relIconPickBtn: $("rel-icon-pick-btn"),
  relIconClearBtn: $("rel-icon-clear-btn"),
  relNotes: $("rel-notes"),
  relPublishedToggle: $("rel-published-toggle"),
  relSyncVastraRow: $("rel-sync-vastra-row"),
  relSyncTitle: $("rel-sync-title"),
  relSyncHelp: $("rel-sync-help"),
  relSyncVastraToggle: $("rel-sync-vastra-toggle"),
  relSaveBtn: $("rel-save-btn"),
  adminReleasesList: $("admin-releases-list"),

  // Universal Live Alerts 24/7 Drawer
  heroTelegramChip: $("hero-telegram-chip"),
  heroTgDot: $("hero-tg-dot"),
  heroTgLabel: $("hero-tg-label"),
  tgTriggerStatusPill: $("tg-trigger-status-pill"),
  telegramForm: $("telegram-form"),
  tgStatusPill: $("tg-status-pill"),
  tgWebhookUrl: $("tg-webhook-url"),
  tgAdminUrl: $("tg-admin-url"),
  tgUseCurrentUrlBtn: $("tg-use-current-url-btn"),
  tgAdminEmail: $("tg-admin-email"),
  tgNotifyNewAccount: $("tg-notify-new-account"),
  tgNotifyUtrSubmit: $("tg-notify-utr-submit"),
  tgNotifyCancelRequest: $("tg-notify-cancel-request"),
  tgGmailScriptCode: $("tg-gmail-script-code"),
  tgCopyScriptBtn: $("tg-copy-script-btn"),
  tgTestBtn: $("tg-test-btn"),
  saveTelegramBtn: $("save-telegram-btn"),

  // Modals
  receiptModal: $("receipt-modal"),
  receiptModalImg: $("receipt-modal-img"),
  receiptModalError: $("receipt-modal-error"),
  receiptModalMeta: $("receipt-modal-meta"),
  receiptModalOpenBtn: $("receipt-modal-open-btn"),
  receiptModalDownloadBtn: $("receipt-modal-download-btn"),
  extendModal: $("extend-modal"),
  extendShopForm: $("extend-shop-form"),
  extendShopDesc: $("extend-shop-desc"),
  extendCurrentSummary: $("extend-current-summary"),
  shopManageTabs: $("shop-manage-tabs"),
  extendMonthsInput: $("extend-months-input"),
  paidExactDaysInput: $("paid-exact-days-input"),
  paidExpireNowBtn: $("paid-expire-now-btn"),
  trialExactDaysInput: $("trial-exact-days-input"),
  extendExpiryPreview: $("extend-expiry-preview"),
  extendNoteInput: $("extend-note-input"),
  confirmExtendBtn: $("confirm-extend-btn"),
  confirmModal: $("confirm-modal"),
  confirmModalTitle: $("confirm-modal-title"),
  confirmModalMessage: $("confirm-modal-message"),
  confirmModalOk: $("confirm-modal-ok"),

  // OwnBazaar Overview
  obSyncBanner: $("ob-sync-banner"),
  obCancelAlertBanner: $("ob-cancel-alert-banner"),
  obCancelBannerTitle: $("ob-cancel-banner-title"),
  obCancelBannerSub: $("ob-cancel-banner-sub"),
  obCancelBannerBtn: $("ob-cancel-banner-btn"),
  obKpiRevenue: $("ob-kpi-revenue"),
  obKpiRevenueSub: $("ob-kpi-revenue-sub"),
  obHeroTelegramChip: $("ob-hero-telegram-chip"),
  obHeroTgDot: $("ob-hero-tg-dot"),
  obHeroTgLabel: $("ob-hero-tg-label"),
  obKpiPending: $("ob-kpi-pending"),
  obKpiActivePaid: $("ob-kpi-active-paid"),
  obKpiActiveTrial: $("ob-kpi-active-trial"),
  obKpiTrialSub: $("ob-kpi-trial-sub"),
  obKpiOrders: $("ob-kpi-orders"),
  obKpiOrdersSub: $("ob-kpi-orders-sub"),
  obOverviewPendingList: $("ob-overview-pending-list"),
  obOverviewConfigSummary: $("ob-overview-config-summary"),

  // OwnBazaar UTR Approvals
  obUtrFilterPills: $("ob-utr-filter-pills"),
  obUtrSearchInput: $("ob-utr-search-input"),
  obUtrRequestsList: $("ob-utr-requests-list"),
  obCountReqPending: $("ob-count-req-pending"),
  obCountReqCancel: $("ob-count-req-cancel"),
  obCountReqApproved: $("ob-count-req-approved"),
  obCountReqRejected: $("ob-count-req-rejected"),
  obCountReqAll: $("ob-count-req-all"),

  // OwnBazaar Billing, Trial & QR
  obBillingForm: $("ob-billing-form"),
  obCfgUpiId: $("ob-cfg-upi-id"),
  obCfgUpiName: $("ob-cfg-upi-name"),
  obCfgPlanPrice: $("ob-cfg-plan-price"),
  obCfgHalfYearlyPrice: $("ob-cfg-halfyearly-price"),
  obCfgYearlyPrice: $("ob-cfg-yearly-price"),
  obCfgStorefrontUrl: $("ob-cfg-storefront-url"),
  obCfgSellerWebUrl: $("ob-cfg-seller-web-url"),
  obCfgTrialDays: $("ob-cfg-trial-days"),
  obCfgInstructions: $("ob-cfg-instructions"),
  obQrDropzone: $("ob-qr-dropzone"),
  obQrFileInput: $("ob-qr-file-input"),
  obQrPickBtn: $("ob-qr-pick-btn"),
  obQrClearBtn: $("ob-qr-clear-btn"),
  obQrUploadPreviewWrap: $("ob-qr-upload-preview-wrap"),
  obQrUploadPreviewImg: $("ob-qr-upload-preview-img"),
  obQrSizeHint: $("ob-qr-size-hint"),
  obBillingLastUpdated: $("ob-billing-last-updated"),
  obSaveBillingBtn: $("ob-save-billing-btn"),
  obPreviewPriceTitle: $("ob-preview-price-title"),
  obPreviewTrialLabel: $("ob-preview-trial-label"),
  obPreviewPayeeName: $("ob-preview-payee-name"),
  obPreviewUpiId: $("ob-preview-upi-id"),
  obPreviewQrImg: $("ob-preview-qr-img"),
  obPreviewQrEmpty: $("ob-preview-qr-empty"),
  obPreviewInstructions: $("ob-preview-instructions"),

  // OwnBazaar Online Stores
  obStoreFilterPills: $("ob-store-filter-pills"),
  obStoreSearchInput: $("ob-store-search-input"),
  obStoresTableBody: $("ob-stores-table-body"),
  obStoresEmptyState: $("ob-stores-empty-state"),
  obCountStoreAll: $("ob-count-store-all"),
  obCountStoreActive: $("ob-count-store-active"),
  obCountStoreTrial: $("ob-count-store-trial"),
  obCountStorePending: $("ob-count-store-pending"),
  obCountStoreExpired: $("ob-count-store-expired"),
  obCountStoreSuspended: $("ob-count-store-suspended"),

  // OwnBazaar Live Orders
  obOrderFilterPills: $("ob-order-filter-pills"),
  obOrderSearchInput: $("ob-order-search-input"),
  obOrdersTableBody: $("ob-orders-table-body"),
  obOrdersEmptyState: $("ob-orders-empty-state"),
  obCountOrderAll: $("ob-count-order-all"),
  obCountOrderPending: $("ob-count-order-pending"),
  obCountOrderConfirmed: $("ob-count-order-confirmed"),
  obCountOrderDelivered: $("ob-count-order-delivered"),
  obCountOrderCancelled: $("ob-count-order-cancelled"),

  // OwnBazaar System & Updates
  obTgTriggerStatusPill: $("ob-tg-trigger-status-pill"),
  obSystemForm: $("ob-system-form"),
  obSysMaintToggle: $("ob-sys-maint-toggle"),
  obMaintWarningBanner: $("ob-maint-warning-banner"),
  obSysMaintMsg: $("ob-sys-maint-msg"),
  obSysLatestCode: $("ob-sys-latest-code"),
  obSysLatestName: $("ob-sys-latest-name"),
  obSysMinCode: $("ob-sys-min-code"),
  obSysUpdateUrl: $("ob-sys-update-url"),
  obSysUpdateNotes: $("ob-sys-update-notes"),
  obSaveSystemBtn: $("ob-save-system-btn"),
};

if (els.storeYear) {
  els.storeYear.textContent = String(new Date().getFullYear());
}

// ============================================================================
// Utilities
// ============================================================================

function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-8px)";
    toast.style.transition = "opacity 0.2s, transform 0.2s";
    setTimeout(() => toast.remove(), 220);
  }, type === "error" ? 4400 : 2900);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toBase64ImageSrc(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // Support direct HTTPS/HTTP URLs (e.g. Firebase Storage / Cloudinary / ImgBB)
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Support existing data:image/... URIs (strip stray Android Base64 line breaks)
  if (trimmed.startsWith("data:image/")) {
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx === -1) return trimmed;
    const header = trimmed.slice(0, commaIdx + 1);
    const body = trimmed.slice(commaIdx + 1).replace(/\s+/g, "");
    return header + body;
  }
  // Support raw Base64 strings (strip \r\n\s from Android Base64.DEFAULT)
  const cleanB64 = trimmed.replace(/\s+/g, "");
  if (cleanB64.length < 32) return "";
  let mime = "image/jpeg";
  if (cleanB64.startsWith("iVBOR")) mime = "image/png";
  else if (cleanB64.startsWith("UklGR")) mime = "image/webp";
  else if (cleanB64.startsWith("R0lGOD")) mime = "image/gif";
  return `data:${mime};base64,${cleanB64}`;
}

/**
 * Extracts payment screenshot / proof image (Base64 OR HTTPS URL) from any request doc,
 * supporting all common field names used across My Merchant & OwnBazaar versions.
 */
function extractReceiptProof(req) {
  if (!req || typeof req !== "object") return "";
  const knownKeys = [
    "receiptBase64",
    "receiptImageBase64",
    "screenshotBase64",
    "paymentScreenshotBase64",
    "proofBase64",
    "paymentProofBase64",
    "proofImageBase64",
    "imageBase64",
    "photoBase64",
    "receiptUrl",
    "receiptImageUrl",
    "screenshotUrl",
    "paymentScreenshotUrl",
    "proofUrl",
    "paymentProofUrl",
    "proofImageUrl",
    "imageUrl",
    "photoUrl",
    "screenshot",
    "paymentScreenshot",
    "paymentProof",
    "proofImage",
    "receiptImage",
    "receiptPhoto",
    "receipt",
    "proof",
    "attachmentUrl",
    "attachment",
  ];
  for (const key of knownKeys) {
    const val = req[key];
    if (typeof val === "string" && val.trim().length > 10) {
      const src = toBase64ImageSrc(val);
      if (src) return src;
    }
  }
  // Fallback scan: detect any custom photo/proof/screenshot key dynamically
  for (const [key, val] of Object.entries(req)) {
    if (typeof val !== "string") continue;
    if (!/(receipt|screenshot|proof|photo|image|slip|attach)/i.test(key)) continue;
    const t = val.trim();
    if (/^https?:\/\//i.test(t) || t.startsWith("data:image/") || t.length >= 120) {
      const src = toBase64ImageSrc(t);
      if (src) return src;
    }
  }
  return "";
}

function openReceiptLightbox(src, metaText) {
  if (!src) return;
  if (els.receiptModalError) els.receiptModalError.classList.add("hidden");
  els.receiptModalImg.classList.remove("hidden");
  els.receiptModalImg.onerror = () => {
    els.receiptModalImg.classList.add("hidden");
    if (els.receiptModalError) els.receiptModalError.classList.remove("hidden");
  };
  els.receiptModalImg.src = src;
  els.receiptModalMeta.textContent = metaText || "";
  if (els.receiptModalOpenBtn) {
    if (/^https?:\/\//i.test(src)) {
      els.receiptModalOpenBtn.href = src;
      els.receiptModalOpenBtn.classList.remove("hidden");
    } else {
      els.receiptModalOpenBtn.classList.add("hidden");
    }
  }
  if (els.receiptModalDownloadBtn) {
    els.receiptModalDownloadBtn.href = src;
    els.receiptModalDownloadBtn.classList.remove("hidden");
  }
  openModal("receipt-modal");
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return ts;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds) return ts.seconds * 1000;
  return 0;
}

function formatDateTime(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatDateShortIst(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatFirestoreError(err) {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "");
  if (
    code.includes("resource-exhausted") ||
    /resource_exhausted|quota|daily write units/i.test(msg)
  ) {
    return "Firebase Spark daily free write quota was reached earlier. It automatically resets daily at 1:30 PM IST (link-based APK publishing now uses almost 0 quota).";
  }
  if (code.includes("permission-denied") || /missing or insufficient permissions/i.test(msg)) {
    return "Permission denied — please sign out & sign back in with your authorized Sarfu Tech admin account.";
  }
  if (code.includes("unavailable") || /network|offline/i.test(msg)) {
    return "Network unavailable — check your internet connection and try again.";
  }
  return msg || "Unexpected sync error. Please retry.";
}

/**
 * Normalizes Google Drive & Dropbox share URLs into 1-tap direct APK downloads
 * and strictly enforces https:// links.
 */
function normalizeDirectDownloadUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return "";

  // Google Drive: /file/d/<ID>, /open?id=<ID>, /uc?id=<ID>
  const driveFileMatch = url.match(/^https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (driveFileMatch?.[1]) {
    return `https://drive.usercontent.google.com/download?id=${driveFileMatch[1]}&export=download&confirm=t`;
  }
  const driveOpenMatch = url.match(/^https:\/\/drive\.google\.com\/(?:open|uc)\?.*id=([a-zA-Z0-9_-]+)/i);
  if (driveOpenMatch?.[1]) {
    return `https://drive.usercontent.google.com/download?id=${driveOpenMatch[1]}&export=download&confirm=t`;
  }

  // Dropbox: convert preview dl=0 to direct download dl=1
  if (/^https:\/\/(?:www\.)?dropbox\.com\//i.test(url)) {
    try {
      const parsed = new URL(url);
      parsed.searchParams.delete("raw");
      parsed.searchParams.set("dl", "1");
      return parsed.toString();
    } catch {
      return url;
    }
  }

  return url;
}

function isSafeHttpsUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url || !url.startsWith("https://")) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function nextFirstOfMonthIstMillis(baseMillis = Date.now(), monthsToAdd = 1) {
  const safeMonths = Math.max(1, Math.min(120, Math.round(Number(monthsToAdd) || 1)));
  const ist = new Date(baseMillis + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + safeMonths, 1, 0, 0, 0) - IST_OFFSET_MS;
}

function formatInr(amount) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString("en-IN")}`;
}

function clampTrialDays(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 7;
  return Math.max(0, Math.min(90, n));
}

function computeEffectiveStatus(sub, now = Date.now()) {
  if (!sub) return "NO_SUB";
  if (sub.status === "SUSPENDED") return "SUSPENDED";
  if (sub.status === "PAYMENT_PENDING") return "PAYMENT_PENDING";
  const paidExp = Number(sub.paidExpiryMillis || 0);
  const trialExp = Number(sub.trialExpiryMillis || 0);
  if (paidExp > now) {
    const daysLeft = Math.floor((paidExp - now) / DAY_MS);
    return daysLeft <= 3 ? "EXPIRING_SOON" : "ACTIVE";
  }
  if (paidExp > 0 && paidExp <= now) return "EXPIRED";
  if (trialExp > now) {
    const daysLeft = Math.floor((trialExp - now) / DAY_MS);
    return daysLeft <= 2 ? "EXPIRING_SOON" : "TRIAL_ACTIVE";
  }
  return "TRIAL_EXPIRED";
}

function statusPillHtml(status) {
  const label = String(status || "UNKNOWN").replace(/_/g, " ");
  let cls = "pill-neutral";
  if (status === "ACTIVE" || status === "APPROVED") cls = "pill-success";
  else if (status === "TRIAL_ACTIVE") cls = "pill-primary";
  else if (status === "PAYMENT_PENDING" || status === "PENDING" || status === "EXPIRING_SOON")
    cls = "pill-warning";
  else if (
    status === "EXPIRED" ||
    status === "TRIAL_EXPIRED" ||
    status === "SUSPENDED" ||
    status === "REJECTED" ||
    status === "CANCELLED" ||
    status === "CANCEL_REQUESTED"
  )
    cls = "pill-danger";
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}

function computeFallbackStatus(sub, now = Date.now()) {
  const paidExp = Number(sub?.paidExpiryMillis || 0);
  const trialExp = Number(sub?.trialExpiryMillis || 0);
  if (paidExp > now) return "ACTIVE";
  if (paidExp > 0) return "EXPIRED";
  if (trialExp > now) return "TRIAL_ACTIVE";
  return "TRIAL_EXPIRED";
}

function slugifyId(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// ============================================================================
// Theme Toggle
// ============================================================================

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem("vastraos_admin_theme", next);
  } catch {}
}

document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
  btn.addEventListener("click", toggleTheme);
});

// ============================================================================
// View Switching (Public Storefront <-> Sarfu Admin) & Tab Navigation
// ============================================================================

const TAB_TITLES = {
  hub: "Sarfu Tech Hub",
  releases: "App & Game Releases",
  overview: "My Merchant Overview",
  approvals: "My Merchant UTR Approvals",
  billing: "My Merchant Billing & Trial",
  shops: "My Merchant All Shops",
  system: "My Merchant System & Updates",
  "ob-overview": "OwnBazaar Overview",
  "ob-approvals": "OwnBazaar UTR Approvals",
  "ob-billing": "OwnBazaar Billing & Trial",
  "ob-stores": "OwnBazaar Online Stores",
  "ob-orders": "OwnBazaar Live Orders",
  "ob-system": "OwnBazaar System & Updates",
};

function syncMainViewVisibility() {
  const isAdmin = Boolean(state.user);
  const showAdmin = isAdmin && !state.viewingStorefront;

  els.publicView.classList.toggle("hidden", showAdmin);
  els.appShell.classList.toggle("hidden", !showAdmin);
  els.openAdminLoginBtn.classList.toggle("hidden", isAdmin);
  els.returnAdminBtn.classList.toggle("hidden", !isAdmin);
}

function switchTab(tab) {
  const safeTab = TAB_TITLES[tab] ? tab : "hub";
  state.activeTab = safeTab;
  els.pageTitle.textContent = TAB_TITLES[safeTab];

  document.querySelectorAll(".tab-panel").forEach((el) => el.classList.remove("active"));
  const target = $(`tab-${safeTab}`);
  if (target) target.classList.add("active");

  const inVastra = VASTRAOS_TABS.has(safeTab);
  const inOwnBazaar = OWNBAZAAR_TABS.has(safeTab);
  els.vastraosSubnav.classList.toggle("hidden", !inVastra);
  if (els.ownbazaarSubnav) els.ownbazaarSubnav.classList.toggle("hidden", !inOwnBazaar);
  els.topbarBackHubBtn.classList.toggle("hidden", safeTab === "hub");

  document.querySelectorAll(".sidebar-nav [data-tab], .project-subnav [data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === safeTab);
  });

  document.querySelectorAll(".mobile-nav [data-tab]").forEach((btn) => {
    const t = btn.dataset.tab;
    const isActive =
      t === safeTab || (t === "overview" && inVastra) || (t === "ob-overview" && inOwnBazaar);
    btn.classList.toggle("active", isActive);
  });

  if (window.innerWidth <= 820) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

document.querySelectorAll("[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.querySelectorAll("[data-goto-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.gotoTab));
});

els.topbarBackHubBtn.addEventListener("click", () => switchTab("hub"));

els.openAdminLoginBtn.addEventListener("click", () => {
  clearAuthErrors();
  openModal("admin-login-modal");
});

els.returnAdminBtn.addEventListener("click", () => {
  state.viewingStorefront = false;
  syncMainViewVisibility();
});

[els.sidebarViewStoreBtn, els.topbarViewStoreBtn].forEach((btn) => {
  if (!btn) return;
  btn.addEventListener("click", () => {
    state.viewingStorefront = true;
    syncMainViewVisibility();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
});

// Interactive Overview KPI tiles jump straight to filtered tabs
document.querySelectorAll("[data-kpi-jump]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const [tab, filter] = String(btn.dataset.kpiJump || "").split(":");
    if (tab === "approvals" && filter) {
      state.utrFilter = filter;
      state.utrSearch = "";
      els.utrSearchInput.value = "";
      syncUtrFilterPills();
      renderUtrRequests();
      switchTab("approvals");
    } else if (tab === "shops" && filter) {
      state.shopFilter = filter;
      state.shopSearch = "";
      els.shopSearchInput.value = "";
      els.shopFilterPills.querySelectorAll(".filter-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.shopFilter === state.shopFilter);
      });
      renderShops();
      switchTab("shops");
    }
  });
});

// ============================================================================
// Modals & Shared Telegram Drawer
// ============================================================================

function syncBodyModalLock() {
  const anyOpen = Array.from(document.querySelectorAll(".modal-backdrop")).some(
    (el) => !el.classList.contains("hidden")
  );
  document.body.classList.toggle("modal-open", anyOpen);
}

function openModal(id) {
  const el = $(id);
  if (el) {
    el.classList.remove("hidden");
    syncBodyModalLock();
  }
}

function closeModal(id) {
  const el = $(id);
  if (el) {
    el.classList.add("hidden");
    syncBodyModalLock();
  }
}

function openAlertsDrawer() {
  openModal("telegram-modal");
}

document.querySelectorAll("[data-open-telegram]").forEach((btn) => {
  btn.addEventListener("click", () => openAlertsDrawer());
});

[els.hubTelegramChip, els.heroTelegramChip, els.obHeroTelegramChip].forEach((chip) => {
  if (!chip) return;
  chip.addEventListener("click", () => openAlertsDrawer());
});

document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
});

document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      backdrop.classList.add("hidden");
      syncBodyModalLock();
    }
  });
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((el) => {
      el.classList.add("hidden");
    });
    syncBodyModalLock();
  }
});

function askConfirm({ title, message, okLabel = "Confirm", okClass = "btn-danger", onConfirm }) {
  els.confirmModalTitle.textContent = title;
  els.confirmModalMessage.textContent = message;
  els.confirmModalOk.textContent = okLabel;
  els.confirmModalOk.className = `btn ${okClass}`;
  state.pendingConfirmAction = onConfirm;
  openModal("confirm-modal");
}

els.confirmModalOk.addEventListener("click", async () => {
  const fn = state.pendingConfirmAction;
  closeModal("confirm-modal");
  state.pendingConfirmAction = null;
  if (typeof fn === "function") await fn();
});

// ============================================================================
// PUBLIC RELEASES STOREFRONT (Zero Login Required — Live Real-Time Sync)
// ============================================================================

function startPublicReleasesListener() {
  if (state.publicUnsubscriber) {
    try {
      state.publicUnsubscriber();
    } catch {}
  }
  state.publicUnsubscriber = onSnapshot(
    collection(db, PUBLIC_RELEASES_COLLECTION),
    (snap) => {
      state.publicReleases = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          const timeDiff = toMillis(b.updatedAt || b.createdAt) - toMillis(a.updatedAt || a.createdAt);
          if (timeDiff !== 0) return timeDiff;
          return Number(b.versionCode || 0) - Number(a.versionCode || 0);
        });
      renderPublicStorefront();
      renderAdminReleases();
      renderHub();
    },
    (err) => {
      if (els.publicReleasesGrid) {
        els.publicReleasesGrid.innerHTML = `<div class="panel empty-state" style="grid-column:1/-1">Could not load releases right now. Please refresh in a moment.</div>`;
      }
      console.error("Public releases sync error:", err);
    }
  );
}

els.storeFilterPills.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.storeFilter = btn.dataset.storeFilter || "ALL";
    els.storeFilterPills.querySelectorAll(".filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.storeFilter === state.storeFilter);
    });
    renderPublicStorefront();
  });
});

els.storeSearchInput.addEventListener("input", (e) => {
  state.storeSearch = e.target.value.trim().toLowerCase();
  renderPublicStorefront();
});

function categoryLabel(cat) {
  if (cat === "GAME") return "Android Game";
  if (cat === "TOOL") return "Utility / Tool";
  return "Android App";
}

function slotLabel(slot) {
  if (slot === "VASTRAOS") return "My Merchant";
  if (slot === "OWNBAZAAR") return "OwnBazaar";
  if (slot === "GAMES") return "Sarfu Games";
  return "Sarfu Apps";
}

function renderPublicStorefront() {
  const published = state.publicReleases.filter(
    (r) => r.published !== false && isSafeHttpsUrl(normalizeDirectDownloadUrl(r.downloadUrl))
  );

  const appCount = published.filter((r) => (r.category || "APP") === "APP").length;
  const gameCount = published.filter((r) => r.category === "GAME").length;
  const toolCount = published.filter((r) => r.category === "TOOL").length;

  els.storeTotalCount.textContent = String(published.length);
  els.storeCountAll.textContent = String(published.length);
  els.storeCountApp.textContent = String(appCount);
  els.storeCountGame.textContent = String(gameCount);
  els.storeCountTool.textContent = String(toolCount);

  let items = published;
  if (state.storeFilter !== "ALL") {
    items = items.filter((r) => (r.category || "APP") === state.storeFilter);
  }
  if (state.storeSearch) {
    const q = state.storeSearch;
    items = items.filter(
      (r) =>
        (r.appName || "").toLowerCase().includes(q) ||
        (r.versionName || "").toLowerCase().includes(q) ||
        (r.releaseNotes || "").toLowerCase().includes(q) ||
        (r.projectSlot || "").toLowerCase().includes(q)
    );
  }

  if (items.length === 0) {
    els.publicReleasesGrid.innerHTML = `<div class="panel empty-state" style="grid-column:1/-1">${
      published.length === 0
        ? "No official releases published yet. Check back shortly for the latest My Merchant &amp; Sarfu Tech APK updates."
        : "No apps or games match your search filter."
    }</div>`;
    return;
  }

  els.publicReleasesGrid.innerHTML = items
    .map((rel) => {
      const safeUrl = normalizeDirectDownloadUrl(rel.downloadUrl);
      const iconSrc = toBase64ImageSrc(rel.iconBase64);
      const initial = escapeHtml((rel.appName || "S").trim().charAt(0).toUpperCase() || "S");
      const iconCls =
        rel.category === "GAME" ? "icon-game" : rel.category === "TOOL" ? "icon-tool" : "";
      const updatedMs = toMillis(rel.updatedAt || rel.createdAt);
      const fileSlug = `${slugifyId(rel.appName || "app")}-v${slugifyId(rel.versionName || "1")}.apk`;
      const dlIconSvg = `
            <svg class="btn-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>`;

      return `
      <article class="store-card anim-rise" data-release-card="${escapeHtml(rel.id)}">
        <div class="store-card-head">
          <div class="store-app-icon ${iconCls}">
            ${iconSrc ? `<img src="${iconSrc}" alt="${escapeHtml(rel.appName)} icon" />` : initial}
          </div>
          <div class="store-card-title-wrap">
            <div class="store-card-title">${escapeHtml(rel.appName)}</div>
            <div class="store-card-badges">
              <span class="pill pill-primary pill-compact mono">v${escapeHtml(rel.versionName)} (#${Number(rel.versionCode || 1)})</span>
              <span class="pill pill-neutral pill-compact">${escapeHtml(categoryLabel(rel.category))}</span>
              ${rel.fileSizeLabel ? `<span class="pill pill-success pill-compact mono">${escapeHtml(rel.fileSizeLabel)}</span>` : ""}
            </div>
          </div>
        </div>

        <div class="store-card-notes">${escapeHtml(
          rel.releaseNotes || "Official latest verified Android APK release by Sarfu Tech."
        )}</div>

        <div class="store-card-meta">
          <span>${escapeHtml(slotLabel(rel.projectSlot))}</span>
          <span>Updated ${escapeHtml(updatedMs ? formatDateShortIst(updatedMs) : "Recently")}</span>
        </div>

        <div class="store-card-actions">
          <a
            href="${escapeHtml(safeUrl)}"
            download="${escapeHtml(fileSlug)}"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-primary btn-download-apk"
          >
            ${dlIconSvg}
            <span>Download APK</span>
          </a>
        </div>
      </article>`;
    })
    .join("");
}

// Start public storefront stream immediately without auth
startPublicReleasesListener();

// ============================================================================
// Authentication (Strictly Verified Owner — Publicly Labeled "Sarfu Tech")
// ============================================================================

function showAuthError(msg) {
  els.authErrorBox.textContent = msg;
  els.authErrorBox.classList.remove("hidden");
}

function clearAuthErrors() {
  els.authErrorBox.classList.add("hidden");
  els.unauthorizedDomainGuide.classList.add("hidden");
}

function showUnauthorizedDomainHelp() {
  els.currentHostnameCode.textContent = window.location.hostname || "your-domain";
  els.unauthorizedDomainGuide.classList.remove("hidden");
}

els.copyHostnameBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(window.location.hostname);
    showToast("Domain copied to clipboard!");
  } catch {
    showToast("Copy manually from the box above.", "error");
  }
});

els.googleSigninBtn.addEventListener("click", async () => {
  clearAuthErrors();
  els.googleSigninBtn.disabled = true;
  els.googleSigninLabel.textContent = "Signing in...";
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const code = err?.code || "";
    if (code === "auth/unauthorized-domain") {
      showUnauthorizedDomainHelp();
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
    els.googleSigninBtn.disabled = false;
    els.googleSigninLabel.textContent = "Sign in with Google";
  }
});

els.signoutBtn.addEventListener("click", async () => {
  stopAdminListeners();
  state.viewingStorefront = false;
  await signOut(auth);
  showToast("Signed out of Sarfu Tech Admin safely.");
});

getRedirectResult(auth).catch((err) => {
  if (err?.code === "auth/unauthorized-domain") {
    openModal("admin-login-modal");
    showUnauthorizedDomainHelp();
  } else if (err?.message) {
    openModal("admin-login-modal");
    showAuthError(err.message);
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    stopAdminListeners();
    state.user = null;
    state.viewingStorefront = false;
    syncMainViewVisibility();
    return;
  }

  const email = (user.email || "").toLowerCase();
  if (email !== ALLOWED_ADMIN_EMAIL.toLowerCase() || !user.emailVerified) {
    stopAdminListeners();
    await signOut(auth);
    state.user = null;
    state.viewingStorefront = false;
    syncMainViewVisibility();
    openModal("admin-login-modal");
    showAuthError(
      `Access denied. Only the authorized ${AUTHORIZED_ADMIN_LABEL} owner account can enter Sarfu Tech Admin.`
    );
    return;
  }

  clearAuthErrors();
  closeModal("admin-login-modal");
  state.user = user;
  state.viewingStorefront = false;
  els.adminDisplayName.textContent = AUTHORIZED_ADMIN_LABEL;
  els.adminEmailLabel.textContent = "Authorized Owner";
  els.adminAvatar.textContent = "S";

  syncMainViewVisibility();
  switchTab(state.activeTab || "hub");
  startAdminListeners();
});

// ============================================================================
// Live Admin Firestore Listeners (Owner Only)
// ============================================================================

function stopAdminListeners() {
  state.unsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch {}
  });
  state.unsubscribers = [];
}

function startAdminListeners() {
  stopAdminListeners();

  // 1. Live appConfig/vastraos_billing
  const cfgRef = doc(db, "appConfig", APP_CONFIG_DOC_ID);
  state.unsubscribers.push(
    onSnapshot(
      cfgRef,
      (snap) => {
        const data = snap.exists() ? snap.data() : {};
        state.appConfig = {
          ...DEFAULT_APP_CONFIG,
          ...data,
        };
        if (!state.appConfigLoaded) {
          state.appConfigLoaded = true;
          populateConfigForms();
        } else {
          // Keep non-focused system & billing controls synced live with Firestore
          const activeEl = document.activeElement;
          if (activeEl !== els.sysMaintToggle) {
            els.sysMaintToggle.checked = Boolean(state.appConfig.maintenanceMode);
            els.maintWarningBanner.classList.toggle("hidden", !state.appConfig.maintenanceMode);
          }
          if (!activeEl || !els.billingForm.contains(activeEl)) {
            els.cfgTrialDays.value = clampTrialDays(state.appConfig.trialDays);
            updateBillingPreview();
          }
          syncFormIndicators();
        }
        renderHub();
        renderOverview();
      },
      (err) => showToast(`Config sync error: ${formatFirestoreError(err)}`, "error")
    )
  );

  // 2. Live subscriptionRequests
  state.unsubscribers.push(
    onSnapshot(
      collection(db, "subscriptionRequests"),
      (snap) => {
        state.requests = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        renderHub();
        renderOverview();
        renderUtrRequests();
      },
      (err) => showToast(`Requests sync error: ${formatFirestoreError(err)}`, "error")
    )
  );

  // 3. Live shops
  state.unsubscribers.push(
    onSnapshot(
      collection(db, "shops"),
      (snap) => {
        state.shops = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        renderHub();
        renderOverview();
        renderShops();
      },
      (err) => showToast(`Shops sync error: ${formatFirestoreError(err)}`, "error")
    )
  );

  // 4. Live subscriptions
  state.unsubscribers.push(
    onSnapshot(
      collection(db, "subscriptions"),
      (snap) => {
        const map = new Map();
        snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
        state.subscriptions = map;
        renderHub();
        renderOverview();
        renderShops();
      },
      (err) => showToast(`Subscriptions sync error: ${formatFirestoreError(err)}`, "error")
    )
  );

  // 5. Live users (for owner email enrichment)
  state.unsubscribers.push(
    onSnapshot(
      collection(db, "users"),
      (snap) => {
        const map = new Map();
        snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
        state.users = map;
        renderShops();
      },
      () => {}
    )
  );

  // 6. Live OwnBazaar Firestore Listeners (Separate Named Database)
  startOwnBazaarListeners();
}

// ============================================================================
// Render: Sarfu Hub (Earnings Hero ON TOP + Clickable Project Slots BELOW)
// ============================================================================

function computePortfolioMetrics() {
  const now = Date.now();
  const pendingReqs = state.requests.filter((r) => r.status === "PENDING");
  const approvedReqs = state.requests.filter((r) => r.status === "APPROVED");
  const totalRevenue = approvedReqs.reduce((acc, r) => acc + (Number(r.amountInr) || 0), 0);

  let activePaid = 0;
  let activeTrial = 0;
  let expiredOrSuspended = 0;

  state.shops.forEach((shop) => {
    const sub = state.subscriptions.get(shop.shopId || shop.id);
    const eff = computeEffectiveStatus(sub, now);
    if (eff === "ACTIVE" || (eff === "EXPIRING_SOON" && Number(sub?.paidExpiryMillis || 0) > now)) {
      activePaid++;
    } else if (eff === "TRIAL_ACTIVE" || eff === "EXPIRING_SOON") {
      activeTrial++;
    } else if (eff === "EXPIRED" || eff === "TRIAL_EXPIRED" || eff === "SUSPENDED") {
      expiredOrSuspended++;
    }
  });

  const publishedReleases = state.publicReleases.filter(
    (r) => r.published !== false && isSafeHttpsUrl(normalizeDirectDownloadUrl(r.downloadUrl))
  );

  return {
    pendingReqs,
    approvedReqs,
    totalRevenue,
    activePaid,
    activeTrial,
    expiredOrSuspended,
    publishedReleasesCount: publishedReleases.length,
  };
}

function renderHub() {
  const m = computePortfolioMetrics();
  const ob = computeOwnBazaarMetrics();
  const trialDays = clampTrialDays(state.appConfig.trialDays);
  const obTrialDays = clampTrialDays(state.obConfig.trialDays);

  const combinedRevenue = m.totalRevenue + ob.totalRevenue;
  const combinedApproved = m.approvedReqs.length + ob.approvedReqs.length;
  const combinedPending = m.pendingReqs.length + ob.pendingReqs.length + ob.pendingCancels.length;
  const combinedPaid = m.activePaid + ob.activePaid;
  const combinedTrial = m.activeTrial + ob.activeTrial;

  els.hubTotalEarnings.textContent = formatInr(combinedRevenue);
  els.hubEarningsSub.textContent = `${combinedApproved} approved renewal${
    combinedApproved === 1 ? "" : "s"
  } across My Merchant & OwnBazaar`;
  els.hubMetricPending.textContent = String(combinedPending);
  els.hubMetricPaid.textContent = String(combinedPaid);
  els.hubMetricTrial.textContent = String(combinedTrial);
  els.hubMetricReleases.textContent = String(m.publishedReleasesCount);

  els.slotVastraShops.textContent = String(state.shops.length);
  els.slotVastraPending.textContent = String(m.pendingReqs.length);
  els.slotVastraTrial.textContent = trialDays === 0 ? "Off" : `${trialDays}d`;

  if (els.slotObStores) els.slotObStores.textContent = String(state.obStores.length);
  if (els.slotObOrders) els.slotObOrders.textContent = String(state.obOrders.length);
  if (els.slotObPending) els.slotObPending.textContent = String(ob.pendingReqs.length);
  if (els.slotObCancels) els.slotObCancels.textContent = String(ob.pendingCancels.length);
  if (els.slotObCancelWrap) els.slotObCancelWrap.classList.toggle("hidden", ob.pendingCancels.length === 0);
  if (els.slotObTrial) els.slotObTrial.textContent = obTrialDays === 0 ? "Off" : `${obTrialDays}d`;

  els.slotReleasesLive.textContent = String(m.publishedReleasesCount);
  els.navReleasesCount.textContent = String(state.publicReleases.length);

  // Live browser tab alert counter when pending approvals or cancellations need attention
  document.title =
    combinedPending > 0
      ? `(${combinedPending}) Sarfu Tech Admin • My Merchant & OwnBazaar`
      : "Sarfu Tech — Official App & Game Downloads • My Merchant & OwnBazaar Admin";
}

// ============================================================================
// Render: VastraOS Overview
// ============================================================================

function renderOverview() {
  const m = computePortfolioMetrics();
  const trialDays = clampTrialDays(state.appConfig.trialDays);

  els.kpiPending.textContent = String(m.pendingReqs.length);
  els.kpiActivePaid.textContent = String(m.activePaid);
  els.kpiActiveTrial.textContent = String(m.activeTrial);
  els.kpiTrialSub.textContent = trialDays === 0 ? "Free trial disabled (0d)" : `${trialDays}-day default trial`;
  els.kpiExpired.textContent = String(m.expiredOrSuspended);
  els.kpiRevenue.textContent = formatInr(m.totalRevenue);
  els.kpiRevenueSub.textContent = `${m.approvedReqs.length} approved renewal${
    m.approvedReqs.length === 1 ? "" : "s"
  }`;

  // Navigation badges
  els.navShopsCount.textContent = String(state.shops.length);
  const pendingCount = m.pendingReqs.length;
  [els.navPendingBadge, els.mobilePendingBadge, els.subnavPendingBadge].forEach((badge) => {
    if (!badge) return;
    if (pendingCount > 0) {
      badge.textContent = String(pendingCount);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  });

  const maintOn = Boolean(state.appConfig.maintenanceMode);
  els.topbarMaintChip.classList.toggle("hidden", !maintOn);
  els.navMaintDot.classList.toggle("hidden", !maintOn);

  // Recent pending list
  if (m.pendingReqs.length === 0) {
    els.overviewPendingList.innerHTML = `<div class="empty-state">All caught up! No pending UTR requests right now.</div>`;
  } else {
    els.overviewPendingList.innerHTML = m.pendingReqs
      .slice(0, 5)
      .map(
        (req) => `
      <div class="mini-req-card">
        <div>
          <div class="mini-req-title">${escapeHtml(req.shopName)} &middot; ${formatInr(req.amountInr)}</div>
          <div class="mini-req-sub">UTR: <code class="mono">${escapeHtml(req.utrNumber)}</code> &middot; ${escapeHtml(req.ownerName)} (${escapeHtml(req.ownerMobile)})</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-review-req="${escapeHtml(req.id)}">Review</button>
      </div>`
      )
      .join("");

    els.overviewPendingList.querySelectorAll("[data-review-req]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.utrFilter = "PENDING";
        els.utrSearchInput.value = "";
        state.utrSearch = "";
        syncUtrFilterPills();
        renderUtrRequests();
        switchTab("approvals");
      });
    });
  }

  // Config snapshot
  const cfg = state.appConfig;
  const tgConnected = Boolean(cfg.telegramWebhookUrl && cfg.telegramWebhookUrl.startsWith("https://"));
  els.overviewConfigSummary.innerHTML = `
    <div class="config-row"><span>Owner UPI ID</span><strong class="mono">${escapeHtml(cfg.ownerUpiId)}</strong></div>
    <div class="config-row"><span>Payee Name</span><strong>${escapeHtml(cfg.ownerUpiName)}</strong></div>
    <div class="config-row"><span>UPI QR Code</span><strong>${cfg.ownerUpiQrBase64 ? "Uploaded &amp; Live ✓" : "Not uploaded (UPI ID fallback)"}</strong></div>
    <div class="config-row"><span>3 Paid Plans</span><strong>${formatInr(cfg.planPriceInr || 299)}/30d &middot; ${formatInr(cfg.halfYearlyPriceInr || 1699)}/180d &middot; ${formatInr(cfg.yearlyPriceInr || 2999)}/365d</strong></div>
    <div class="config-row"><span>Default Free Trial</span><strong>${trialDays === 0 ? "Disabled (0 days)" : `${trialDays} day${trialDays === 1 ? "" : "s"}`}</strong></div>
    <div class="config-row"><span>Owner Web Dashboard URL</span><strong class="mono">${cfg.webDashboardBaseUrl ? escapeHtml(cfg.webDashboardBaseUrl) : "Not configured yet"}</strong></div>
    <div class="config-row"><span>Maintenance Mode</span><strong>${cfg.maintenanceMode ? '<span class="pill pill-danger">ON</span>' : '<span class="pill pill-success">OFF</span>'}</strong></div>
    <div class="config-row config-row-clickable" data-open-tg-row="true" role="button" tabindex="0"><span>Live Alerts 24/7</span><strong>${tgConnected ? '<span class="pill pill-success">Connected 24/7 ✓</span>' : '<span class="pill pill-warning">Not Configured</span>'}</strong></div>
    <div class="config-row"><span>App Version Policy</span><strong class="mono">Latest v${escapeHtml(cfg.latestAppVersionName || "1.0")} (#${Number(cfg.latestAppVersionCode || 1)}) &middot; Min #${Number(cfg.minSupportedVersionCode || 1)}</strong></div>
  `;
  const tgRow = els.overviewConfigSummary.querySelector("[data-open-tg-row]");
  if (tgRow) {
    tgRow.addEventListener("click", () => openAlertsDrawer());
  }
}

// ============================================================================
// Render & Actions: UTR Approvals
// ============================================================================

function syncUtrFilterPills() {
  els.utrFilterPills.querySelectorAll(".filter-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.filter === state.utrFilter);
  });
}

els.utrFilterPills.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.utrFilter = btn.dataset.filter;
    syncUtrFilterPills();
    renderUtrRequests();
  });
});

els.utrSearchInput.addEventListener("input", (e) => {
  state.utrSearch = e.target.value.trim().toLowerCase();
  renderUtrRequests();
});

function renderUtrRequests() {
  const pending = state.requests.filter((r) => r.status === "PENDING");
  const approved = state.requests.filter((r) => r.status === "APPROVED");
  const rejected = state.requests.filter((r) => r.status === "REJECTED");

  els.countReqPending.textContent = String(pending.length);
  els.countReqApproved.textContent = String(approved.length);
  els.countReqRejected.textContent = String(rejected.length);
  els.countReqAll.textContent = String(state.requests.length);

  let filtered = state.requests;
  if (state.utrFilter !== "ALL") {
    filtered = filtered.filter((r) => r.status === state.utrFilter);
  }
  if (state.utrSearch) {
    const q = state.utrSearch;
    filtered = filtered.filter(
      (r) =>
        (r.utrNumber || "").toLowerCase().includes(q) ||
        (r.shopName || "").toLowerCase().includes(q) ||
        (r.ownerName || "").toLowerCase().includes(q) ||
        (r.ownerMobile || "").toLowerCase().includes(q) ||
        (r.shopId || "").toLowerCase().includes(q)
    );
  }

  if (filtered.length === 0) {
    els.utrRequestsList.innerHTML = `<div class="panel empty-state" style="grid-column:1/-1">No subscription requests found in this filter.</div>`;
    return;
  }

  const now = Date.now();
  els.utrRequestsList.innerHTML = filtered
    .map((req) => {
      const receiptSrc = extractReceiptProof(req);
      const isPending = req.status === "PENDING";
      const sub = state.subscriptions.get(req.shopId) || null;
      const baseMs = Math.max(
        now,
        Number(sub?.paidExpiryMillis || 0),
        Number(sub?.trialExpiryMillis || 0)
      );
      const reqPlanDays = Number(req.planDays) > 0
        ? Math.max(1, Math.min(3650, Math.round(Number(req.planDays))))
        : req.planType === "YEARLY"
          ? Number(state.appConfig.yearlyDays || 365)
          : req.planType === "HALF_YEARLY"
            ? Number(state.appConfig.halfYearlyDays || 180)
            : Number(state.appConfig.planDays || 30);
      const reqPlanLabel =
        req.planLabel ||
        (req.planType === "YEARLY"
          ? "Yearly (365 Days)"
          : req.planType === "HALF_YEARLY"
            ? "Half Yearly (180 Days)"
            : `Monthly (${reqPlanDays} Days)`);
      const targetExpiryMs = baseMs + reqPlanDays * DAY_MS;
      return `
      <article class="req-card" data-req-card="${escapeHtml(req.id)}">
        <div class="req-head">
          <div>
            <div class="req-shop">${escapeHtml(req.shopName)}</div>
            <div class="req-owner">${escapeHtml(req.ownerName)} &middot; ${escapeHtml(req.ownerMobile)}</div>
          </div>
          ${statusPillHtml(req.status)}
        </div>

        <div class="req-utr-box">
          <div>
            <div class="req-utr-label">UTR / Reference &middot; ${escapeHtml(reqPlanLabel)}</div>
            <div class="req-utr-value mono">${escapeHtml(req.utrNumber)}</div>
          </div>
          <div class="req-amount">${formatInr(req.amountInr)}</div>
        </div>

        ${
          receiptSrc
            ? `<div class="req-proof-card" data-open-receipt="${escapeHtml(req.id)}">
                 <div class="req-proof-img-wrap">
                   <img src="${receiptSrc}" alt="Payment receipt screenshot" loading="lazy" />
                   <span class="req-proof-zoom-badge">Tap to Zoom Proof</span>
                 </div>
                 <div class="req-proof-footer">
                   <span>Payment Screenshot Attached</span>
                   <small>View Full &rarr;</small>
                 </div>
               </div>`
            : `<div class="muted-note">No receipt image attached (UTR text only)</div>`
        }

        <div class="req-meta-row">
          <span>Submitted: ${formatDateTime(toMillis(req.createdAt))}</span>
          <span class="mono">${escapeHtml(req.shopId)}</span>
        </div>

        ${
          isPending
            ? `<div class="field">
                 <input type="text" class="input" data-note-for="${escapeHtml(req.id)}" maxlength="240" placeholder="Optional admin note (shown to shopkeeper)..." />
               </div>
               <div class="req-actions">
                 <button type="button" class="btn btn-emerald" data-approve-req="${escapeHtml(req.id)}">Approve +${reqPlanDays}d (Till ${escapeHtml(formatDateShortIst(targetExpiryMs))})</button>
                 <button type="button" class="btn btn-ghost-danger" data-reject-req="${escapeHtml(req.id)}">Reject</button>
               </div>`
            : req.adminNote
            ? `<div class="muted-note"><strong>Admin Note:</strong> ${escapeHtml(req.adminNote)}</div>`
            : ""
        }
      </article>`;
    })
    .join("");

  els.utrRequestsList.querySelectorAll("[data-open-receipt]").forEach((el) => {
    el.addEventListener("click", () => {
      const req = state.requests.find((r) => r.id === el.dataset.openReceipt);
      if (!req) return;
      openReceiptLightbox(
        extractReceiptProof(req),
        `${req.shopName} • UTR: ${req.utrNumber} • ${formatInr(req.amountInr)}`
      );
    });
  });

  els.utrRequestsList.querySelectorAll("[data-approve-req]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const reqId = btn.dataset.approveReq;
      const req = state.requests.find((r) => r.id === reqId);
      if (!req) return;
      const noteEl = els.utrRequestsList.querySelector(`[data-note-for="${CSS.escape(reqId)}"]`);
      const note = noteEl ? noteEl.value.trim() : "";
      approveUtrRequest(req, note, btn);
    });
  });

  els.utrRequestsList.querySelectorAll("[data-reject-req]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const reqId = btn.dataset.rejectReq;
      const req = state.requests.find((r) => r.id === reqId);
      if (!req) return;
      const noteEl = els.utrRequestsList.querySelector(`[data-note-for="${CSS.escape(reqId)}"]`);
      const note = noteEl ? noteEl.value.trim() : "";
      askConfirm({
        title: "Reject Subscription Request?",
        message: `Reject UTR ${req.utrNumber} for "${req.shopName}"? The shopkeeper will be notified immediately.`,
        okLabel: "Reject Request",
        okClass: "btn-danger",
        onConfirm: () => rejectUtrRequest(req, note, btn),
      });
    });
  });
}

async function approveUtrRequest(req, note, btn) {
  if (!state.user) return;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Approving...";

  const reqPlanDays = Number(req.planDays) > 0
    ? Math.max(1, Math.min(3650, Math.round(Number(req.planDays))))
    : req.planType === "YEARLY"
      ? Number(state.appConfig.yearlyDays || 365)
      : req.planType === "HALF_YEARLY"
        ? Number(state.appConfig.halfYearlyDays || 180)
        : Number(state.appConfig.planDays || 30);
  const reqPlanLabel =
    req.planLabel ||
    (req.planType === "YEARLY"
      ? "Yearly (365 Days)"
      : req.planType === "HALF_YEARLY"
        ? "Half Yearly (180 Days)"
        : `Monthly (${reqPlanDays} Days)`);
  const planPrice = Math.max(
    1,
    Math.min(500000, Math.round(Number(req.amountInr) || Number(state.appConfig.planPriceInr) || 299))
  );
  const now = Date.now();
  let approvedUntilLabel = "";

  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, "subscriptionRequests", req.id);
      const subRef = doc(db, "subscriptions", req.shopId);
      const shopRef = doc(db, "shops", req.shopId);

      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) throw new Error("Request no longer exists.");
      if (reqSnap.data().status !== "PENDING") {
        throw new Error(`Request already processed (${reqSnap.data().status}).`);
      }

      const subSnap = await tx.get(subRef);
      const shopSnap = await tx.get(shopRef);

      const shopData = shopSnap.exists() ? shopSnap.data() : null;
      const existingSub = subSnap.exists() ? subSnap.data() : null;
      const memberUids =
        (existingSub && Array.isArray(existingSub.memberUids) && existingSub.memberUids.length
          ? existingSub.memberUids
          : shopData?.memberUids) || [req.ownerUid];

      const currentPaidExp = Number(existingSub?.paidExpiryMillis || 0);
      const currentTrialExp = Number(existingSub?.trialExpiryMillis || 0);
      const baseMillis = Math.max(now, currentPaidExp, currentTrialExp);
      const newExpiryMillis = baseMillis + reqPlanDays * DAY_MS;
      const effectiveDays = Math.max(1, Math.min(3650, reqPlanDays));
      approvedUntilLabel = formatDateShortIst(newExpiryMillis);
      const cleanNote = (note || `Approved (${reqPlanLabel}) — Valid until ${approvedUntilLabel}`).slice(0, 240);

      tx.update(reqRef, {
        status: "APPROVED",
        adminNote: cleanNote,
        reviewedBy: state.user.uid,
        updatedAt: serverTimestamp(),
      });

      if (subSnap.exists()) {
        tx.update(subRef, {
          status: "ACTIVE",
          planPriceInr: planPrice,
          planDays: effectiveDays,
          paidStartMillis: Number(existingSub.paidStartMillis || 0) > 0 ? existingSub.paidStartMillis : now,
          paidExpiryMillis: newExpiryMillis,
          lastApprovedUtr: String(req.utrNumber || "").slice(0, 64),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(subRef, {
          shopId: req.shopId,
          ownerUid: req.ownerUid,
          memberUids,
          status: "ACTIVE",
          planPriceInr: planPrice,
          planDays: effectiveDays,
          trialStartMillis: now,
          trialExpiryMillis: now,
          paidStartMillis: now,
          paidExpiryMillis: newExpiryMillis,
          lastApprovedUtr: String(req.utrNumber || "").slice(0, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const notifRef = doc(collection(db, "notifications"));
      tx.set(notifRef, {
        shopId: req.shopId,
        ownerUid: req.ownerUid,
        memberUids,
        type: "SUBSCRIPTION_APPROVED",
        title: "My Merchant Plan Activated!",
        message: `Your payment (UTR ${req.utrNumber}) is verified. ${reqPlanLabel} plan active until ${approvedUntilLabel}.`.slice(
          0,
          400
        ),
        referenceId: req.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    });

    showToast(`Approved ${req.shopName}! Active until ${approvedUntilLabel}.`);
  } catch (err) {
    showToast(`Approve failed: ${formatFirestoreError(err)}`, "error");
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function rejectUtrRequest(req, note, btn) {
  if (!state.user) return;
  btn.disabled = true;
  const cleanNote = (note || "UTR could not be verified. Please check and resubmit.").slice(0, 240);
  const now = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, "subscriptionRequests", req.id);
      const subRef = doc(db, "subscriptions", req.shopId);
      const shopRef = doc(db, "shops", req.shopId);

      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) throw new Error("Request not found.");
      if (reqSnap.data().status !== "PENDING") {
        throw new Error(`Request already processed (${reqSnap.data().status}).`);
      }

      const subSnap = await tx.get(subRef);
      const shopSnap = await tx.get(shopRef);
      const existingSub = subSnap.exists() ? subSnap.data() : null;
      const memberUids =
        (existingSub && Array.isArray(existingSub.memberUids) && existingSub.memberUids.length
          ? existingSub.memberUids
          : shopSnap.exists()
          ? shopSnap.data().memberUids
          : null) || [req.ownerUid];

      tx.update(reqRef, {
        status: "REJECTED",
        adminNote: cleanNote,
        reviewedBy: state.user.uid,
        updatedAt: serverTimestamp(),
      });

      if (subSnap.exists() && existingSub.status !== "SUSPENDED") {
        tx.update(subRef, {
          status: computeFallbackStatus(existingSub, now),
          updatedAt: serverTimestamp(),
        });
      }

      const notifRef = doc(collection(db, "notifications"));
      tx.set(notifRef, {
        shopId: req.shopId,
        ownerUid: req.ownerUid,
        memberUids,
        type: "SUBSCRIPTION_REJECTED",
        title: "Subscription Request Rejected",
        message: `UTR ${req.utrNumber} was not approved. Note: ${cleanNote}`.slice(0, 400),
        referenceId: req.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    });

    showToast(`Rejected request for ${req.shopName}.`);
  } catch (err) {
    showToast(`Reject failed: ${formatFirestoreError(err)}`, "error");
    btn.disabled = false;
  }
}

// ============================================================================
// Billing, Dynamic Free Trial Days & UPI QR Editor + Live Preview
// ============================================================================

function populateConfigForms() {
  const cfg = state.appConfig;
  els.cfgUpiId.value = cfg.ownerUpiId || "";
  els.cfgUpiName.value = cfg.ownerUpiName || "";
  els.cfgPlanPrice.value = Number(cfg.planPriceInr) || 299;
  if (els.cfgHalfYearlyPrice) els.cfgHalfYearlyPrice.value = Number(cfg.halfYearlyPriceInr) || 1699;
  if (els.cfgYearlyPrice) els.cfgYearlyPrice.value = Number(cfg.yearlyPriceInr) || 2999;
  if (els.cfgWebDashboardUrl) els.cfgWebDashboardUrl.value = cfg.webDashboardBaseUrl || "";
  els.cfgTrialDays.value = clampTrialDays(cfg.trialDays);
  els.cfgInstructions.value = cfg.instructions || "";
  state.pendingQrBase64 = cfg.ownerUpiQrBase64 || "";

  // System & Updates fields
  els.sysMaintToggle.checked = Boolean(cfg.maintenanceMode);
  els.maintWarningBanner.classList.toggle("hidden", !cfg.maintenanceMode);
  els.sysMaintMsg.value = cfg.maintenanceMessage || DEFAULT_APP_CONFIG.maintenanceMessage;
  els.sysLatestCode.value = Number(cfg.latestAppVersionCode) || 1;
  els.sysLatestName.value = cfg.latestAppVersionName || "1.0";
  els.sysMinCode.value = Number(cfg.minSupportedVersionCode) || 1;
  els.sysUpdateUrl.value = cfg.updateUrl || "";
  els.sysUpdateNotes.value = cfg.updateNotes || "";

  // Universal Live Alerts 24/7 fields
  els.tgWebhookUrl.value = cfg.telegramWebhookUrl || "";
  const detectedAdminUrl =
    window.location.origin && window.location.origin.startsWith("https://")
      ? `${window.location.origin}${window.location.pathname}`
      : "";
  els.tgAdminUrl.value = cfg.adminPanelUrl || detectedAdminUrl;
  if (els.tgAdminEmail) {
    els.tgAdminEmail.value = cfg.adminNotificationEmail || state.obConfig.adminNotificationEmail || ALLOWED_ADMIN_EMAIL;
  }
  els.tgNotifyNewAccount.checked = cfg.notifyOnNewAccount !== false;
  els.tgNotifyUtrSubmit.checked = cfg.notifyOnUtrSubmit !== false;
  if (els.tgNotifyCancelRequest) {
    els.tgNotifyCancelRequest.checked = cfg.notifyOnCancelRequest !== false;
  }

  syncFormIndicators();
  updateBillingPreview();
}

function syncFormIndicators() {
  const updatedMs = toMillis(state.appConfig.updatedAt);
  els.billingLastUpdated.textContent = updatedMs
    ? `Last synced: ${formatDateTime(updatedMs)}`
    : "Using default config (click Publish to initialize)";

  const tgLive = Boolean(
    state.appConfig.telegramWebhookUrl &&
      state.appConfig.telegramWebhookUrl.trim().startsWith("https://")
  );
  const pillText = tgLive ? "Connected (24/7 Live)" : "Not Configured";
  const pillCls = `pill pill-compact ${tgLive ? "pill-success" : "pill-warning"}`;
  els.tgStatusPill.textContent = pillText;
  els.tgStatusPill.className = pillCls;
  els.tgTriggerStatusPill.textContent = tgLive ? "Connected 24/7" : "Not Configured";
  els.tgTriggerStatusPill.className = pillCls;

  const dotCls = tgLive ? "status-dot-emerald" : "status-dot-amber";
  els.heroTgDot.className = dotCls;
  els.heroTgLabel.textContent = tgLive ? "Alerts 24/7" : "Setup Alerts";
  if (els.obHeroTgDot) els.obHeroTgDot.className = dotCls;
  if (els.obHeroTgLabel) els.obHeroTgLabel.textContent = tgLive ? "Alerts 24/7" : "Setup Alerts";
  if (els.obTgTriggerStatusPill) {
    els.obTgTriggerStatusPill.textContent = tgLive ? "Connected 24/7" : "Not Configured";
    els.obTgTriggerStatusPill.className = pillCls;
  }
  els.hubTgDot.className = dotCls;
  els.hubTgLabel.textContent = tgLive ? "Alerts 24/7" : "Setup Alerts";
  els.navTgDot.className = dotCls;
}

function updateBillingPreview() {
  const upiId = els.cfgUpiId.value.trim() || "mymerchant.billing@upi";
  const upiName = els.cfgUpiName.value.trim() || "My Merchant • Sarfu Tech";
  const price = Math.max(1, Math.round(Number(els.cfgPlanPrice.value) || 299));
  const halfYearlyPrice = Math.max(1, Math.round(Number(els.cfgHalfYearlyPrice?.value) || 1699));
  const yearlyPrice = Math.max(1, Math.round(Number(els.cfgYearlyPrice?.value) || 2999));
  const trialDays = clampTrialDays(els.cfgTrialDays.value);
  const instructions = els.cfgInstructions.value.trim();
  const qrSrc = toBase64ImageSrc(state.pendingQrBase64);

  els.previewPriceTitle.textContent = `${formatInr(price)}/30d • ${formatInr(halfYearlyPrice)}/180d • ${formatInr(yearlyPrice)}/365d`;
  els.previewTrialLabel.textContent =
    trialDays === 0
      ? "Free trial disabled — paid subscription required"
      : `New shops get ${trialDays}-day free trial`;
  els.previewPayeeName.textContent = upiName;
  els.previewUpiId.textContent = `UPI ID: ${upiId}`;
  els.previewInstructions.textContent = instructions;

  if (qrSrc) {
    els.previewQrImg.src = qrSrc;
    els.previewQrImg.classList.remove("hidden");
    els.previewQrEmpty.classList.add("hidden");
    els.qrUploadPreviewImg.src = qrSrc;
    els.qrUploadPreviewWrap.classList.remove("hidden");
    els.qrClearBtn.classList.remove("hidden");
    const kb = Math.round((state.pendingQrBase64.length * 3) / 4 / 1024);
    els.qrSizeHint.textContent = `QR ready (~${kb} KB raw Base64) — compatible with Android app`;
  } else {
    els.previewQrImg.classList.add("hidden");
    els.previewQrEmpty.classList.remove("hidden");
    els.qrUploadPreviewWrap.classList.add("hidden");
    els.qrClearBtn.classList.add("hidden");
    els.qrSizeHint.textContent = "PNG/JPG auto-resized to ≤512px & saved as raw Base64 (Android compatible)";
  }
}

[
  els.cfgUpiId,
  els.cfgUpiName,
  els.cfgPlanPrice,
  els.cfgHalfYearlyPrice,
  els.cfgYearlyPrice,
  els.cfgTrialDays,
  els.cfgInstructions,
]
  .filter(Boolean)
  .forEach((input) => {
    input.addEventListener("input", updateBillingPreview);
  });

document.querySelectorAll(".cfg-trial-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.cfgTrialDays.value = btn.dataset.trialDays;
    updateBillingPreview();
  });
});

async function compressImageToRawBase64(file, maxDim, maxBase64Len, whiteBg = true) {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Please select a valid PNG or JPG image.");
  }

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("Invalid image format."));
    i.src = dataUrl;
  });

  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (whiteBg) {
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);

  let outDataUrl = canvas.toDataURL("image/png");
  let rawBase64 = outDataUrl.split(",")[1] || "";

  if (rawBase64.length > maxBase64Len) {
    for (const q of [0.88, 0.78, 0.65, 0.5]) {
      outDataUrl = canvas.toDataURL("image/jpeg", q);
      rawBase64 = outDataUrl.split(",")[1] || "";
      if (rawBase64.length <= maxBase64Len) break;
    }
  }

  if (rawBase64.length > maxBase64Len) {
    throw new Error("Image is still too large after compression. Please use a simpler image.");
  }

  return rawBase64;
}

async function handleQrFile(file) {
  try {
    const rawBase64 = await compressImageToRawBase64(file, 512, MAX_QR_BASE64_LEN, true);
    state.pendingQrBase64 = rawBase64;
    updateBillingPreview();
    showToast("QR compressed & ready! Click 'Publish Live to All Apps' to sync.");
  } catch (err) {
    showToast(err.message, "error");
  }
}

els.qrPickBtn.addEventListener("click", () => els.qrFileInput.click());
els.qrFileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleQrFile(file);
  e.target.value = "";
});

els.qrClearBtn.addEventListener("click", () => {
  state.pendingQrBase64 = "";
  updateBillingPreview();
  showToast("QR cleared from draft. Click Publish to apply.");
});

["dragenter", "dragover"].forEach((evt) => {
  els.qrDropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.qrDropzone.classList.add("dragover");
  });
});
["dragleave", "drop"].forEach((evt) => {
  els.qrDropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.qrDropzone.classList.remove("dragover");
  });
});
els.qrDropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleQrFile(file);
});

function buildFullAppConfigPayload(overrides = {}) {
  const cur = state.appConfig;
  return {
    ownerUpiId: String(overrides.ownerUpiId ?? cur.ownerUpiId ?? DEFAULT_APP_CONFIG.ownerUpiId).trim().slice(0, 100),
    ownerUpiName: String(overrides.ownerUpiName ?? cur.ownerUpiName ?? DEFAULT_APP_CONFIG.ownerUpiName).trim().slice(0, 100),
    ownerUpiQrBase64: String(overrides.ownerUpiQrBase64 ?? cur.ownerUpiQrBase64 ?? ""),
    planPriceInr: Math.max(1, Math.min(500000, Math.round(Number(overrides.planPriceInr ?? cur.planPriceInr ?? 299)))),
    planDays: Math.max(1, Math.min(3650, Math.round(Number(overrides.planDays ?? cur.planDays ?? 30)))),
    halfYearlyPriceInr: Math.max(1, Math.min(500000, Math.round(Number(overrides.halfYearlyPriceInr ?? cur.halfYearlyPriceInr ?? 1699)))),
    halfYearlyDays: Math.max(1, Math.min(3650, Math.round(Number(overrides.halfYearlyDays ?? cur.halfYearlyDays ?? 180)))),
    yearlyPriceInr: Math.max(1, Math.min(500000, Math.round(Number(overrides.yearlyPriceInr ?? cur.yearlyPriceInr ?? 2999)))),
    yearlyDays: Math.max(1, Math.min(3650, Math.round(Number(overrides.yearlyDays ?? cur.yearlyDays ?? 365)))),
    trialDays: clampTrialDays(overrides.trialDays ?? cur.trialDays ?? 7),
    instructions: String(overrides.instructions ?? cur.instructions ?? DEFAULT_APP_CONFIG.instructions).trim().slice(0, 600),
    maintenanceMode: Boolean(overrides.maintenanceMode ?? cur.maintenanceMode ?? false),
    maintenanceMessage: String(overrides.maintenanceMessage ?? cur.maintenanceMessage ?? DEFAULT_APP_CONFIG.maintenanceMessage).trim().slice(0, 400),
    latestAppVersionCode: Math.max(1, Math.min(100000, Math.round(Number(overrides.latestAppVersionCode ?? cur.latestAppVersionCode ?? 1)))),
    latestAppVersionName: String(overrides.latestAppVersionName ?? cur.latestAppVersionName ?? "1.0").trim().slice(0, 40),
    minSupportedVersionCode: Math.max(1, Math.min(100000, Math.round(Number(overrides.minSupportedVersionCode ?? cur.minSupportedVersionCode ?? 1)))),
    updateUrl: String(overrides.updateUrl ?? cur.updateUrl ?? "").trim().slice(0, 500),
    updateNotes: String(overrides.updateNotes ?? cur.updateNotes ?? "").trim().slice(0, 500),
    telegramWebhookUrl: String(overrides.telegramWebhookUrl ?? cur.telegramWebhookUrl ?? "").trim().slice(0, 500),
    adminPanelUrl: String(overrides.adminPanelUrl ?? cur.adminPanelUrl ?? "").trim().slice(0, 500),
    adminNotificationEmail: String(overrides.adminNotificationEmail ?? cur.adminNotificationEmail ?? ALLOWED_ADMIN_EMAIL).trim().slice(0, 160),
    webDashboardBaseUrl: String(overrides.webDashboardBaseUrl ?? cur.webDashboardBaseUrl ?? "").trim().slice(0, 500),
    notifyOnNewAccount: Boolean(overrides.notifyOnNewAccount ?? (cur.notifyOnNewAccount !== false)),
    notifyOnUtrSubmit: Boolean(overrides.notifyOnUtrSubmit ?? (cur.notifyOnUtrSubmit !== false)),
    notifyOnCancelRequest: Boolean(overrides.notifyOnCancelRequest ?? (cur.notifyOnCancelRequest !== false)),
    updatedAt: serverTimestamp(),
  };
}

els.billingForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const upiId = els.cfgUpiId.value.trim();
  const upiName = els.cfgUpiName.value.trim();
  const price = Math.round(Number(els.cfgPlanPrice.value));
  const halfYearlyPrice = Math.round(Number(els.cfgHalfYearlyPrice?.value || 1699));
  const yearlyPrice = Math.round(Number(els.cfgYearlyPrice?.value || 2999));
  const webDashboardBaseUrl = (els.cfgWebDashboardUrl?.value || "").trim();
  const trialDays = Math.round(Number(els.cfgTrialDays.value));
  const instructions = els.cfgInstructions.value.trim();

  if (upiId.length < 3) return showToast("UPI ID must be at least 3 characters.", "error");
  if (!upiName) return showToast("Beneficiary name is required.", "error");
  if (!Number.isInteger(price) || price < 1 || price > 500000)
    return showToast("Monthly plan price must be between ₹1 and ₹500,000.", "error");
  if (!Number.isInteger(halfYearlyPrice) || halfYearlyPrice < 1 || halfYearlyPrice > 500000)
    return showToast("Half Yearly plan price must be between ₹1 and ₹500,000.", "error");
  if (!Number.isInteger(yearlyPrice) || yearlyPrice < 1 || yearlyPrice > 500000)
    return showToast("Yearly plan price must be between ₹1 and ₹500,000.", "error");
  if (webDashboardBaseUrl && !webDashboardBaseUrl.startsWith("https://"))
    return showToast("Owner Web Dashboard Base URL must start with https://", "error");
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90)
    return showToast("Free trial days must be between 0 and 90.", "error");
  if (!instructions) return showToast("Payment instructions are required.", "error");

  els.saveBillingBtn.disabled = true;
  els.saveBillingBtn.textContent = "Publishing...";
  try {
    const payload = buildFullAppConfigPayload({
      ownerUpiId: upiId,
      ownerUpiName: upiName,
      ownerUpiQrBase64: state.pendingQrBase64,
      planPriceInr: price,
      planDays: 30,
      halfYearlyPriceInr: halfYearlyPrice,
      halfYearlyDays: 180,
      yearlyPriceInr: yearlyPrice,
      yearlyDays: 365,
      webDashboardBaseUrl,
      trialDays,
      instructions,
    });
    await setDoc(doc(db, "appConfig", APP_CONFIG_DOC_ID), payload);
    showToast(`Synced! 3 Plans, Free Trial (${trialDays}d), UPI QR & Web URL live on all My Merchant apps.`);
  } catch (err) {
    showToast(`Failed to publish: ${formatFirestoreError(err)}`, "error");
  } finally {
    els.saveBillingBtn.disabled = false;
    els.saveBillingBtn.textContent = "Publish Live to All Apps";
  }
});

// ============================================================================
// Render & Actions: All Registered Shops + 3-Mode Manage Modal (Increase/Decrease Days)
// ============================================================================

els.shopFilterPills.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.shopFilter = btn.dataset.shopFilter;
    els.shopFilterPills.querySelectorAll(".filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.shopFilter === state.shopFilter);
    });
    renderShops();
  });
});

els.shopSearchInput.addEventListener("input", (e) => {
  state.shopSearch = e.target.value.trim().toLowerCase();
  renderShops();
});

function renderShops() {
  const now = Date.now();
  const enriched = state.shops.map((shop) => {
    const shopId = shop.shopId || shop.id;
    const sub = state.subscriptions.get(shopId) || null;
    const user = state.users.get(shop.ownerUid) || null;
    const effStatus = computeEffectiveStatus(sub, now);
    const expiryMs = sub ? Math.max(Number(sub.paidExpiryMillis || 0), Number(sub.trialExpiryMillis || 0)) : 0;
    const daysLeft = expiryMs > now ? Math.ceil((expiryMs - now) / DAY_MS) : 0;
    return { shop, shopId, sub, user, effStatus, expiryMs, daysLeft };
  });

  els.countShopAll.textContent = String(enriched.length);
  els.countShopActive.textContent = String(
    enriched.filter((x) => x.effStatus === "ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) > now)).length
  );
  els.countShopTrial.textContent = String(
    enriched.filter((x) => x.effStatus === "TRIAL_ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) <= now)).length
  );
  els.countShopPending.textContent = String(enriched.filter((x) => x.effStatus === "PAYMENT_PENDING").length);
  els.countShopExpired.textContent = String(enriched.filter((x) => x.effStatus === "EXPIRED" || x.effStatus === "TRIAL_EXPIRED").length);
  els.countShopSuspended.textContent = String(enriched.filter((x) => x.effStatus === "SUSPENDED").length);

  let rows = enriched;
  if (state.shopFilter === "ACTIVE") {
    rows = rows.filter((x) => x.effStatus === "ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) > now));
  } else if (state.shopFilter === "TRIAL") {
    rows = rows.filter((x) => x.effStatus === "TRIAL_ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) <= now));
  } else if (state.shopFilter === "PAYMENT_PENDING") {
    rows = rows.filter((x) => x.effStatus === "PAYMENT_PENDING");
  } else if (state.shopFilter === "EXPIRED") {
    rows = rows.filter((x) => x.effStatus === "EXPIRED" || x.effStatus === "TRIAL_EXPIRED" || x.effStatus === "NO_SUB");
  } else if (state.shopFilter === "SUSPENDED") {
    rows = rows.filter((x) => x.effStatus === "SUSPENDED");
  }

  if (state.shopSearch) {
    const q = state.shopSearch;
    rows = rows.filter(
      (x) =>
        (x.shop.shopName || "").toLowerCase().includes(q) ||
        (x.shop.ownerName || "").toLowerCase().includes(q) ||
        (x.shop.mobileNumber || "").toLowerCase().includes(q) ||
        (x.user?.email || "").toLowerCase().includes(q) ||
        x.shopId.toLowerCase().includes(q)
    );
  }

  if (rows.length === 0) {
    els.shopsTableBody.innerHTML = "";
    els.shopsEmptyState.classList.remove("hidden");
    return;
  }

  els.shopsEmptyState.classList.add("hidden");
  els.shopsTableBody.innerHTML = rows
    .map(({ shop, shopId, sub, user, effStatus, expiryMs, daysLeft }) => {
      const isSuspended = effStatus === "SUSPENDED";
      return `
      <tr>
        <td>
          <div class="cell-title">${escapeHtml(shop.shopName || "Unnamed Shop")}</div>
          <div class="cell-sub mono">${escapeHtml(shopId)}</div>
        </td>
        <td>
          <div class="cell-title">${escapeHtml(shop.ownerName || "—")}</div>
          <div class="cell-sub">${escapeHtml(shop.mobileNumber || "—")}${user?.email ? ` &middot; ${escapeHtml(user.email)}` : ""}</div>
        </td>
        <td>${statusPillHtml(effStatus)}</td>
        <td>
          <div class="cell-title">${expiryMs ? formatDateShortIst(expiryMs) : "—"}</div>
          <div class="cell-sub">${daysLeft > 0 ? `${daysLeft} day${daysLeft === 1 ? "" : "s"} left` : "Expired / Locked"}</div>
        </td>
        <td class="mono">${escapeHtml(sub?.lastApprovedUtr || "—")}</td>
        <td class="text-right">
          <div class="row-actions">
            <button type="button" class="btn btn-primary btn-sm" data-extend-shop="${escapeHtml(shopId)}">Manage Plan / Days</button>
            ${
              isSuspended
                ? `<button type="button" class="btn btn-emerald btn-sm" data-unsuspend-shop="${escapeHtml(shopId)}">Reactivate</button>`
                : `<button type="button" class="btn btn-ghost-danger btn-sm" data-suspend-shop="${escapeHtml(shopId)}">Suspend</button>`
            }
          </div>
        </td>
      </tr>`;
    })
    .join("");

  els.shopsTableBody.querySelectorAll("[data-extend-shop]").forEach((btn) => {
    btn.addEventListener("click", () => openShopManageModal(btn.dataset.extendShop));
  });

  els.shopsTableBody.querySelectorAll("[data-suspend-shop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const shopId = btn.dataset.suspendShop;
      const shop = state.shops.find((s) => (s.shopId || s.id) === shopId);
      if (!shop) return;
      askConfirm({
        title: `Suspend "${shop.shopName}"?`,
        message: "This will immediately pause access for this shop in the Android app until you reactivate it.",
        okLabel: "Suspend Shop",
        okClass: "btn-danger",
        onConfirm: () => setShopSuspended(shop, true),
      });
    });
  });

  els.shopsTableBody.querySelectorAll("[data-unsuspend-shop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const shopId = btn.dataset.unsuspendShop;
      const shop = state.shops.find((s) => (s.shopId || s.id) === shopId);
      if (!shop) return;
      setShopSuspended(shop, false);
    });
  });
}

function setShopManageMode(mode) {
  state.manageMode = mode;
  els.shopManageTabs.querySelectorAll("[data-manage-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.manageMode === mode);
  });
  document.querySelectorAll("[data-manage-pane]").forEach((pane) => {
    pane.classList.toggle("active", pane.dataset.managePane === mode);
  });
  updateExtendExpiryPreview();
}

function openShopManageModal(shopId) {
  const shop = state.shops.find((s) => (s.shopId || s.id) === shopId);
  if (!shop) return;
  const sub = state.subscriptions.get(shopId) || null;
  const now = Date.now();
  const paidExp = Number(sub?.paidExpiryMillis || 0);
  const trialExp = Number(sub?.trialExpiryMillis || 0);
  const paidDaysLeft = paidExp > now ? Math.ceil((paidExp - now) / DAY_MS) : 0;
  const trialDaysLeft = trialExp > now ? Math.ceil((trialExp - now) / DAY_MS) : 0;
  const effStatus = computeEffectiveStatus(sub, now);

  state.extendTargetApp = "MY_MERCHANT";
  state.extendShopId = shopId;
  els.extendShopDesc.textContent = `Manage monthly validity, increase or decrease paid days, or adjust free trial days for "${shop.shopName}" (${shop.ownerName}).`;
  els.extendCurrentSummary.innerHTML = `
    <div><strong>Current Status:</strong> ${escapeHtml(effStatus.replace(/_/g, " "))}</div>
    <div><strong>Paid Expiry:</strong> ${paidExp > 0 ? `${escapeHtml(formatDateShortIst(paidExp))} (${paidDaysLeft}d left)` : "None"}</div>
    <div><strong>Trial Expiry:</strong> ${trialExp > 0 ? `${escapeHtml(formatDateShortIst(trialExp))} (${trialDaysLeft}d left)` : "None"}</div>
  `;

  els.extendMonthsInput.value = 1;
  els.paidExactDaysInput.value = paidDaysLeft;
  els.trialExactDaysInput.value = trialDaysLeft > 0 ? Math.min(90, trialDaysLeft) : clampTrialDays(state.appConfig.trialDays);
  els.extendNoteInput.value = "";

  setShopManageMode("monthly");
  openModal("extend-modal");
}

els.shopManageTabs.querySelectorAll("[data-manage-mode]").forEach((btn) => {
  btn.addEventListener("click", () => setShopManageMode(btn.dataset.manageMode));
});

function updateExtendExpiryPreview() {
  if (!els.extendExpiryPreview) return;
  const shopId = state.extendShopId;
  const sub = shopId
    ? state.extendTargetApp === "OWNBAZAAR"
      ? state.obSubscriptions.get(shopId)
      : state.subscriptions.get(shopId)
    : null;
  const now = Date.now();

  els.extendExpiryPreview.classList.remove("preview-danger");

  if (state.manageMode === "monthly") {
    const months = Math.max(1, Math.min(36, Math.round(Number(els.extendMonthsInput.value) || 1)));
    const baseMillis = Math.max(
      now,
      Number(sub?.paidExpiryMillis || 0),
      Number(sub?.trialExpiryMillis || 0)
    );
    const targetMillis = nextFirstOfMonthIstMillis(baseMillis, months);
    els.extendExpiryPreview.textContent = `Monthly Plan: Will stay active until ${formatDateShortIst(targetMillis)} (12:00 AM IST)`;
  } else if (state.manageMode === "paid-days") {
    const days = Math.max(0, Math.min(3650, Math.round(Number(els.paidExactDaysInput.value) || 0)));
    if (days === 0) {
      els.extendExpiryPreview.classList.add("preview-danger");
      els.extendExpiryPreview.textContent =
        "0 paid days: Will immediately EXPIRE paid plan and lock the shop's My Shop app (unless active trial remains).";
    } else {
      const targetMillis = now + days * DAY_MS;
      els.extendExpiryPreview.textContent = `Paid Days Adjusted: Active for ${days} day${days === 1 ? "" : "s"} — expires ${formatDateShortIst(targetMillis)} IST`;
    }
  } else {
    const days = clampTrialDays(els.trialExactDaysInput.value);
    if (days === 0) {
      els.extendExpiryPreview.classList.add("preview-danger");
      els.extendExpiryPreview.textContent =
        "0 trial days: Will immediately END free trial for this shop.";
    } else {
      const targetMillis = now + days * DAY_MS;
      els.extendExpiryPreview.textContent = `Free Trial Adjusted: ${days} day${days === 1 ? "" : "s"} left — trial ends ${formatDateShortIst(targetMillis)} IST`;
    }
  }
}

document.querySelectorAll(".quick-months-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.extendMonthsInput.value = btn.dataset.months;
    updateExtendExpiryPreview();
  });
});

document.querySelectorAll(".paid-delta-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const delta = Number(btn.dataset.delta || 0);
    const cur = Math.max(0, Math.round(Number(els.paidExactDaysInput.value) || 0));
    els.paidExactDaysInput.value = Math.max(0, Math.min(3650, cur + delta));
    updateExtendExpiryPreview();
  });
});

els.paidExpireNowBtn.addEventListener("click", () => {
  els.paidExactDaysInput.value = 0;
  updateExtendExpiryPreview();
});

document.querySelectorAll(".trial-quick-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.trialExactDaysInput.value = clampTrialDays(btn.dataset.trial);
    updateExtendExpiryPreview();
  });
});

[els.extendMonthsInput, els.paidExactDaysInput, els.trialExactDaysInput].forEach((input) => {
  input.addEventListener("input", updateExtendExpiryPreview);
});

els.extendShopForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.extendTargetApp === "OWNBAZAAR") {
    await applyObStorePlanAdjustment();
    return;
  }
  const shopId = state.extendShopId;
  const shop = state.shops.find((s) => (s.shopId || s.id) === shopId);
  if (!shop) return;

  const mode = state.manageMode;
  const refNote = (els.extendNoteInput.value.trim() || "ADMIN_ADJUSTED").slice(0, 64);
  const planPrice = Math.max(1, Math.min(100000, Math.round(Number(state.appConfig.planPriceInr) || 299)));
  const now = Date.now();
  let successSummary = "";

  els.confirmExtendBtn.disabled = true;
  els.confirmExtendBtn.textContent = "Syncing...";

  try {
    await runTransaction(db, async (tx) => {
      const subRef = doc(db, "subscriptions", shopId);
      const subSnap = await tx.get(subRef);
      const existingSub = subSnap.exists() ? subSnap.data() : null;
      const memberUids =
        (existingSub && Array.isArray(existingSub.memberUids) && existingSub.memberUids.length
          ? existingSub.memberUids
          : shop.memberUids) || [shop.ownerUid];

      const existingTrialStart = Number(existingSub?.trialStartMillis || 0) || now;
      const existingTrialExp = Number(existingSub?.trialExpiryMillis || 0);
      const existingPaidStart = Number(existingSub?.paidStartMillis || 0);
      const existingPaidExp = Number(existingSub?.paidExpiryMillis || 0);

      let updatePayload = {};
      let notifType = "SUBSCRIPTION_APPROVED";
      let notifTitle = "Subscription Updated by Admin";
      let notifMsg = "";

      if (mode === "monthly") {
        const months = Math.round(Number(els.extendMonthsInput.value));
        if (!Number.isInteger(months) || months < 1 || months > 36) {
          throw new Error("Enter valid months between 1 and 36.");
        }
        const baseMillis = Math.max(now, existingPaidExp, existingTrialExp);
        const newExpiryMillis = nextFirstOfMonthIstMillis(baseMillis, months);
        const effectiveDays = Math.max(1, Math.min(3650, Math.round((newExpiryMillis - now) / DAY_MS)));
        const label = formatDateShortIst(newExpiryMillis);
        updatePayload = {
          status: "ACTIVE",
          planPriceInr: planPrice,
          planDays: effectiveDays,
          paidStartMillis: existingPaidStart > 0 ? existingPaidStart : now,
          paidExpiryMillis: newExpiryMillis,
          lastApprovedUtr: refNote,
        };
        notifTitle = "Subscription Extended by Admin";
        notifMsg = `Admin activated your My Shop monthly plan (${months} month${months === 1 ? "" : "s"}). Valid until ${label} (1st of month).`;
        successSummary = `Activated "${shop.shopName}" until ${label}!`;
      } else if (mode === "paid-days") {
        const days = Math.round(Number(els.paidExactDaysInput.value));
        if (!Number.isInteger(days) || days < 0 || days > 3650) {
          throw new Error("Enter valid paid days between 0 and 3650.");
        }
        if (days === 0) {
          const expiredPaidMs = Math.max(1, now - 1000);
          const nextStatus = existingTrialExp > now ? "TRIAL_ACTIVE" : "EXPIRED";
          updatePayload = {
            status: nextStatus,
            planPriceInr: planPrice,
            planDays: Math.max(1, Number(existingSub?.planDays || 30)),
            paidStartMillis: existingPaidStart > 0 ? existingPaidStart : expiredPaidMs,
            paidExpiryMillis: expiredPaidMs,
            lastApprovedUtr: refNote,
          };
          notifType = "SUBSCRIPTION_EXPIRED";
          notifTitle = "Subscription Validity Updated";
          notifMsg = "Your My Shop paid subscription validity was updated by Admin. Please renew to continue full access.";
          successSummary = `Paid plan expired immediately for "${shop.shopName}".`;
        } else {
          const newExpiryMillis = now + days * DAY_MS;
          const label = formatDateShortIst(newExpiryMillis);
          updatePayload = {
            status: "ACTIVE",
            planPriceInr: planPrice,
            planDays: Math.max(1, Math.min(3650, days)),
            paidStartMillis: existingPaidStart > 0 ? existingPaidStart : now,
            paidExpiryMillis: newExpiryMillis,
            lastApprovedUtr: refNote,
          };
          notifTitle = "Subscription Days Updated";
          notifMsg = `Admin updated your My Shop paid subscription to ${days} day${days === 1 ? "" : "s"} remaining (valid until ${label}).`;
          successSummary = `Updated "${shop.shopName}" paid validity to ${days}d (till ${label}).`;
        }
      } else {
        const days = Math.round(Number(els.trialExactDaysInput.value));
        if (!Number.isInteger(days) || days < 0 || days > 90) {
          throw new Error("Enter valid trial days between 0 and 90.");
        }
        const paidStillActive = existingPaidExp > now;
        if (days === 0) {
          const endTrialMs = Math.max(existingTrialStart, now - 1000);
          updatePayload = {
            status: paidStillActive ? "ACTIVE" : "TRIAL_EXPIRED",
            trialStartMillis: existingTrialStart,
            trialExpiryMillis: endTrialMs,
          };
          notifType = paidStillActive ? "SUBSCRIPTION_APPROVED" : "SUBSCRIPTION_EXPIRED";
          notifTitle = "Free Trial Ended";
          notifMsg = "Your My Shop free trial period was updated by Admin. Subscribe anytime to continue.";
          successSummary = `Ended free trial for "${shop.shopName}".`;
        } else {
          const newTrialExp = now + days * DAY_MS;
          const label = formatDateShortIst(newTrialExp);
          updatePayload = {
            status: paidStillActive ? "ACTIVE" : "TRIAL_ACTIVE",
            trialStartMillis: existingTrialStart,
            trialExpiryMillis: newTrialExp,
          };
          notifTitle = "Free Trial Updated by Admin";
          notifMsg = `Admin set your My Shop free trial to ${days} day${days === 1 ? "" : "s"} remaining (ends ${label}).`;
          successSummary = `Updated "${shop.shopName}" free trial to ${days}d (till ${label}).`;
        }
      }

      if (subSnap.exists()) {
        tx.update(subRef, {
          ...updatePayload,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(subRef, {
          shopId,
          ownerUid: shop.ownerUid,
          memberUids,
          status: updatePayload.status || "TRIAL_EXPIRED",
          planPriceInr: planPrice,
          planDays: updatePayload.planDays || 30,
          trialStartMillis: updatePayload.trialStartMillis ?? now,
          trialExpiryMillis: updatePayload.trialExpiryMillis ?? now,
          paidStartMillis: updatePayload.paidStartMillis ?? 0,
          paidExpiryMillis: updatePayload.paidExpiryMillis ?? 0,
          lastApprovedUtr: updatePayload.lastApprovedUtr ?? refNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const notifRef = doc(collection(db, "notifications"));
      tx.set(notifRef, {
        shopId,
        ownerUid: shop.ownerUid,
        memberUids,
        type: notifType,
        title: notifTitle,
        message: notifMsg.slice(0, 400),
        referenceId: refNote,
        read: false,
        createdAt: serverTimestamp(),
      });
    });

    closeModal("extend-modal");
    showToast(successSummary);
  } catch (err) {
    showToast(`Update failed: ${formatFirestoreError(err)}`, "error");
  } finally {
    els.confirmExtendBtn.disabled = false;
    els.confirmExtendBtn.textContent = "Apply Changes Now";
  }
});

async function setShopSuspended(shop, suspend) {
  const shopId = shop.shopId || shop.id;
  const sub = state.subscriptions.get(shopId);
  const now = Date.now();
  const planPrice = Math.max(1, Math.min(100000, Math.round(Number(state.appConfig.planPriceInr) || 299)));
  const planDays = Math.max(1, Math.min(3650, Math.round(Number(state.appConfig.planDays) || 30)));
  const memberUids = (sub?.memberUids?.length ? sub.memberUids : shop.memberUids) || [shop.ownerUid];

  try {
    const subRef = doc(db, "subscriptions", shopId);
    if (sub) {
      await updateDoc(subRef, {
        status: suspend ? "SUSPENDED" : computeFallbackStatus(sub, now),
        planPriceInr: Number(sub.planPriceInr) >= 1 ? Math.round(Number(sub.planPriceInr)) : planPrice,
        planDays: Number(sub.planDays) >= 1 ? Math.round(Number(sub.planDays)) : planDays,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(subRef, {
        shopId,
        ownerUid: shop.ownerUid,
        memberUids,
        status: suspend ? "SUSPENDED" : "TRIAL_EXPIRED",
        planPriceInr: planPrice,
        planDays,
        trialStartMillis: now,
        trialExpiryMillis: now,
        paidStartMillis: 0,
        paidExpiryMillis: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await setDoc(doc(collection(db, "notifications")), {
      shopId,
      ownerUid: shop.ownerUid,
      memberUids,
      type: suspend ? "SUBSCRIPTION_EXPIRED" : "SUBSCRIPTION_APPROVED",
      title: suspend ? "Account Suspended by Admin" : "Account Reactivated",
      message: suspend
        ? "Your My Merchant access has been paused by Admin. Please contact support."
        : "Your My Merchant access has been restored by Admin.",
      referenceId: shopId,
      read: false,
      createdAt: serverTimestamp(),
    });

    showToast(suspend ? `"${shop.shopName}" suspended.` : `"${shop.shopName}" reactivated!`);
  } catch (err) {
    showToast(`Action failed: ${formatFirestoreError(err)}`, "error");
  }
}

// ============================================================================
// System, Maintenance Mode & App Version Control (My Merchant)
// ============================================================================

els.sysMaintToggle.addEventListener("change", () => {
  els.maintWarningBanner.classList.toggle("hidden", !els.sysMaintToggle.checked);
});

els.systemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const maintMode = els.sysMaintToggle.checked;
  const maintMsg = els.sysMaintMsg.value.trim() || DEFAULT_APP_CONFIG.maintenanceMessage;
  const latestCode = Math.round(Number(els.sysLatestCode.value));
  const latestName = els.sysLatestName.value.trim();
  const minCode = Math.round(Number(els.sysMinCode.value));
  const updateUrl = normalizeDirectDownloadUrl(els.sysUpdateUrl.value.trim());
  const updateNotes = els.sysUpdateNotes.value.trim();

  if (!Number.isInteger(latestCode) || latestCode < 1 || latestCode > 100000) {
    return showToast("Latest version code must be a positive integer.", "error");
  }
  if (!Number.isInteger(minCode) || minCode < 1 || minCode > 100000) {
    return showToast("Minimum supported version code must be a positive integer.", "error");
  }
  if (minCode > latestCode) {
    return showToast("Minimum supported version code cannot exceed Latest version code.", "error");
  }
  if (!latestName) {
    return showToast("Latest version name is required.", "error");
  }
  if (updateUrl && !/^https?:\/\//i.test(updateUrl)) {
    return showToast("Download URL must start with https://", "error");
  }

  const doSave = async () => {
    els.saveSystemBtn.disabled = true;
    els.saveSystemBtn.textContent = "Syncing...";
    try {
      const payload = buildFullAppConfigPayload({
        maintenanceMode: maintMode,
        maintenanceMessage: maintMsg,
        latestAppVersionCode: latestCode,
        latestAppVersionName: latestName,
        minSupportedVersionCode: minCode,
        updateUrl,
        updateNotes,
      });
      await setDoc(doc(db, "appConfig", APP_CONFIG_DOC_ID), payload);
      showToast(
        maintMode
          ? "Maintenance Mode ENABLED & synced to all apps!"
          : "System & App Update controls synced live!"
      );
    } catch (err) {
      showToast(`Failed to save system config: ${formatFirestoreError(err)}`, "error");
    } finally {
      els.saveSystemBtn.disabled = false;
      els.saveSystemBtn.textContent = "Save & Sync System Controls";
    }
  };

  if (maintMode && !state.appConfig.maintenanceMode) {
    askConfirm({
      title: "Enable Maintenance Mode?",
      message:
        "This will immediately lock all online My Merchant Android users behind the Maintenance Screen until you turn it back off.",
      okLabel: "Enable Maintenance Mode",
      okClass: "btn-danger",
      onConfirm: doSave,
    });
  } else {
    await doSave();
  }
});

// ============================================================================
// Global Releases & APK Upload Publisher (Direct Link)
// ============================================================================

function syncReleaseVastraToggleVisibility() {
  const slot = els.relProjectSlot.value;
  const syncable = slot === "VASTRAOS" || slot === "OWNBAZAAR";
  els.relSyncVastraRow.classList.toggle("hidden", !syncable);
  if (els.relSyncTitle) {
    els.relSyncTitle.textContent =
      slot === "OWNBAZAAR"
        ? "Also Sync to OwnBazaar In-App Updater"
        : "Also Sync to My Merchant In-App Updater";
  }
  if (els.relSyncHelp) {
    els.relSyncHelp.textContent =
      slot === "OWNBAZAAR"
        ? "Updates Latest Version & APK link in ownbazaar_config/global_billing for OwnBazaar sellers"
        : "Updates Latest Version & APK link so existing My Merchant users get the in-app Update prompt";
  }
}

els.relProjectSlot.addEventListener("change", () => {
  if (els.relProjectSlot.value === "GAMES") {
    els.relCategory.value = "GAME";
  } else if (els.relProjectSlot.value === "VASTRAOS") {
    els.relCategory.value = "APP";
    if (!els.relAppName.value.trim()) els.relAppName.value = "My Merchant";
  } else if (els.relProjectSlot.value === "OWNBAZAAR") {
    els.relCategory.value = "APP";
    if (!els.relAppName.value.trim()) els.relAppName.value = "OwnBazaar";
  }
  syncReleaseVastraToggleVisibility();
});

function updateReleaseIconPreview() {
  const src = toBase64ImageSrc(state.pendingReleaseIconBase64);
  if (src) {
    els.relIconPreview.innerHTML = `<img src="${src}" alt="App icon preview" />`;
    els.relIconClearBtn.classList.remove("hidden");
  } else {
    els.relIconPreview.innerHTML = `<span>No Icon</span>`;
    els.relIconClearBtn.classList.add("hidden");
  }
}

els.relIconPickBtn.addEventListener("click", () => els.relIconFileInput.click());
els.relIconFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    state.pendingReleaseIconBase64 = await compressImageToRawBase64(file, 192, MAX_ICON_BASE64_LEN, false);
    updateReleaseIconPreview();
    showToast("App icon compressed & ready!");
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.relIconClearBtn.addEventListener("click", () => {
  state.pendingReleaseIconBase64 = "";
  updateReleaseIconPreview();
});

// ============================================================================
// Instant Zero-Quota APK Link Publisher (Google Drive / MediaFire / Dropbox)
// ============================================================================

function updateReleaseUrlHint() {
  if (!els.relUrlHint) return;
  const raw = (els.relDownloadUrl?.value || "").trim();
  els.relUrlHint.classList.remove("hint-success", "hint-warn");

  if (!raw) {
    els.relUrlHint.textContent =
      "Supports Google Drive share links (auto-converted), Dropbox links (auto-converted to direct download), MediaFire, and direct .apk HTTPS URLs.";
    return;
  }
  if (!isSafeHttpsUrl(raw)) {
    els.relUrlHint.classList.add("hint-warn");
    els.relUrlHint.textContent = "Link must start with https:// (paste full Google Drive, MediaFire, or Dropbox URL).";
    return;
  }
  if (/drive\.google\.com|drive\.usercontent\.google\.com/i.test(raw)) {
    els.relUrlHint.classList.add("hint-success");
    els.relUrlHint.textContent = "Google Drive link detected — auto-converted to 1-tap direct APK download ✓";
    return;
  }
  if (/dropbox\.com/i.test(raw)) {
    els.relUrlHint.classList.add("hint-success");
    els.relUrlHint.textContent = "Dropbox link detected — auto-converted to direct download (dl=1) ✓";
    return;
  }
  if (/mediafire\.com/i.test(raw)) {
    els.relUrlHint.classList.add("hint-success");
    els.relUrlHint.textContent = "MediaFire link ready ✓";
    return;
  }
  if (/\.apk(\?|$)/i.test(raw)) {
    els.relUrlHint.classList.add("hint-success");
    els.relUrlHint.textContent = "Direct HTTPS .APK link ready ✓";
    return;
  }
  els.relUrlHint.textContent = "Valid HTTPS download link ready ✓";
}

if (els.relDownloadUrl) {
  els.relDownloadUrl.addEventListener("input", updateReleaseUrlHint);
}

function resetReleaseForm() {
  els.relEditId.value = "";
  els.releaseFormTitle.textContent = "Publish New App / Game Update";
  els.releaseResetBtn.classList.add("hidden");
  els.relSaveBtn.textContent = "Publish Release Live";
  els.relProjectSlot.value = "VASTRAOS";
  els.relCategory.value = "APP";
  els.relAppName.value = "";
  els.relFileSize.value = "";
  els.relVersionName.value = "";
  els.relVersionCode.value = "2";
  els.relDownloadUrl.value = "";
  els.relNotes.value = "";
  els.relPublishedToggle.checked = true;
  els.relSyncVastraToggle.checked = true;
  state.pendingReleaseIconBase64 = "";
  updateReleaseIconPreview();
  updateReleaseUrlHint();
  syncReleaseVastraToggleVisibility();
}

els.releaseResetBtn.addEventListener("click", resetReleaseForm);

function loadReleaseIntoForm(rel) {
  els.relEditId.value = rel.id;
  els.releaseFormTitle.textContent = `Edit Release: ${rel.appName}`;
  els.releaseResetBtn.classList.remove("hidden");
  els.relSaveBtn.textContent = "Save Release Changes";
  els.relProjectSlot.value = rel.projectSlot || "APPS";
  els.relCategory.value = rel.category || "APP";
  els.relAppName.value = rel.appName || "";
  els.relFileSize.value = rel.fileSizeLabel || "";
  els.relVersionName.value = rel.versionName || "";
  els.relVersionCode.value = Number(rel.versionCode || 1);
  els.relDownloadUrl.value = rel.downloadUrl || "";
  els.relNotes.value = rel.releaseNotes || "";
  els.relPublishedToggle.checked = rel.published !== false;
  els.relSyncVastraToggle.checked = rel.projectSlot === "VASTRAOS" || rel.projectSlot === "OWNBAZAAR";
  state.pendingReleaseIconBase64 = rel.iconBase64 || "";
  updateReleaseIconPreview();
  updateReleaseUrlHint();
  syncReleaseVastraToggleVisibility();
  switchTab("releases");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

els.releaseForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.user) return;

  const editId = els.relEditId.value.trim();
  const projectSlot = els.relProjectSlot.value || "APPS";
  const category = els.relCategory.value || "APP";
  const appName = els.relAppName.value.trim().slice(0, 100);
  const fileSizeLabel = els.relFileSize.value.trim().slice(0, 40);
  const versionName = els.relVersionName.value.trim().slice(0, 40);
  const versionCode = Math.round(Number(els.relVersionCode.value));
  const downloadUrl = normalizeDirectDownloadUrl(els.relDownloadUrl.value.trim()).slice(0, 1000);
  const releaseNotes = els.relNotes.value.trim().slice(0, 1000);
  const published = els.relPublishedToggle.checked;
  const syncVastra = projectSlot === "VASTRAOS" && els.relSyncVastraToggle.checked;
  const syncOwnBazaar = projectSlot === "OWNBAZAAR" && els.relSyncVastraToggle.checked;

  if (!appName) return showToast("App or Game name is required.", "error");
  if (!versionName) return showToast("Version name is required (e.g. 1.2.0).", "error");
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 100000) {
    return showToast("Version code must be between 1 and 100000.", "error");
  }
  if (!isSafeHttpsUrl(downloadUrl)) {
    return showToast("Paste a valid https:// Google Drive, MediaFire, Dropbox, or direct APK link.", "error");
  }

  els.relSaveBtn.disabled = true;
  els.relSaveBtn.textContent = "Publishing...";

  try {
    const docId = editId || `${slugifyId(appName) || "release"}-${Date.now().toString(36)}`;
    const existing = state.publicReleases.find((r) => r.id === docId);

    const payload = {
      releaseId: docId,
      deliveryType: "URL",
      projectSlot,
      category,
      appName,
      versionName,
      versionCode,
      downloadUrl,
      fileSizeLabel,
      releaseNotes,
      iconBase64: state.pendingReleaseIconBase64 || "",
      published,
      featured: projectSlot === "VASTRAOS" || projectSlot === "OWNBAZAAR",
      createdAt: existing?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, PUBLIC_RELEASES_COLLECTION, docId), payload);

    // Optional 1-click sync to My Merchant In-App Updater
    if (syncVastra) {
      const cfgPayload = buildFullAppConfigPayload({
        latestAppVersionCode: versionCode,
        latestAppVersionName: versionName,
        updateUrl: downloadUrl.slice(0, 500),
        updateNotes: releaseNotes.slice(0, 500),
      });
      await setDoc(doc(db, "appConfig", APP_CONFIG_DOC_ID), cfgPayload);
      els.sysLatestCode.value = versionCode;
      els.sysLatestName.value = versionName;
      els.sysUpdateUrl.value = downloadUrl.slice(0, 500);
      els.sysUpdateNotes.value = releaseNotes.slice(0, 500);
    }

    // Optional 1-click sync to OwnBazaar In-App Updater
    if (syncOwnBazaar) {
      try {
        const obCfgPayload = buildFullObConfigPayload({
          latestAppVersionCode: versionCode,
          latestAppVersionName: versionName,
          updateUrl: downloadUrl.slice(0, 500),
          updateNotes: releaseNotes.slice(0, 500),
        });
        await setDoc(doc(obDb, OWNBAZAAR_COLLECTIONS.config, OWNBAZAAR_CONFIG_DOC_ID), obCfgPayload, {
          merge: true,
        });
        if (els.obSysLatestCode) els.obSysLatestCode.value = versionCode;
        if (els.obSysLatestName) els.obSysLatestName.value = versionName;
        if (els.obSysUpdateUrl) els.obSysUpdateUrl.value = downloadUrl.slice(0, 500);
        if (els.obSysUpdateNotes) els.obSysUpdateNotes.value = releaseNotes.slice(0, 500);
      } catch (obErr) {
        console.warn("OwnBazaar release sync warning:", obErr);
      }
    }

    // Fire optional shared Telegram notification on new live release
    if (published && state.appConfig.telegramWebhookUrl?.startsWith("https://")) {
      fetch(state.appConfig.telegramWebhookUrl.trim(), {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          event: "NEW_RELEASE_PUBLISHED",
          projectName: appName,
          versionName,
          versionCode,
          category: categoryLabel(category),
          downloadUrl,
          adminPanelUrl: state.appConfig.adminPanelUrl || "",
          timestampIst: formatDateTime(Date.now()) + " IST",
        }),
      }).catch(() => {});
    }

    showToast(
      published
        ? `${appName} v${versionName} is now LIVE on the Public Downloads Storefront!`
        : `${appName} v${versionName} saved as hidden draft.`
    );
    resetReleaseForm();
  } catch (err) {
    showToast(`Failed to publish release: ${formatFirestoreError(err)}`, "error");
  } finally {
    els.relSaveBtn.disabled = false;
    els.relSaveBtn.textContent = els.relEditId.value ? "Save Release Changes" : "Publish Release Live";
  }
});

function renderReleaseAdminCards(container, releases, emptyText) {
  if (!container) return;
  if (!releases.length) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(emptyText)}</div>`;
    return;
  }

  container.innerHTML = releases
    .map((rel) => {
      const iconSrc = toBase64ImageSrc(rel.iconBase64);
      const initial = escapeHtml((rel.appName || "S").charAt(0).toUpperCase());
      const isLive = rel.published !== false && isSafeHttpsUrl(normalizeDirectDownloadUrl(rel.downloadUrl));
      return `
      <div class="release-admin-card">
        <div class="release-admin-head">
          <div class="release-admin-left">
            <div class="release-mini-icon">
              ${iconSrc ? `<img src="${iconSrc}" alt="${escapeHtml(rel.appName)}" />` : initial}
            </div>
            <div>
              <div class="mini-req-title">${escapeHtml(rel.appName)} <span class="mono">v${escapeHtml(rel.versionName)}</span></div>
              <div class="mini-req-sub">${escapeHtml(slotLabel(rel.projectSlot))} &middot; ${escapeHtml(categoryLabel(rel.category))}${
        rel.fileSizeLabel ? ` &middot; ${escapeHtml(rel.fileSizeLabel)}` : ""
      }</div>
            </div>
          </div>
          <span class="pill pill-compact ${isLive ? "pill-success" : "pill-neutral"}">${isLive ? "LIVE" : "DRAFT"}</span>
        </div>
        <div class="release-admin-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-edit-rel="${escapeHtml(rel.id)}">Edit</button>
          <button type="button" class="btn btn-secondary btn-sm" data-toggle-rel="${escapeHtml(rel.id)}">${
        rel.published !== false ? "Hide" : "Publish"
      }</button>
          <button type="button" class="btn btn-secondary btn-sm" data-copy-rel="${escapeHtml(rel.id)}">Copy APK Link</button>
          <button type="button" class="btn btn-ghost-danger btn-sm" data-del-rel="${escapeHtml(rel.id)}">Delete</button>
        </div>
      </div>`;
    })
    .join("");

  container.querySelectorAll("[data-edit-rel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rel = state.publicReleases.find((r) => r.id === btn.dataset.editRel);
      if (rel) loadReleaseIntoForm(rel);
    });
  });

  container.querySelectorAll("[data-toggle-rel]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const rel = state.publicReleases.find((r) => r.id === btn.dataset.toggleRel);
      if (!rel) return;
      try {
        await updateDoc(doc(db, PUBLIC_RELEASES_COLLECTION, rel.id), {
          published: rel.published === false,
          updatedAt: serverTimestamp(),
        });
        showToast(rel.published === false ? `${rel.appName} is now LIVE!` : `${rel.appName} hidden from public store.`);
      } catch (err) {
        showToast(`Failed to update visibility: ${formatFirestoreError(err)}`, "error");
      }
    });
  });

  container.querySelectorAll("[data-copy-rel]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const rel = state.publicReleases.find((r) => r.id === btn.dataset.copyRel);
      if (!rel) return;
      const link = normalizeDirectDownloadUrl(rel.downloadUrl);
      if (!isSafeHttpsUrl(link)) {
        showToast("Edit this release and add a valid HTTPS APK link first.", "error");
        return;
      }
      try {
        await navigator.clipboard.writeText(link);
        showToast("Direct APK download link copied!");
      } catch {
        showToast("Clipboard blocked.", "error");
      }
    });
  });

  container.querySelectorAll("[data-del-rel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rel = state.publicReleases.find((r) => r.id === btn.dataset.delRel);
      if (!rel) return;
      askConfirm({
        title: `Delete "${rel.appName} v${rel.versionName}"?`,
        message: "This will immediately remove this APK from the public Sarfu Tech downloads page.",
        okLabel: "Delete Release",
        okClass: "btn-danger",
        onConfirm: async () => {
          try {
            await deleteDoc(doc(db, PUBLIC_RELEASES_COLLECTION, rel.id));
            showToast(`Deleted "${rel.appName}" release.`);
          } catch (err) {
            showToast(`Delete failed: ${formatFirestoreError(err)}`, "error");
          }
        },
      });
    });
  });
}

function renderAdminReleases() {
  renderReleaseAdminCards(
    els.adminReleasesList,
    state.publicReleases,
    "No releases published yet. Paste a Google Drive, MediaFire, or Dropbox APK link on the left to go live in 1 second!"
  );
}

syncReleaseVastraToggleVisibility();

// ============================================================================
// Universal Live Alerts 24/7 Engine (Gmail Apps Script / Any HTTPS Webhook)
// ============================================================================

const OWNBAZAAR_GMAIL_APPS_SCRIPT = `function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents || "{}");
    var toEmail = data.toEmail || "${ALLOWED_ADMIN_EMAIL}";
    var ev = String(data.event || "NOTIFICATION");
    var app = data.projectName || "OwnBazaar / My Merchant";
    var store = data.storeName || data.shopName || "-";
    var slug = data.storeSlug ? ("/" + data.storeSlug) : "";
    var owner = data.ownerName || "-";
    var mobile = data.mobileNumber || "-";
    var userEmail = data.email || "-";
    var amount = data.amountInr ? ("₹" + data.amountInr) : "";
    var plan = data.planLabel || "";
    var utr = data.utrNumber || "";
    var reason = data.reason || "";
    var adminUrl = data.adminPanelUrl || "";
    var ts = data.timestampIst || new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

    var subject = "[" + app + "] ";
    if (ev === "OWNBAZAAR_NEW_STORE" || ev === "NEW_SHOP_REGISTERED") {
      subject += "New Shop Created: " + store + (amount ? " (" + amount + ")" : "");
    } else if (ev === "OWNBAZAAR_SUBSCRIPTION_PAYMENT" || ev === "NEW_UTR_SUBMITTED") {
      subject += "New " + (amount || "₹99") + " Subscription Payment: " + store;
    } else if (ev === "OWNBAZAAR_SUBSCRIPTION_ACTIVATED") {
      subject += "Subscription Activated (" + (amount || "₹99") + "): " + store;
    } else if (ev === "OWNBAZAAR_CANCELLATION_REQUEST") {
      subject += "ALERT: Subscription Cancellation Request — " + store;
    } else if (ev === "TEST_NOTIFICATION") {
      subject += "Test Email Connected Successfully";
    } else {
      subject += ev + " — " + store;
    }

    var rows = [
      ["App", app],
      ["Event", ev],
      ["Shop / Store", store + (slug ? " (" + slug + ")" : "")],
      ["Owner", owner],
      ["Mobile", mobile],
      ["Seller Email", userEmail],
      plan ? ["Plan", plan] : null,
      amount ? ["Amount", amount] : null,
      utr ? ["UTR / Ref", utr] : null,
      data.hasReceipt ? ["Payment Proof", "Screenshot attached in Admin Panel"] : null,
      reason ? ["Cancellation Reason", reason] : null,
      data.validUntil ? ["Valid Until", data.validUntil] : null,
      ["Time (IST)", ts]
    ].filter(Boolean);

    var html = "<div style='font-family:Arial,sans-serif;max-width:560px;border:1px solid #e2e8f0;border-radius:12px;padding:18px'>"
      + "<h2 style='margin:0 0 12px;color:#6428D9'>" + subject + "</h2>"
      + "<table style='width:100%;border-collapse:collapse;font-size:14px'>"
      + rows.map(function(r) {
          return "<tr><td style='padding:6px 8px;color:#64748b;border-bottom:1px solid #f1f5f9;width:36%'>" + r[0] + "</td>"
               + "<td style='padding:6px 8px;font-weight:600;color:#0f172a;border-bottom:1px solid #f1f5f9'>" + r[1] + "</td></tr>";
        }).join("")
      + "</table>"
      + (adminUrl ? "<p style='margin-top:16px'><a href='" + adminUrl + "' style='background:#6428D9;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700'>Open Sarfu Tech Admin Panel</a></p>" : "")
      + "</div>";

    MailApp.sendEmail({ to: toEmail, subject: subject, htmlBody: html });
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) })).setMimeType(ContentService.MimeType.JSON);
  }
}`;

if (els.tgGmailScriptCode) {
  els.tgGmailScriptCode.textContent = OWNBAZAAR_GMAIL_APPS_SCRIPT;
}

if (els.tgCopyScriptBtn) {
  els.tgCopyScriptBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(OWNBAZAAR_GMAIL_APPS_SCRIPT);
      showToast("Gmail Apps Script copied! Paste it in script.google.com and Deploy as Web App.");
    } catch {
      showToast("Could not copy automatically — select & copy from the box above.", "error");
    }
  });
}

function getActiveAlertWebhookUrl() {
  const obUrl = String(state.obConfig.telegramWebhookUrl || "").trim();
  if (obUrl.startsWith("https://")) return obUrl;
  const appUrl = String(state.appConfig.telegramWebhookUrl || "").trim();
  if (appUrl.startsWith("https://")) return appUrl;
  return "";
}

function getActiveAdminNotificationEmail() {
  return String(
    state.obConfig.adminNotificationEmail ||
      state.appConfig.adminNotificationEmail ||
      ALLOWED_ADMIN_EMAIL
  ).trim();
}

function dispatchAdminEmailAlert(event, data = {}) {
  const webhookUrl = getActiveAlertWebhookUrl();
  if (!webhookUrl) return false;
  const payload = {
    event,
    toEmail: getActiveAdminNotificationEmail(),
    adminPanelUrl: state.obConfig.adminPanelUrl || state.appConfig.adminPanelUrl || window.location.href.split("?")[0],
    timestampIst: formatDateTime(Date.now()) + " IST",
    ...data,
  };
  fetch(webhookUrl, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
  }).catch(() => {});
  return true;
}

if (els.tgUseCurrentUrlBtn) {
  els.tgUseCurrentUrlBtn.addEventListener("click", () => {
    const liveUrl =
      window.location.origin && window.location.origin.startsWith("https://")
        ? `${window.location.origin}${window.location.pathname}`
        : window.location.href.split("?")[0];
    els.tgAdminUrl.value = liveUrl;
    showToast("Current Admin Panel URL filled! Click Save & Sync to update.");
  });
}

els.tgTestBtn.addEventListener("click", async () => {
  const webhookUrl = els.tgWebhookUrl.value.trim();
  const adminUrl = els.tgAdminUrl.value.trim();
  const adminEmail = (els.tgAdminEmail?.value || ALLOWED_ADMIN_EMAIL).trim();
  if (!webhookUrl || !webhookUrl.startsWith("https://")) {
    return showToast("Paste your HTTPS webhook URL (Google Apps Script /exec) first.", "error");
  }

  els.tgTestBtn.disabled = true;
  const origText = els.tgTestBtn.textContent;
  els.tgTestBtn.textContent = "Sending Test...";
  try {
    await fetch(webhookUrl, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        event: "TEST_NOTIFICATION",
        projectName: "OwnBazaar & My Merchant",
        toEmail: adminEmail,
        storeName: "Test Store (₹99 Plan)",
        ownerName: "Sarfu Tech Admin",
        amountInr: 99,
        planLabel: "Monthly (30 Days)",
        adminPanelUrl: adminUrl,
        timestampIst: formatDateTime(Date.now()) + " IST",
      }),
    });
    showToast(`Test email dispatched to ${adminEmail}! Check your Gmail inbox now.`);
  } catch (err) {
    showToast(`Could not reach webhook: ${err.message}`, "error");
  } finally {
    els.tgTestBtn.disabled = false;
    els.tgTestBtn.textContent = origText;
  }
});

els.telegramForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const webhookUrl = els.tgWebhookUrl.value.trim();
  const adminUrl = els.tgAdminUrl.value.trim();
  const adminEmail = (els.tgAdminEmail?.value || ALLOWED_ADMIN_EMAIL).trim();
  const notifyNewAccount = els.tgNotifyNewAccount.checked;
  const notifyUtrSubmit = els.tgNotifyUtrSubmit.checked;
  const notifyCancelRequest = els.tgNotifyCancelRequest ? els.tgNotifyCancelRequest.checked : true;

  if (webhookUrl && !webhookUrl.startsWith("https://")) {
    return showToast("Alert Webhook URL must start with https://", "error");
  }
  if (adminUrl && !adminUrl.startsWith("https://")) {
    return showToast("Admin Panel Live URL must start with https://", "error");
  }
  if (adminEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    return showToast("Enter a valid Admin Notification Email address.", "error");
  }

  els.saveTelegramBtn.disabled = true;
  els.saveTelegramBtn.textContent = "Syncing...";
  try {
    const payload = buildFullAppConfigPayload({
      telegramWebhookUrl: webhookUrl,
      adminPanelUrl: adminUrl,
      adminNotificationEmail: adminEmail || ALLOWED_ADMIN_EMAIL,
      notifyOnNewAccount: notifyNewAccount,
      notifyOnUtrSubmit: notifyUtrSubmit,
      notifyOnCancelRequest: notifyCancelRequest,
    });
    await setDoc(doc(db, "appConfig", APP_CONFIG_DOC_ID), payload);

    // Mirror Alerts 24/7 webhook & email config to OwnBazaar config (non-blocking)
    try {
      await setDoc(
        doc(obDb, OWNBAZAAR_COLLECTIONS.config, OWNBAZAAR_CONFIG_DOC_ID),
        buildFullObConfigPayload({
          telegramWebhookUrl: webhookUrl,
          adminPanelUrl: adminUrl,
          adminNotificationEmail: adminEmail || ALLOWED_ADMIN_EMAIL,
          notifyOnNewAccount: notifyNewAccount,
          notifyOnUtrSubmit: notifyUtrSubmit,
          notifyOnCancelRequest: notifyCancelRequest,
        }),
        { merge: true }
      );
    } catch (obErr) {
      console.warn("OwnBazaar alerts mirror skipped:", obErr);
    }

    showToast(
      webhookUrl
        ? `Email alerts synced across My Merchant & OwnBazaar (${adminEmail || ALLOWED_ADMIN_EMAIL})!`
        : "Alert webhook cleared & synced."
    );
  } catch (err) {
    showToast(`Failed to save Alert settings: ${formatFirestoreError(err)}`, "error");
  } finally {
    els.saveTelegramBtn.disabled = false;
    els.saveTelegramBtn.textContent = "Save & Sync";
  }
});

// ============================================================================
// OWNBAZAAR (ONLINE STORE BUILDER) — LIVE FIRESTORE SYNC & CONTROLS
// Separate Named Database: ai-studio-android-c31edf4a-7254-44e1-aec7-4f4eb75e95e1
// ============================================================================

function getObStoreId(store) {
  return String(store?.storeId || store?.shopId || store?.id || "");
}

function getObStoreName(store) {
  return String(store?.storeName || store?.shopName || store?.name || "Unnamed Store");
}

function getObStoreSlug(store) {
  return String(store?.slug || store?.storeSlug || store?.urlSlug || "").trim();
}

function getObStoreOwnerName(store) {
  return String(store?.ownerName || store?.sellerName || "—");
}

function getObStoreMobile(store) {
  return String(store?.ownerMobile || store?.mobileNumber || store?.whatsappNumber || store?.phone || "—");
}

function getObReqStoreId(req) {
  return String(req?.storeId || req?.shopId || req?.ownerUid || "");
}

function getObReqStoreName(req) {
  return String(req?.storeName || req?.shopName || "OwnBazaar Store");
}

function getObReqUtr(req) {
  return String(req?.utrNumber || req?.utr || "—");
}

function getObReqAmount(req) {
  return Number(req?.amountInr ?? req?.amount ?? 0);
}

function getObReqReceipt(req) {
  return extractReceiptProof(req);
}

/**
 * Detects whether a document inside ownbazaar_subscriptionRequests is actually
 * a Subscription Cancellation Request rather than a payment renewal request.
 */
function isObCancellationRecord(req) {
  if (!req || typeof req !== "object") return false;
  const typeText = [
    req.requestType,
    req.type,
    req.action,
    req.planType,
    req.status,
    req.category,
  ]
    .map((v) => String(v || "").toUpperCase())
    .join(" ");
  if (typeText.includes("CANCEL")) return true;
  if (req.isCancellation === true || req.cancelRequested === true) return true;
  if (
    String(req.cancellationReason || req.cancelReason || "").trim().length > 0 &&
    !String(req.utrNumber || req.utr || "").trim()
  ) {
    return true;
  }
  return false;
}

/**
 * Aggregates ALL OwnBazaar subscription cancellation requests across:
 * 1) ownbazaar_cancellationRequests collection
 * 2) ownbazaar_cancelRequests fallback collection
 * 3) cancellation-typed docs inside ownbazaar_subscriptionRequests
 * 4) cancelRequested / CANCEL_REQUESTED flags on ownbazaar_subscriptions or ownbazaar_stores
 */
function getObCancellationRequests() {
  const byKey = new Map();

  const normalizeCancelStatus = (raw) => {
    const s = String(raw || "PENDING").toUpperCase();
    if (s === "APPROVED" || s === "CANCELLED" || s === "COMPLETED" || s === "CONFIRMED") return "APPROVED";
    if (s === "REJECTED" || s === "DECLINED" || s === "DISMISSED") return "REJECTED";
    return "PENDING";
  };

  const addItem = (item) => {
    const key = item.dedupeKey;
    const prev = byKey.get(key);
    if (!prev || (item.status === "PENDING" && prev.status !== "PENDING")) {
      byKey.set(key, item);
    }
  };

  const mapDoc = (docItem, sourceCollection) => {
    const storeId = getObReqStoreId(docItem) || docItem.id;
    const store = state.obStores.find((s) => getObStoreId(s) === storeId) || null;
    const user = state.obUsers.get(docItem.ownerUid || store?.ownerUid) || null;
    const status = normalizeCancelStatus(docItem.cancellationStatus || docItem.status);
    addItem({
      id: docItem.id,
      dedupeKey: `${sourceCollection}:${docItem.id}`,
      sourceCollection,
      storeId,
      ownerUid: docItem.ownerUid || store?.ownerUid || "",
      storeName: docItem.storeName || docItem.shopName || (store ? getObStoreName(store) : "OwnBazaar Store"),
      slug: docItem.slug || docItem.storeSlug || (store ? getObStoreSlug(store) : ""),
      ownerName: docItem.ownerName || (store ? getObStoreOwnerName(store) : "Seller"),
      ownerMobile: docItem.ownerMobile || docItem.phone || (store ? getObStoreMobile(store) : "—"),
      email: docItem.ownerEmail || docItem.email || user?.email || "",
      reason: String(
        docItem.cancellationReason ||
          docItem.cancelReason ||
          docItem.reason ||
          docItem.message ||
          docItem.note ||
          "Seller requested subscription cancellation."
      ).trim(),
      status,
      adminNote: docItem.adminNote || "",
      createdAt: docItem.cancelRequestedAt || docItem.requestedAt || docItem.createdAt || docItem.updatedAt || 0,
      raw: docItem,
    });
  };

  state.obCancelCollectionReqs.forEach((d) => mapDoc(d, OWNBAZAAR_COLLECTIONS.cancellationRequests));
  state.obCancelAltCollectionReqs.forEach((d) => mapDoc(d, "ownbazaar_cancelRequests"));
  state.obRequests
    .filter((r) => isObCancellationRecord(r))
    .forEach((d) => mapDoc(d, OWNBAZAAR_COLLECTIONS.subscriptionRequests));

  // Flagged directly on ownbazaar_subscriptions
  state.obSubscriptions.forEach((sub, storeId) => {
    const subStatus = String(sub.status || "").toUpperCase();
    const cStatus = String(sub.cancellationStatus || "").toUpperCase();
    const hasFlag =
      sub.cancelRequested === true ||
      subStatus === "CANCEL_REQUESTED" ||
      subStatus === "CANCELLATION_PENDING" ||
      cStatus === "PENDING" ||
      cStatus === "REQUESTED";
    if (!hasFlag) return;
    const alreadyPendingForStore = Array.from(byKey.values()).some(
      (x) => x.storeId === storeId && x.status === "PENDING"
    );
    if (alreadyPendingForStore) return;
    const store = state.obStores.find((s) => getObStoreId(s) === storeId) || null;
    const user = state.obUsers.get(sub.ownerUid || store?.ownerUid) || null;
    addItem({
      id: storeId,
      dedupeKey: `sub_flag:${storeId}`,
      sourceCollection: OWNBAZAAR_COLLECTIONS.subscriptions,
      storeId,
      ownerUid: sub.ownerUid || store?.ownerUid || "",
      storeName: sub.storeName || (store ? getObStoreName(store) : "OwnBazaar Store"),
      slug: sub.slug || (store ? getObStoreSlug(store) : ""),
      ownerName: sub.ownerName || (store ? getObStoreOwnerName(store) : "Seller"),
      ownerMobile: sub.ownerMobile || (store ? getObStoreMobile(store) : "—"),
      email: sub.ownerEmail || user?.email || "",
      reason: String(
        sub.cancellationReason || sub.cancelReason || "Seller requested subscription cancellation from app."
      ).trim(),
      status: "PENDING",
      adminNote: sub.cancellationAdminNote || "",
      createdAt: sub.cancelRequestedAt || sub.updatedAt || sub.createdAt || 0,
      raw: sub,
    });
  });

  // Flagged directly on ownbazaar_stores
  state.obStores.forEach((store) => {
    const storeId = getObStoreId(store);
    const sStatus = String(store.subscriptionStatus || store.status || "").toUpperCase();
    const cStatus = String(store.cancellationStatus || "").toUpperCase();
    const hasFlag =
      store.cancelRequested === true ||
      sStatus === "CANCEL_REQUESTED" ||
      sStatus === "CANCELLATION_PENDING" ||
      cStatus === "PENDING" ||
      cStatus === "REQUESTED";
    if (!hasFlag) return;
    const alreadyPendingForStore = Array.from(byKey.values()).some(
      (x) => x.storeId === storeId && x.status === "PENDING"
    );
    if (alreadyPendingForStore) return;
    const user = state.obUsers.get(store.ownerUid) || null;
    addItem({
      id: storeId,
      dedupeKey: `store_flag:${storeId}`,
      sourceCollection: OWNBAZAAR_COLLECTIONS.stores,
      storeId,
      ownerUid: store.ownerUid || "",
      storeName: getObStoreName(store),
      slug: getObStoreSlug(store),
      ownerName: getObStoreOwnerName(store),
      ownerMobile: getObStoreMobile(store),
      email: store.ownerEmail || user?.email || "",
      reason: String(
        store.cancellationReason || store.cancelReason || "Seller requested subscription cancellation."
      ).trim(),
      status: "PENDING",
      adminNote: "",
      createdAt: store.cancelRequestedAt || store.updatedAt || store.createdAt || 0,
      raw: store,
    });
  });

  return Array.from(byKey.values()).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
}

// LocalStorage deduplication for live OwnBazaar email + toast alerts
const OB_NOTIFIED_STORAGE_KEY = "sarfu_ob_notified_events_v1";
function getObNotifiedSet() {
  try {
    const raw = localStorage.getItem(OB_NOTIFIED_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.slice(-400) : []);
  } catch {
    return new Set();
  }
}
function markObNotified(keys) {
  try {
    const set = getObNotifiedSet();
    keys.forEach((k) => set.add(k));
    localStorage.setItem(OB_NOTIFIED_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-400)));
  } catch {}
}

function processObLiveAlerts(kind) {
  const notified = getObNotifiedSet();
  const newlyMarked = [];
  const isSeeded = state.obAlertsSeeded[kind];
  const recentWindowMs = Date.now() - 10 * 60 * 1000;

  if (kind === "stores") {
    state.obStores.forEach((store) => {
      const id = getObStoreId(store);
      const key = `store:${id}`;
      if (notified.has(key)) return;
      newlyMarked.push(key);
      const createdMs = toMillis(store.createdAt);
      const shouldNotify = isSeeded || (createdMs > 0 && createdMs >= recentWindowMs);
      if (shouldNotify && state.obConfig.notifyOnNewAccount !== false) {
        const user = state.obUsers.get(store.ownerUid) || null;
        const sName = getObStoreName(store);
        showToast(`New OwnBazaar Shop: "${sName}" created!`, "success");
        dispatchAdminEmailAlert("NEW_SHOP_REGISTERED", {
          projectName: "OwnBazaar",
          shopName: sName,
          storeName: sName,
          storeSlug: getObStoreSlug(store),
          ownerName: getObStoreOwnerName(store),
          mobileNumber: getObStoreMobile(store),
          email: store.ownerEmail || user?.email || "",
          shopType: "OwnBazaar Online Store",
          amountInr: Number(state.obConfig.planPriceInr || 99),
          planLabel: `New Store ID (₹${Number(state.obConfig.planPriceInr || 99)}/mo Plan)`,
        });
      }
    });
    state.obAlertsSeeded.stores = true;
  } else if (kind === "requests") {
    state.obRequests
      .filter((r) => !isObCancellationRecord(r) && (r.status || "PENDING") === "PENDING")
      .forEach((req) => {
        const key = `req:${req.id}`;
        if (notified.has(key)) return;
        newlyMarked.push(key);
        const createdMs = toMillis(req.createdAt);
        const shouldNotify = isSeeded || (createdMs > 0 && createdMs >= recentWindowMs);
        if (shouldNotify && state.obConfig.notifyOnUtrSubmit !== false) {
          const amt = getObReqAmount(req) || Number(state.obConfig.planPriceInr || 99);
          const hasProof = Boolean(getObReqReceipt(req));
          const sName = getObReqStoreName(req);
          const sId = getObReqStoreId(req);
          const planDays = Number(req.planDays || req.durationDays || (amt >= 999 ? 365 : amt >= 499 ? 180 : 30));
          showToast(`New OwnBazaar ${formatInr(amt)} Payment: "${sName}"`, "success");
          dispatchAdminEmailAlert("NEW_UTR_SUBMITTED", {
            projectName: "OwnBazaar",
            shopName: sName,
            storeName: sName,
            shopId: sId,
            storeSlug: req.slug || req.storeSlug || sId,
            ownerName: req.ownerName || "Seller",
            mobileNumber: req.ownerMobile || req.phone || "—",
            email: req.ownerEmail || req.email || "",
            amountInr: amt,
            planDays,
            planLabel: req.planLabel || req.planType || `OwnBazaar Plan (₹${amt})`,
            utrNumber: getObReqUtr(req),
            hasReceipt: hasProof,
          });
        }
      });
    state.obAlertsSeeded.requests = true;
  } else if (kind === "cancels") {
    getObCancellationRequests()
      .filter((c) => c.status === "PENDING")
      .forEach((c) => {
        const key = `cancel:${c.dedupeKey}`;
        if (notified.has(key)) return;
        newlyMarked.push(key);
        const createdMs = toMillis(c.createdAt);
        const shouldNotify = isSeeded || (createdMs > 0 && createdMs >= recentWindowMs);
        if (shouldNotify && state.obConfig.notifyOnCancelRequest !== false) {
          showToast(`Cancellation Request: "${c.storeName}" requested plan cancellation!`, "error");
          dispatchAdminEmailAlert("OWNBAZAAR_CANCELLATION_REQUEST", {
            projectName: "OwnBazaar",
            shopName: c.storeName,
            storeName: c.storeName,
            shopId: c.storeId || "",
            storeSlug: c.slug || c.storeId,
            ownerName: c.ownerName,
            mobileNumber: c.ownerMobile,
            email: c.email || "",
            reason: c.reason,
          });
        }
      });
    state.obAlertsSeeded.cancels = true;
  }

  if (newlyMarked.length) markObNotified(newlyMarked);
}

function buildObStorefrontUrl(slug) {
  const cleanSlug = String(slug || "").trim();
  if (!cleanSlug) return "";
  const base = String(state.obConfig.storefrontBaseUrl || "").trim();
  if (!base || !isSafeHttpsUrl(base)) return "";
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}store=${encodeURIComponent(cleanSlug)}`;
}

function setObSyncStatusBanner(errMsg = "") {
  state.obSyncError = errMsg;
  if (!els.obSyncBanner) return;
  if (!errMsg) {
    els.obSyncBanner.classList.add("hidden");
    els.obSyncBanner.textContent = "";
    return;
  }
  els.obSyncBanner.textContent = `OwnBazaar DB (${OWNBAZAAR_DATABASE_ID}): ${errMsg}`;
  els.obSyncBanner.classList.remove("hidden");
}

function startOwnBazaarListeners() {
  setObSyncStatusBanner("");

  const handleObErr = (label) => (err) => {
    console.warn(`OwnBazaar ${label} listener:`, err);
    setObSyncStatusBanner(
      `${label} sync pending (${formatFirestoreError(err)}). Ensure OwnBazaar Firestore rules grant admin read/write to ${ALLOWED_ADMIN_EMAIL}.`
    );
  };

  // 1. Live ownbazaar_config/global_billing
  state.unsubscribers.push(
    onSnapshot(
      doc(obDb, OWNBAZAAR_COLLECTIONS.config, OWNBAZAAR_CONFIG_DOC_ID),
      (snap) => {
        setObSyncStatusBanner("");
        const data = snap.exists() ? snap.data() : {};
        state.obConfig = {
          ...DEFAULT_OWNBAZAAR_CONFIG,
          ...data,
        };
        if (!state.obConfigLoaded) {
          state.obConfigLoaded = true;
          populateObConfigForms();
        } else {
          const activeEl = document.activeElement;
          if (els.obSysMaintToggle && activeEl !== els.obSysMaintToggle) {
            els.obSysMaintToggle.checked = Boolean(state.obConfig.maintenanceMode);
            els.obMaintWarningBanner?.classList.toggle("hidden", !state.obConfig.maintenanceMode);
          }
          if (els.obBillingForm && (!activeEl || !els.obBillingForm.contains(activeEl))) {
            els.obCfgTrialDays.value = clampTrialDays(state.obConfig.trialDays);
            updateObBillingPreview();
          }
          syncObFormIndicators();
        }
        renderHub();
        renderObOverview();
      },
      handleObErr("Config")
    )
  );

  // 2. Live ownbazaar_subscriptionRequests (UTR payments + any cancellation-typed requests)
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.subscriptionRequests),
      (snap) => {
        state.obRequests = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        processObLiveAlerts("requests");
        processObLiveAlerts("cancels");
        renderHub();
        renderObOverview();
        renderObUtrRequests();
      },
      handleObErr("UTR Requests")
    )
  );

  // 2b. Live ownbazaar_cancellationRequests (dedicated cancellation requests collection)
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.cancellationRequests),
      (snap) => {
        state.obCancelCollectionReqs = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        processObLiveAlerts("cancels");
        renderHub();
        renderObOverview();
        renderObUtrRequests();
      },
      () => {}
    )
  );

  // 2c. Silent fallback for ownbazaar_cancelRequests
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, "ownbazaar_cancelRequests"),
      (snap) => {
        state.obCancelAltCollectionReqs = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        processObLiveAlerts("cancels");
        renderHub();
        renderObOverview();
        renderObUtrRequests();
      },
      () => {}
    )
  );

  // 3. Live ownbazaar_stores
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.stores),
      (snap) => {
        state.obStores = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        processObLiveAlerts("stores");
        processObLiveAlerts("cancels");
        renderHub();
        renderObOverview();
        renderObUtrRequests();
        renderObStores();
      },
      handleObErr("Stores")
    )
  );

  // 4. Live ownbazaar_subscriptions
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.subscriptions),
      (snap) => {
        const map = new Map();
        snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
        state.obSubscriptions = map;
        processObLiveAlerts("cancels");
        renderHub();
        renderObOverview();
        renderObUtrRequests();
        renderObStores();
      },
      handleObErr("Subscriptions")
    )
  );

  // 5. Live ownbazaar_orders
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.orders),
      (snap) => {
        state.obOrders = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.createdAt || b.orderDate) - toMillis(a.createdAt || a.orderDate));
        renderHub();
        renderObOverview();
        renderObStores();
        renderObOrders();
      },
      handleObErr("Orders")
    )
  );

  // 6. Live ownbazaar_products (for per-store catalog counts)
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.products),
      (snap) => {
        state.obProducts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderObStores();
      },
      () => {}
    )
  );

  // 7. Live ownbazaar_users (for seller email enrichment)
  state.unsubscribers.push(
    onSnapshot(
      collection(obDb, OWNBAZAAR_COLLECTIONS.users),
      (snap) => {
        const map = new Map();
        snap.docs.forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
        state.obUsers = map;
        renderObStores();
      },
      () => {}
    )
  );
}

function computeOwnBazaarMetrics() {
  const now = Date.now();
  const paymentReqs = state.obRequests.filter((r) => !isObCancellationRecord(r));
  const pendingReqs = paymentReqs.filter((r) => (r.status || "PENDING") === "PENDING");
  const approvedReqs = paymentReqs.filter((r) => r.status === "APPROVED");
  const allCancels = getObCancellationRequests();
  const pendingCancels = allCancels.filter((c) => c.status === "PENDING");
  const totalRevenue = approvedReqs.reduce((acc, r) => acc + getObReqAmount(r), 0);

  let activePaid = 0;
  let activeTrial = 0;
  let expiredOrSuspended = 0;

  state.obStores.forEach((store) => {
    const storeId = getObStoreId(store);
    const sub = state.obSubscriptions.get(storeId);
    const eff =
      store.suspended === true || store.status === "SUSPENDED"
        ? "SUSPENDED"
        : computeEffectiveStatus(sub, now);
    if (eff === "ACTIVE" || (eff === "EXPIRING_SOON" && Number(sub?.paidExpiryMillis || 0) > now)) {
      activePaid++;
    } else if (eff === "TRIAL_ACTIVE" || eff === "EXPIRING_SOON") {
      activeTrial++;
    } else if (eff === "EXPIRED" || eff === "TRIAL_EXPIRED" || eff === "SUSPENDED") {
      expiredOrSuspended++;
    }
  });

  const totalOrderValue = state.obOrders.reduce(
    (acc, o) => acc + Number(o.totalAmount ?? o.grandTotal ?? o.totalInr ?? 0),
    0
  );

  return {
    paymentReqs,
    pendingReqs,
    approvedReqs,
    allCancels,
    pendingCancels,
    totalRevenue,
    activePaid,
    activeTrial,
    expiredOrSuspended,
    totalOrderValue,
  };
}

// OwnBazaar KPI Jump buttons
document.querySelectorAll("[data-ob-kpi-jump]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const [tab, filter] = String(btn.dataset.obKpiJump || "").split(":");
    if (tab === "ob-approvals" && filter) {
      state.obUtrFilter = filter;
      state.obUtrSearch = "";
      if (els.obUtrSearchInput) els.obUtrSearchInput.value = "";
      syncObUtrFilterPills();
      renderObUtrRequests();
      switchTab("ob-approvals");
    } else if (tab === "ob-stores" && filter) {
      state.obStoreFilter = filter;
      state.obStoreSearch = "";
      if (els.obStoreSearchInput) els.obStoreSearchInput.value = "";
      els.obStoreFilterPills?.querySelectorAll(".filter-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.obStoreFilter === state.obStoreFilter);
      });
      renderObStores();
      switchTab("ob-stores");
    } else if (tab === "ob-orders") {
      state.obOrderFilter = filter || "ALL";
      state.obOrderSearch = "";
      if (els.obOrderSearchInput) els.obOrderSearchInput.value = "";
      els.obOrderFilterPills?.querySelectorAll(".filter-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.obOrderFilter === state.obOrderFilter);
      });
      renderObOrders();
      switchTab("ob-orders");
    }
  });
});

if (els.obCancelBannerBtn) {
  els.obCancelBannerBtn.addEventListener("click", () => {
    state.obUtrFilter = "CANCELLATIONS";
    state.obUtrSearch = "";
    if (els.obUtrSearchInput) els.obUtrSearchInput.value = "";
    syncObUtrFilterPills();
    renderObUtrRequests();
    switchTab("ob-approvals");
  });
}

function renderObOverview() {
  if (!els.obKpiRevenue) return;
  const m = computeOwnBazaarMetrics();
  const trialDays = clampTrialDays(state.obConfig.trialDays);

  els.obKpiRevenue.textContent = formatInr(m.totalRevenue);
  els.obKpiRevenueSub.textContent = `${m.approvedReqs.length} approved renewal${
    m.approvedReqs.length === 1 ? "" : "s"
  } • ${state.obStores.length} store${state.obStores.length === 1 ? "" : "s"}`;
  els.obKpiPending.textContent = String(m.pendingReqs.length);
  els.obKpiActivePaid.textContent = String(m.activePaid);
  els.obKpiActiveTrial.textContent = String(m.activeTrial);
  els.obKpiTrialSub.textContent =
    trialDays === 0 ? "Free trial disabled (0d)" : `${trialDays}-day default trial`;
  els.obKpiOrders.textContent = String(state.obOrders.length);
  els.obKpiOrdersSub.textContent =
    state.obOrders.length > 0
      ? `GMV ${formatInr(m.totalOrderValue)} across stores`
      : "Across all seller stores";

  // Live Cancellation Notification Banner
  if (els.obCancelAlertBanner) {
    const cancelCount = m.pendingCancels.length;
    if (cancelCount > 0) {
      const latest = m.pendingCancels[0];
      els.obCancelBannerTitle.textContent = `${cancelCount} Subscription Cancellation Request${cancelCount === 1 ? "" : "s"} Waiting`;
      els.obCancelBannerSub.textContent = `${latest.storeName} (${latest.ownerName}) — "${latest.reason.slice(0, 90)}"`;
      els.obCancelAlertBanner.classList.remove("hidden");
    } else {
      els.obCancelAlertBanner.classList.add("hidden");
    }
  }

  // Badges (include both Pending UTRs and Pending Cancellation Requests!)
  if (els.obNavStoresCount) els.obNavStoresCount.textContent = String(state.obStores.length);
  if (els.obNavOrdersCount) els.obNavOrdersCount.textContent = String(state.obOrders.length);

  const pendingAttentionCount = m.pendingReqs.length + m.pendingCancels.length;
  [els.obNavPendingBadge, els.obSubnavPendingBadge, els.obMobilePendingBadge].forEach((badge) => {
    if (!badge) return;
    if (pendingAttentionCount > 0) {
      badge.textContent = String(pendingAttentionCount);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  });

  const obMaintOn = Boolean(state.obConfig.maintenanceMode);
  els.obNavMaintDot?.classList.toggle("hidden", !obMaintOn);

  // Recent pending list (includes Proof badge + 1-tap proof zoom!)
  if (m.pendingReqs.length === 0 && m.pendingCancels.length === 0) {
    els.obOverviewPendingList.innerHTML = `<div class="empty-state">All caught up! No pending OwnBazaar UTR or cancellation requests right now.</div>`;
  } else {
    const cancelCardsHtml = m.pendingCancels.slice(0, 2).map(
      (c) => `
      <div class="mini-req-card" style="border-left:3px solid #e11d48">
        <div>
          <div class="mini-req-title">${escapeHtml(c.storeName)} &middot; <span class="pill pill-danger pill-compact">CANCEL REQUEST</span></div>
          <div class="mini-req-sub">${escapeHtml(c.ownerName)} (${escapeHtml(c.ownerMobile)}) &middot; ${escapeHtml(c.reason.slice(0, 70))}</div>
        </div>
        <button type="button" class="btn btn-danger btn-sm" data-ob-review-cancel="1">Review</button>
      </div>`
    );

    const paymentCardsHtml = m.pendingReqs.slice(0, 5).map((req) => {
      const hasProof = Boolean(getObReqReceipt(req));
      return `
      <div class="mini-req-card">
        <div>
          <div class="mini-req-title">${escapeHtml(getObReqStoreName(req))} &middot; ${formatInr(getObReqAmount(req))}${
            hasProof ? ` <span class="pill pill-success pill-compact">Proof Photo</span>` : ""
          }</div>
          <div class="mini-req-sub">UTR: <code class="mono">${escapeHtml(getObReqUtr(req))}</code> &middot; ${escapeHtml(req.ownerName || "Seller")} (${escapeHtml(req.ownerMobile || req.phone || "—")})</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          ${hasProof ? `<button type="button" class="btn btn-secondary btn-sm" data-ob-quick-proof="${escapeHtml(req.id)}">Proof</button>` : ""}
          <button type="button" class="btn btn-primary btn-sm" data-ob-review-req="${escapeHtml(req.id)}">Review</button>
        </div>
      </div>`;
    });

    els.obOverviewPendingList.innerHTML = [...cancelCardsHtml, ...paymentCardsHtml].join("");

    els.obOverviewPendingList.querySelectorAll("[data-ob-review-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.obUtrFilter = "CANCELLATIONS";
        state.obUtrSearch = "";
        if (els.obUtrSearchInput) els.obUtrSearchInput.value = "";
        syncObUtrFilterPills();
        renderObUtrRequests();
        switchTab("ob-approvals");
      });
    });

    els.obOverviewPendingList.querySelectorAll("[data-ob-quick-proof]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const req = state.obRequests.find((r) => r.id === btn.dataset.obQuickProof);
        if (!req) return;
        openReceiptLightbox(
          getObReqReceipt(req),
          `${getObReqStoreName(req)} • UTR: ${getObReqUtr(req)} • ${formatInr(getObReqAmount(req))}`
        );
      });
    });

    els.obOverviewPendingList.querySelectorAll("[data-ob-review-req]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.obUtrFilter = "PENDING";
        state.obUtrSearch = "";
        if (els.obUtrSearchInput) els.obUtrSearchInput.value = "";
        syncObUtrFilterPills();
        renderObUtrRequests();
        switchTab("ob-approvals");
      });
    });
  }

  // Config Snapshot
  const cfg = state.obConfig;
  els.obOverviewConfigSummary.innerHTML = `
    <div class="config-row"><span>Database ID</span><strong class="mono">${escapeHtml(OWNBAZAAR_DATABASE_ID)}</strong></div>
    <div class="config-row"><span>Owner UPI ID</span><strong class="mono">${escapeHtml(cfg.ownerUpiId)}</strong></div>
    <div class="config-row"><span>Payee Name</span><strong>${escapeHtml(cfg.ownerUpiName)}</strong></div>
    <div class="config-row"><span>3 Paid Plans</span><strong>${formatInr(cfg.planPriceInr || 99)}/30d &middot; ${formatInr(cfg.halfYearlyPriceInr || 499)}/180d &middot; ${formatInr(cfg.yearlyPriceInr || 999)}/365d</strong></div>
    <div class="config-row"><span>Default Free Trial</span><strong>${trialDays === 0 ? "Disabled (0 days)" : `${trialDays} day${trialDays === 1 ? "" : "s"}`}</strong></div>
    <div class="config-row"><span>Email Alerts Target</span><strong class="mono">${escapeHtml(getActiveAdminNotificationEmail())}</strong></div>
    <div class="config-row"><span>Storefront Base URL</span><strong class="mono">${cfg.storefrontBaseUrl ? escapeHtml(cfg.storefrontBaseUrl) : "Not configured yet"}</strong></div>
    <div class="config-row"><span>Maintenance Mode</span><strong>${cfg.maintenanceMode ? '<span class="pill pill-danger">ON</span>' : '<span class="pill pill-success">OFF</span>'}</strong></div>
    <div class="config-row"><span>App Version Policy</span><strong class="mono">Latest v${escapeHtml(cfg.latestAppVersionName || "1.0")} (#${Number(cfg.latestAppVersionCode || 1)}) &middot; Min #${Number(cfg.minSupportedVersionCode || 1)}</strong></div>
  `;
}

// --- OwnBazaar UTR Approvals & Cancellation Requests ---

function syncObUtrFilterPills() {
  els.obUtrFilterPills?.querySelectorAll(".filter-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.obFilter === state.obUtrFilter);
  });
}

els.obUtrFilterPills?.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.obUtrFilter = btn.dataset.obFilter || "PENDING";
    syncObUtrFilterPills();
    renderObUtrRequests();
  });
});

els.obUtrSearchInput?.addEventListener("input", (e) => {
  state.obUtrSearch = e.target.value.trim().toLowerCase();
  renderObUtrRequests();
});

function renderObUtrRequests() {
  if (!els.obUtrRequestsList) return;
  const paymentReqs = state.obRequests.filter((r) => !isObCancellationRecord(r));
  const pending = paymentReqs.filter((r) => (r.status || "PENDING") === "PENDING");
  const approved = paymentReqs.filter((r) => r.status === "APPROVED");
  const rejected = paymentReqs.filter((r) => r.status === "REJECTED");
  const cancels = getObCancellationRequests();
  const pendingCancels = cancels.filter((c) => c.status === "PENDING");

  els.obCountReqPending.textContent = String(pending.length);
  if (els.obCountReqCancel) els.obCountReqCancel.textContent = String(pendingCancels.length);
  els.obCountReqApproved.textContent = String(approved.length);
  els.obCountReqRejected.textContent = String(rejected.length);
  els.obCountReqAll.textContent = String(paymentReqs.length + cancels.length);

  // Dedicated Cancellations Tab View
  if (state.obUtrFilter === "CANCELLATIONS") {
    let cancelList = cancels;
    if (state.obUtrSearch) {
      const q = state.obUtrSearch;
      cancelList = cancelList.filter(
        (c) =>
          c.storeName.toLowerCase().includes(q) ||
          c.slug.toLowerCase().includes(q) ||
          c.ownerName.toLowerCase().includes(q) ||
          c.ownerMobile.toLowerCase().includes(q) ||
          c.reason.toLowerCase().includes(q) ||
          c.storeId.toLowerCase().includes(q)
      );
    }

    if (cancelList.length === 0) {
      els.obUtrRequestsList.innerHTML = `<div class="panel empty-state" style="grid-column:1/-1">No subscription cancellation requests found.</div>`;
      return;
    }

    els.obUtrRequestsList.innerHTML = cancelList
      .map((c) => {
        const sub = state.obSubscriptions.get(c.storeId) || null;
        const expiryMs = Math.max(Number(sub?.paidExpiryMillis || 0), Number(sub?.trialExpiryMillis || 0));
        const isPending = c.status === "PENDING";
        const badgeHtml =
          c.status === "PENDING"
            ? `<span class="pill pill-danger">CANCEL REQUESTED</span>`
            : c.status === "APPROVED"
              ? `<span class="pill pill-neutral">CANCELLED</span>`
              : `<span class="pill pill-success">KEPT ACTIVE</span>`;
        return `
        <article class="req-card req-card-cancel" data-ob-cancel-card="${escapeHtml(c.dedupeKey)}">
          <div class="req-head">
            <div>
              <div class="req-shop">${escapeHtml(c.storeName)}</div>
              <div class="req-owner">${escapeHtml(c.ownerName)} &middot; ${escapeHtml(c.ownerMobile)}${c.email ? ` &middot; ${escapeHtml(c.email)}` : ""}</div>
            </div>
            ${badgeHtml}
          </div>

          <div class="req-cancel-reason-box">
            <div class="req-cancel-reason-label">Cancellation Reason</div>
            <div>${escapeHtml(c.reason)}</div>
          </div>

          <div class="req-meta-row">
            <span>Requested: ${formatDateTime(toMillis(c.createdAt))}</span>
            <span class="mono">${escapeHtml(c.slug ? `/${c.slug}` : c.storeId)}${expiryMs ? ` &middot; Valid till ${formatDateShortIst(expiryMs)}` : ""}</span>
          </div>

          ${
            isPending
              ? `<div class="field">
                   <input type="text" class="input" data-ob-cancel-note="${escapeHtml(c.dedupeKey)}" maxlength="240" placeholder="Optional admin note for seller..." />
                 </div>
                 <div class="req-actions">
                   <button type="button" class="btn btn-danger" data-ob-approve-cancel="${escapeHtml(c.dedupeKey)}">Approve Cancellation</button>
                   <button type="button" class="btn btn-secondary" data-ob-reject-cancel="${escapeHtml(c.dedupeKey)}">Decline / Keep Active</button>
                 </div>`
              : c.adminNote
                ? `<div class="muted-note"><strong>Admin Note:</strong> ${escapeHtml(c.adminNote)}</div>`
                : ""
          }
        </article>`;
      })
      .join("");

    els.obUtrRequestsList.querySelectorAll("[data-ob-approve-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.obApproveCancel;
        const item = cancels.find((c) => c.dedupeKey === key);
        if (!item) return;
        const noteEl = els.obUtrRequestsList.querySelector(`[data-ob-cancel-note="${CSS.escape(key)}"]`);
        const note = noteEl ? noteEl.value.trim() : "";
        askConfirm({
          title: `Confirm Subscription Cancellation for "${item.storeName}"?`,
          message: "This will mark the seller's OwnBazaar subscription as CANCELLED and stop active paid access.",
          okLabel: "Confirm Cancel",
          okClass: "btn-danger",
          onConfirm: () => approveObCancellation(item, note, btn),
        });
      });
    });

    els.obUtrRequestsList.querySelectorAll("[data-ob-reject-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.obRejectCancel;
        const item = cancels.find((c) => c.dedupeKey === key);
        if (!item) return;
        const noteEl = els.obUtrRequestsList.querySelector(`[data-ob-cancel-note="${CSS.escape(key)}"]`);
        const note = noteEl ? noteEl.value.trim() : "";
        rejectObCancellation(item, note, btn);
      });
    });
    return;
  }

  let filtered = paymentReqs;
  if (state.obUtrFilter !== "ALL") {
    filtered = filtered.filter((r) => (r.status || "PENDING") === state.obUtrFilter);
  }
  if (state.obUtrSearch) {
    const q = state.obUtrSearch;
    filtered = filtered.filter(
      (r) =>
        getObReqUtr(r).toLowerCase().includes(q) ||
        getObReqStoreName(r).toLowerCase().includes(q) ||
        String(r.slug || "").toLowerCase().includes(q) ||
        String(r.ownerName || "").toLowerCase().includes(q) ||
        String(r.ownerMobile || r.phone || "").toLowerCase().includes(q) ||
        getObReqStoreId(r).toLowerCase().includes(q)
    );
  }

  if (filtered.length === 0) {
    els.obUtrRequestsList.innerHTML = `<div class="panel empty-state" style="grid-column:1/-1">No OwnBazaar subscription requests found in this filter.</div>`;
    return;
  }

  const now = Date.now();
  els.obUtrRequestsList.innerHTML = filtered
    .map((req) => {
      const storeId = getObReqStoreId(req);
      const receiptSrc = getObReqReceipt(req);
      const isPending = (req.status || "PENDING") === "PENDING";
      const sub = state.obSubscriptions.get(storeId) || null;
      const baseMs = Math.max(
        now,
        Number(sub?.paidExpiryMillis || 0),
        Number(sub?.trialExpiryMillis || 0)
      );
      const reqPlanDays =
        Number(req.planDays) > 0
          ? Math.max(1, Math.min(3650, Math.round(Number(req.planDays))))
          : req.planType === "YEARLY"
            ? Number(state.obConfig.yearlyDays || 365)
            : req.planType === "HALF_YEARLY"
              ? Number(state.obConfig.halfYearlyDays || 180)
              : Number(state.obConfig.planDays || 30);
      const reqPlanLabel =
        req.planLabel ||
        (req.planType === "YEARLY"
          ? "Yearly (365 Days)"
          : req.planType === "HALF_YEARLY"
            ? "Half Yearly (180 Days)"
            : `Monthly (${reqPlanDays} Days)`);
      const targetExpiryMs = baseMs + reqPlanDays * DAY_MS;

      return `
      <article class="req-card" data-ob-req-card="${escapeHtml(req.id)}">
        <div class="req-head">
          <div>
            <div class="req-shop">${escapeHtml(getObReqStoreName(req))}</div>
            <div class="req-owner">${escapeHtml(req.ownerName || "Seller")} &middot; ${escapeHtml(req.ownerMobile || req.phone || "—")}</div>
          </div>
          ${statusPillHtml(req.status || "PENDING")}
        </div>

        <div class="req-utr-box">
          <div>
            <div class="req-utr-label">UTR / Reference &middot; ${escapeHtml(reqPlanLabel)}</div>
            <div class="req-utr-value mono">${escapeHtml(getObReqUtr(req))}</div>
          </div>
          <div class="req-amount">${formatInr(getObReqAmount(req))}</div>
        </div>

        ${
          receiptSrc
            ? `<div class="req-proof-card" data-ob-open-receipt="${escapeHtml(req.id)}">
                 <div class="req-proof-img-wrap">
                   <img src="${receiptSrc}" alt="OwnBazaar payment proof screenshot" loading="lazy" />
                   <span class="req-proof-zoom-badge">Tap to Zoom Proof</span>
                 </div>
                 <div class="req-proof-footer">
                   <span>Payment Screenshot Attached</span>
                   <small>View Full &rarr;</small>
                 </div>
               </div>`
            : `<div class="muted-note">No receipt image attached (UTR text only)</div>`
        }

        <div class="req-meta-row">
          <span>Submitted: ${formatDateTime(toMillis(req.createdAt))}</span>
          <span class="mono">${escapeHtml(req.slug || storeId)}</span>
        </div>

        ${
          isPending
            ? `<div class="field">
                 <input type="text" class="input" data-ob-note-for="${escapeHtml(req.id)}" maxlength="240" placeholder="Optional admin note (shown to seller)..." />
               </div>
               <div class="req-actions">
                 <button type="button" class="btn btn-emerald" data-ob-approve-req="${escapeHtml(req.id)}">Approve +${reqPlanDays}d (Till ${escapeHtml(formatDateShortIst(targetExpiryMs))})</button>
                 <button type="button" class="btn btn-ghost-danger" data-ob-reject-req="${escapeHtml(req.id)}">Reject</button>
               </div>`
            : req.adminNote
              ? `<div class="muted-note"><strong>Admin Note:</strong> ${escapeHtml(req.adminNote)}</div>`
              : ""
        }
      </article>`;
    })
    .join("");

  els.obUtrRequestsList.querySelectorAll("[data-ob-open-receipt]").forEach((el) => {
    el.addEventListener("click", () => {
      const req = state.obRequests.find((r) => r.id === el.dataset.obOpenReceipt);
      if (!req) return;
      openReceiptLightbox(
        getObReqReceipt(req),
        `${getObReqStoreName(req)} • UTR: ${getObReqUtr(req)} • ${formatInr(getObReqAmount(req))}`
      );
    });
  });

  els.obUtrRequestsList.querySelectorAll("[data-ob-approve-req]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const reqId = btn.dataset.obApproveReq;
      const req = state.obRequests.find((r) => r.id === reqId);
      if (!req) return;
      const noteEl = els.obUtrRequestsList.querySelector(`[data-ob-note-for="${CSS.escape(reqId)}"]`);
      const note = noteEl ? noteEl.value.trim() : "";
      approveObUtrRequest(req, note, btn);
    });
  });

  els.obUtrRequestsList.querySelectorAll("[data-ob-reject-req]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const reqId = btn.dataset.obRejectReq;
      const req = state.obRequests.find((r) => r.id === reqId);
      if (!req) return;
      const noteEl = els.obUtrRequestsList.querySelector(`[data-ob-note-for="${CSS.escape(reqId)}"]`);
      const note = noteEl ? noteEl.value.trim() : "";
      askConfirm({
        title: "Reject OwnBazaar Subscription Request?",
        message: `Reject UTR ${getObReqUtr(req)} for "${getObReqStoreName(req)}"?`,
        okLabel: "Reject Request",
        okClass: "btn-danger",
        onConfirm: () => rejectObUtrRequest(req, note, btn),
      });
    });
  });
}

async function approveObCancellation(item, note, btn) {
  if (!state.user) return;
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Cancelling...";
  const cleanNote = (note || "Subscription cancellation approved by Admin.").slice(0, 240);
  const now = Date.now();

  try {
    // 1. Update source cancellation request doc if it lives in a requests collection
    if (
      item.sourceCollection === OWNBAZAAR_COLLECTIONS.cancellationRequests ||
      item.sourceCollection === "ownbazaar_cancelRequests" ||
      item.sourceCollection === OWNBAZAAR_COLLECTIONS.subscriptionRequests
    ) {
      await setDoc(
        doc(obDb, item.sourceCollection, item.id),
        {
          status: "APPROVED",
          cancellationStatus: "APPROVED",
          adminNote: cleanNote,
          reviewedBy: state.user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    // 2. Update subscription doc
    if (item.storeId) {
      await setDoc(
        doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptions, item.storeId),
        {
          status: "CANCELLED",
          cancelRequested: false,
          cancellationStatus: "APPROVED",
          cancellationAdminNote: cleanNote,
          paidExpiryMillis: Math.max(1, now - 1000),
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      // 3. Update store doc
      await setDoc(
        doc(obDb, OWNBAZAAR_COLLECTIONS.stores, item.storeId),
        {
          subscriptionStatus: "CANCELLED",
          cancelRequested: false,
          cancellationStatus: "APPROVED",
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    showToast(`Cancellation approved for "${item.storeName}".`);
  } catch (err) {
    showToast(`Cancel approval failed: ${formatFirestoreError(err)}`, "error");
    btn.disabled = false;
    btn.textContent = origText;
  }
}

async function rejectObCancellation(item, note, btn) {
  if (!state.user) return;
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Updating...";
  const cleanNote = (note || "Cancellation request declined — subscription remains active.").slice(0, 240);
  const sub = state.obSubscriptions.get(item.storeId) || null;
  const restoredStatus = computeFallbackStatus(sub, Date.now());

  try {
    if (
      item.sourceCollection === OWNBAZAAR_COLLECTIONS.cancellationRequests ||
      item.sourceCollection === "ownbazaar_cancelRequests" ||
      item.sourceCollection === OWNBAZAAR_COLLECTIONS.subscriptionRequests
    ) {
      await setDoc(
        doc(obDb, item.sourceCollection, item.id),
        {
          status: "REJECTED",
          cancellationStatus: "REJECTED",
          adminNote: cleanNote,
          reviewedBy: state.user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    if (item.storeId) {
      await setDoc(
        doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptions, item.storeId),
        {
          status: restoredStatus,
          cancelRequested: false,
          cancellationStatus: "REJECTED",
          cancellationAdminNote: cleanNote,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await setDoc(
        doc(obDb, OWNBAZAAR_COLLECTIONS.stores, item.storeId),
        {
          subscriptionStatus: restoredStatus,
          cancelRequested: false,
          cancellationStatus: "REJECTED",
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    showToast(`Declined cancellation — "${item.storeName}" kept active.`);
  } catch (err) {
    showToast(`Update failed: ${formatFirestoreError(err)}`, "error");
    btn.disabled = false;
    btn.textContent = origText;
  }
}

async function approveObUtrRequest(req, note, btn) {
  if (!state.user) return;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Approving...";

  const storeId = getObReqStoreId(req);
  const reqPlanDays =
    Number(req.planDays) > 0
      ? Math.max(1, Math.min(3650, Math.round(Number(req.planDays))))
      : req.planType === "YEARLY"
        ? Number(state.obConfig.yearlyDays || 365)
        : req.planType === "HALF_YEARLY"
          ? Number(state.obConfig.halfYearlyDays || 180)
          : Number(state.obConfig.planDays || 30);
  const reqPlanLabel =
    req.planLabel ||
    (req.planType === "YEARLY"
      ? "Yearly (365 Days)"
      : req.planType === "HALF_YEARLY"
        ? "Half Yearly (180 Days)"
        : `Monthly (${reqPlanDays} Days)`);
  const planPrice = Math.max(
    1,
    Math.min(500000, Math.round(getObReqAmount(req) || Number(state.obConfig.planPriceInr) || 99))
  );
  const now = Date.now();
  let approvedUntilLabel = "";

  try {
    await runTransaction(obDb, async (tx) => {
      const reqRef = doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptionRequests, req.id);
      const subRef = doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptions, storeId);
      const storeRef = doc(obDb, OWNBAZAAR_COLLECTIONS.stores, storeId);

      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) throw new Error("Request no longer exists.");
      if ((reqSnap.data().status || "PENDING") !== "PENDING") {
        throw new Error(`Request already processed (${reqSnap.data().status}).`);
      }

      const subSnap = await tx.get(subRef);
      const storeSnap = await tx.get(storeRef);
      const existingSub = subSnap.exists() ? subSnap.data() : null;
      const baseMillis = Math.max(
        now,
        Number(existingSub?.paidExpiryMillis || 0),
        Number(existingSub?.trialExpiryMillis || 0)
      );
      const newExpiryMillis = baseMillis + reqPlanDays * DAY_MS;
      approvedUntilLabel = formatDateShortIst(newExpiryMillis);
      const cleanNote = (note || `Approved (${reqPlanLabel}) — Valid until ${approvedUntilLabel}`).slice(0, 240);

      tx.update(reqRef, {
        status: "APPROVED",
        adminNote: cleanNote,
        reviewedBy: state.user.uid,
        updatedAt: serverTimestamp(),
      });

      const subPayload = {
        storeId,
        ownerUid: req.ownerUid || existingSub?.ownerUid || storeSnap.data()?.ownerUid || "",
        status: "ACTIVE",
        planType: req.planType || "MONTHLY",
        planPriceInr: planPrice,
        planDays: reqPlanDays,
        paidStartMillis: Number(existingSub?.paidStartMillis || 0) > 0 ? existingSub.paidStartMillis : now,
        paidExpiryMillis: newExpiryMillis,
        lastApprovedUtr: getObReqUtr(req).slice(0, 64),
        updatedAt: serverTimestamp(),
      };

      if (subSnap.exists()) {
        tx.update(subRef, subPayload);
      } else {
        tx.set(subRef, {
          ...subPayload,
          trialStartMillis: now,
          trialExpiryMillis: now,
          createdAt: serverTimestamp(),
        });
      }

      if (storeSnap.exists()) {
        tx.update(storeRef, {
          suspended: false,
          subscriptionStatus: "ACTIVE",
          paidExpiryMillis: newExpiryMillis,
          updatedAt: serverTimestamp(),
        });
      }
    });

    dispatchAdminEmailAlert("OWNBAZAAR_SUBSCRIPTION_ACTIVATED", {
      projectName: "OwnBazaar",
      storeName: getObReqStoreName(req),
      storeSlug: req.slug || req.storeSlug || storeId,
      ownerName: req.ownerName || "Seller",
      mobileNumber: req.ownerMobile || req.phone || "—",
      email: req.ownerEmail || req.email || "",
      amountInr: planPrice,
      planLabel: reqPlanLabel,
      utrNumber: getObReqUtr(req),
      validUntil: approvedUntilLabel,
    });

    showToast(`Approved OwnBazaar store "${getObReqStoreName(req)}" until ${approvedUntilLabel}!`);
  } catch (err) {
    showToast(`OwnBazaar approve failed: ${formatFirestoreError(err)}`, "error");
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function rejectObUtrRequest(req, note, btn) {
  if (!state.user) return;
  btn.disabled = true;
  const storeId = getObReqStoreId(req);
  const cleanNote = (note || "UTR could not be verified. Please check and resubmit.").slice(0, 240);
  const now = Date.now();

  try {
    await runTransaction(obDb, async (tx) => {
      const reqRef = doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptionRequests, req.id);
      const subRef = doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptions, storeId);

      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) throw new Error("Request not found.");
      if ((reqSnap.data().status || "PENDING") !== "PENDING") {
        throw new Error(`Request already processed (${reqSnap.data().status}).`);
      }

      const subSnap = await tx.get(subRef);
      const existingSub = subSnap.exists() ? subSnap.data() : null;

      tx.update(reqRef, {
        status: "REJECTED",
        adminNote: cleanNote,
        reviewedBy: state.user.uid,
        updatedAt: serverTimestamp(),
      });

      if (subSnap.exists() && existingSub.status !== "SUSPENDED") {
        tx.update(subRef, {
          status: computeFallbackStatus(existingSub, now),
          updatedAt: serverTimestamp(),
        });
      }
    });

    showToast(`Rejected OwnBazaar request for "${getObReqStoreName(req)}".`);
  } catch (err) {
    showToast(`Reject failed: ${formatFirestoreError(err)}`, "error");
    btn.disabled = false;
  }
}

// --- OwnBazaar Billing, Trial Days & UPI QR ---

function populateObConfigForms() {
  if (!els.obBillingForm) return;
  const cfg = state.obConfig;
  els.obCfgUpiId.value = cfg.ownerUpiId || "";
  els.obCfgUpiName.value = cfg.ownerUpiName || "";
  els.obCfgPlanPrice.value = Number(cfg.planPriceInr) || 99;
  els.obCfgHalfYearlyPrice.value = Number(cfg.halfYearlyPriceInr) || 499;
  els.obCfgYearlyPrice.value = Number(cfg.yearlyPriceInr) || 999;
  els.obCfgStorefrontUrl.value = cfg.storefrontBaseUrl || "";
  els.obCfgSellerWebUrl.value = cfg.sellerWebBaseUrl || "";
  els.obCfgTrialDays.value = clampTrialDays(cfg.trialDays);
  els.obCfgInstructions.value = cfg.instructions || "";
  state.obPendingQrBase64 = cfg.ownerUpiQrBase64 || "";

  // OwnBazaar System & Updates fields
  els.obSysMaintToggle.checked = Boolean(cfg.maintenanceMode);
  els.obMaintWarningBanner.classList.toggle("hidden", !cfg.maintenanceMode);
  els.obSysMaintMsg.value = cfg.maintenanceMessage || DEFAULT_OWNBAZAAR_CONFIG.maintenanceMessage;
  els.obSysLatestCode.value = Number(cfg.latestAppVersionCode) || 1;
  els.obSysLatestName.value = cfg.latestAppVersionName || "1.0";
  els.obSysMinCode.value = Number(cfg.minSupportedVersionCode) || 1;
  els.obSysUpdateUrl.value = cfg.updateUrl || "";
  els.obSysUpdateNotes.value = cfg.updateNotes || "";

  syncObFormIndicators();
  updateObBillingPreview();
}

function syncObFormIndicators() {
  if (!els.obBillingLastUpdated) return;
  const updatedMs = toMillis(state.obConfig.updatedAt);
  els.obBillingLastUpdated.textContent = updatedMs
    ? `Last synced: ${formatDateTime(updatedMs)}`
    : "Using default OwnBazaar config (click Publish to initialize)";
}

function updateObBillingPreview() {
  if (!els.obPreviewPriceTitle) return;
  const upiId = els.obCfgUpiId.value.trim() || "sarfu.tech@upi";
  const upiName = els.obCfgUpiName.value.trim() || "OwnBazaar • Sarfu Tech";
  const price = Math.max(1, Math.round(Number(els.obCfgPlanPrice.value) || 99));
  const halfYearlyPrice = Math.max(1, Math.round(Number(els.obCfgHalfYearlyPrice.value) || 499));
  const yearlyPrice = Math.max(1, Math.round(Number(els.obCfgYearlyPrice.value) || 999));
  const trialDays = clampTrialDays(els.obCfgTrialDays.value);
  const instructions = els.obCfgInstructions.value.trim();
  const qrSrc = toBase64ImageSrc(state.obPendingQrBase64);

  els.obPreviewPriceTitle.textContent = `${formatInr(price)}/30d • ${formatInr(halfYearlyPrice)}/180d • ${formatInr(yearlyPrice)}/365d`;
  els.obPreviewTrialLabel.textContent =
    trialDays === 0
      ? "Free trial disabled — paid subscription required"
      : `New stores get ${trialDays}-day free trial`;
  els.obPreviewPayeeName.textContent = upiName;
  els.obPreviewUpiId.textContent = `UPI ID: ${upiId}`;
  els.obPreviewInstructions.textContent = instructions;

  if (qrSrc) {
    els.obPreviewQrImg.src = qrSrc;
    els.obPreviewQrImg.classList.remove("hidden");
    els.obPreviewQrEmpty.classList.add("hidden");
    els.obQrUploadPreviewImg.src = qrSrc;
    els.obQrUploadPreviewWrap.classList.remove("hidden");
    els.obQrClearBtn.classList.remove("hidden");
    const kb = Math.round((state.obPendingQrBase64.length * 3) / 4 / 1024);
    els.obQrSizeHint.textContent = `QR ready (~${kb} KB raw Base64) — synced to OwnBazaar`;
  } else {
    els.obPreviewQrImg.classList.add("hidden");
    els.obPreviewQrEmpty.classList.remove("hidden");
    els.obQrUploadPreviewWrap.classList.add("hidden");
    els.obQrClearBtn.classList.add("hidden");
    els.obQrSizeHint.textContent =
      "Optional — OwnBazaar also auto-generates dynamic amount QR from your UPI ID above.";
  }
}

[
  els.obCfgUpiId,
  els.obCfgUpiName,
  els.obCfgPlanPrice,
  els.obCfgHalfYearlyPrice,
  els.obCfgYearlyPrice,
  els.obCfgTrialDays,
  els.obCfgInstructions,
]
  .filter(Boolean)
  .forEach((input) => input.addEventListener("input", updateObBillingPreview));

document.querySelectorAll(".ob-cfg-trial-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.obCfgTrialDays.value = btn.dataset.obTrialDays;
    updateObBillingPreview();
  });
});

async function handleObQrFile(file) {
  try {
    const rawBase64 = await compressImageToRawBase64(file, 512, MAX_QR_BASE64_LEN, true);
    state.obPendingQrBase64 = rawBase64;
    updateObBillingPreview();
    showToast("OwnBazaar QR compressed & ready! Click Publish to sync.");
  } catch (err) {
    showToast(err.message, "error");
  }
}

els.obQrPickBtn?.addEventListener("click", () => els.obQrFileInput.click());
els.obQrFileInput?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleObQrFile(file);
  e.target.value = "";
});
els.obQrClearBtn?.addEventListener("click", () => {
  state.obPendingQrBase64 = "";
  updateObBillingPreview();
  showToast("QR cleared from draft. Click Publish to apply.");
});
if (els.obQrDropzone) {
  ["dragenter", "dragover"].forEach((evt) => {
    els.obQrDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.obQrDropzone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    els.obQrDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.obQrDropzone.classList.remove("dragover");
    });
  });
  els.obQrDropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleObQrFile(file);
  });
}

function buildFullObConfigPayload(overrides = {}) {
  const cur = state.obConfig;
  return {
    ownerUpiId: String(overrides.ownerUpiId ?? cur.ownerUpiId ?? DEFAULT_OWNBAZAAR_CONFIG.ownerUpiId)
      .trim()
      .slice(0, 100),
    ownerUpiName: String(overrides.ownerUpiName ?? cur.ownerUpiName ?? DEFAULT_OWNBAZAAR_CONFIG.ownerUpiName)
      .trim()
      .slice(0, 100),
    ownerUpiQrBase64: String(overrides.ownerUpiQrBase64 ?? cur.ownerUpiQrBase64 ?? ""),
    planPriceInr: Math.max(1, Math.min(500000, Math.round(Number(overrides.planPriceInr ?? cur.planPriceInr ?? 99)))),
    planDays: Math.max(1, Math.min(3650, Math.round(Number(overrides.planDays ?? cur.planDays ?? 30)))),
    halfYearlyPriceInr: Math.max(
      1,
      Math.min(500000, Math.round(Number(overrides.halfYearlyPriceInr ?? cur.halfYearlyPriceInr ?? 499)))
    ),
    halfYearlyDays: Math.max(
      1,
      Math.min(3650, Math.round(Number(overrides.halfYearlyDays ?? cur.halfYearlyDays ?? 180)))
    ),
    yearlyPriceInr: Math.max(
      1,
      Math.min(500000, Math.round(Number(overrides.yearlyPriceInr ?? cur.yearlyPriceInr ?? 999)))
    ),
    yearlyDays: Math.max(1, Math.min(3650, Math.round(Number(overrides.yearlyDays ?? cur.yearlyDays ?? 365)))),
    trialDays: clampTrialDays(overrides.trialDays ?? cur.trialDays ?? 7),
    instructions: String(overrides.instructions ?? cur.instructions ?? DEFAULT_OWNBAZAAR_CONFIG.instructions)
      .trim()
      .slice(0, 600),
    storefrontBaseUrl: String(overrides.storefrontBaseUrl ?? cur.storefrontBaseUrl ?? "")
      .trim()
      .slice(0, 500),
    sellerWebBaseUrl: String(overrides.sellerWebBaseUrl ?? cur.sellerWebBaseUrl ?? "")
      .trim()
      .slice(0, 500),
    maintenanceMode: Boolean(overrides.maintenanceMode ?? cur.maintenanceMode ?? false),
    maintenanceMessage: String(
      overrides.maintenanceMessage ?? cur.maintenanceMessage ?? DEFAULT_OWNBAZAAR_CONFIG.maintenanceMessage
    )
      .trim()
      .slice(0, 400),
    latestAppVersionCode: Math.max(
      1,
      Math.min(100000, Math.round(Number(overrides.latestAppVersionCode ?? cur.latestAppVersionCode ?? 1)))
    ),
    latestAppVersionName: String(overrides.latestAppVersionName ?? cur.latestAppVersionName ?? "1.0")
      .trim()
      .slice(0, 40),
    minSupportedVersionCode: Math.max(
      1,
      Math.min(100000, Math.round(Number(overrides.minSupportedVersionCode ?? cur.minSupportedVersionCode ?? 1)))
    ),
    updateUrl: String(overrides.updateUrl ?? cur.updateUrl ?? "").trim().slice(0, 500),
    updateNotes: String(overrides.updateNotes ?? cur.updateNotes ?? "").trim().slice(0, 500),
    telegramWebhookUrl: String(
      overrides.telegramWebhookUrl ?? cur.telegramWebhookUrl ?? state.appConfig.telegramWebhookUrl ?? ""
    )
      .trim()
      .slice(0, 500),
    adminPanelUrl: String(overrides.adminPanelUrl ?? cur.adminPanelUrl ?? state.appConfig.adminPanelUrl ?? "")
      .trim()
      .slice(0, 500),
    adminNotificationEmail: String(
      overrides.adminNotificationEmail ?? cur.adminNotificationEmail ?? state.appConfig.adminNotificationEmail ?? ALLOWED_ADMIN_EMAIL
    )
      .trim()
      .slice(0, 160),
    notifyOnNewAccount: Boolean(overrides.notifyOnNewAccount ?? (cur.notifyOnNewAccount !== false)),
    notifyOnUtrSubmit: Boolean(overrides.notifyOnUtrSubmit ?? (cur.notifyOnUtrSubmit !== false)),
    notifyOnCancelRequest: Boolean(overrides.notifyOnCancelRequest ?? (cur.notifyOnCancelRequest !== false)),
    updatedAt: serverTimestamp(),
  };
}

els.obBillingForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const upiId = els.obCfgUpiId.value.trim();
  const upiName = els.obCfgUpiName.value.trim();
  const price = Math.round(Number(els.obCfgPlanPrice.value));
  const halfYearlyPrice = Math.round(Number(els.obCfgHalfYearlyPrice.value));
  const yearlyPrice = Math.round(Number(els.obCfgYearlyPrice.value));
  const storefrontBaseUrl = els.obCfgStorefrontUrl.value.trim();
  const sellerWebBaseUrl = els.obCfgSellerWebUrl.value.trim();
  const trialDays = Math.round(Number(els.obCfgTrialDays.value));
  const instructions = els.obCfgInstructions.value.trim();

  if (upiId.length < 3) return showToast("UPI ID must be at least 3 characters.", "error");
  if (!upiName) return showToast("Beneficiary name is required.", "error");
  if (!Number.isInteger(price) || price < 1 || price > 500000)
    return showToast("Monthly plan price must be between ₹1 and ₹500,000.", "error");
  if (!Number.isInteger(halfYearlyPrice) || halfYearlyPrice < 1 || halfYearlyPrice > 500000)
    return showToast("Half Yearly plan price must be between ₹1 and ₹500,000.", "error");
  if (!Number.isInteger(yearlyPrice) || yearlyPrice < 1 || yearlyPrice > 500000)
    return showToast("Yearly plan price must be between ₹1 and ₹500,000.", "error");
  if (storefrontBaseUrl && !storefrontBaseUrl.startsWith("https://"))
    return showToast("Storefront Base URL must start with https://", "error");
  if (sellerWebBaseUrl && !sellerWebBaseUrl.startsWith("https://"))
    return showToast("Seller Web URL must start with https://", "error");
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90)
    return showToast("Free trial days must be between 0 and 90.", "error");
  if (!instructions) return showToast("Payment instructions are required.", "error");

  els.obSaveBillingBtn.disabled = true;
  els.obSaveBillingBtn.textContent = "Publishing...";
  try {
    const payload = buildFullObConfigPayload({
      ownerUpiId: upiId,
      ownerUpiName: upiName,
      ownerUpiQrBase64: state.obPendingQrBase64,
      planPriceInr: price,
      planDays: 30,
      halfYearlyPriceInr: halfYearlyPrice,
      halfYearlyDays: 180,
      yearlyPriceInr: yearlyPrice,
      yearlyDays: 365,
      storefrontBaseUrl,
      sellerWebBaseUrl,
      trialDays,
      instructions,
    });
    await setDoc(doc(obDb, OWNBAZAAR_COLLECTIONS.config, OWNBAZAAR_CONFIG_DOC_ID), payload, {
      merge: true,
    });
    showToast(`OwnBazaar Billing synced! Plans (₹${price}/₹${halfYearlyPrice}/₹${yearlyPrice}), Trial (${trialDays}d) & UPI live.`);
  } catch (err) {
    showToast(`Failed to publish OwnBazaar billing: ${formatFirestoreError(err)}`, "error");
  } finally {
    els.obSaveBillingBtn.disabled = false;
    els.obSaveBillingBtn.textContent = "Publish OwnBazaar Billing Live";
  }
});

// --- OwnBazaar All Online Stores + Suspend / Manage Plan & Days ---

els.obStoreFilterPills?.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.obStoreFilter = btn.dataset.obStoreFilter || "ALL";
    els.obStoreFilterPills.querySelectorAll(".filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.obStoreFilter === state.obStoreFilter);
    });
    renderObStores();
  });
});

els.obStoreSearchInput?.addEventListener("input", (e) => {
  state.obStoreSearch = e.target.value.trim().toLowerCase();
  renderObStores();
});

function renderObStores() {
  if (!els.obStoresTableBody) return;
  const now = Date.now();

  const productCountMap = new Map();
  state.obProducts.forEach((p) => {
    const sid = String(p.storeId || p.shopId || "");
    if (sid) productCountMap.set(sid, (productCountMap.get(sid) || 0) + 1);
  });

  const orderCountMap = new Map();
  state.obOrders.forEach((o) => {
    const sid = String(o.storeId || o.shopId || "");
    if (sid) orderCountMap.set(sid, (orderCountMap.get(sid) || 0) + 1);
  });

  const enriched = state.obStores.map((store) => {
    const storeId = getObStoreId(store);
    const sub = state.obSubscriptions.get(storeId) || null;
    const user = state.obUsers.get(store.ownerUid) || null;
    const effStatus =
      store.suspended === true || store.status === "SUSPENDED"
        ? "SUSPENDED"
        : computeEffectiveStatus(sub, now);
    const expiryMs = sub
      ? Math.max(Number(sub.paidExpiryMillis || 0), Number(sub.trialExpiryMillis || 0))
      : Math.max(Number(store.paidExpiryMillis || 0), Number(store.trialExpiryMillis || 0));
    const daysLeft = expiryMs > now ? Math.ceil((expiryMs - now) / DAY_MS) : 0;
    const productsCount = productCountMap.get(storeId) ?? Number(store.productCount || 0);
    const ordersCount = orderCountMap.get(storeId) ?? Number(store.orderCount || 0);
    return { store, storeId, sub, user, effStatus, expiryMs, daysLeft, productsCount, ordersCount };
  });

  els.obCountStoreAll.textContent = String(enriched.length);
  els.obCountStoreActive.textContent = String(
    enriched.filter((x) => x.effStatus === "ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) > now)).length
  );
  els.obCountStoreTrial.textContent = String(
    enriched.filter((x) => x.effStatus === "TRIAL_ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) <= now)).length
  );
  els.obCountStorePending.textContent = String(enriched.filter((x) => x.effStatus === "PAYMENT_PENDING").length);
  els.obCountStoreExpired.textContent = String(
    enriched.filter((x) => x.effStatus === "EXPIRED" || x.effStatus === "TRIAL_EXPIRED" || x.effStatus === "NO_SUB").length
  );
  els.obCountStoreSuspended.textContent = String(enriched.filter((x) => x.effStatus === "SUSPENDED").length);

  let rows = enriched;
  if (state.obStoreFilter === "ACTIVE") {
    rows = rows.filter((x) => x.effStatus === "ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) > now));
  } else if (state.obStoreFilter === "TRIAL") {
    rows = rows.filter((x) => x.effStatus === "TRIAL_ACTIVE" || (x.effStatus === "EXPIRING_SOON" && Number(x.sub?.paidExpiryMillis || 0) <= now));
  } else if (state.obStoreFilter === "PAYMENT_PENDING") {
    rows = rows.filter((x) => x.effStatus === "PAYMENT_PENDING");
  } else if (state.obStoreFilter === "EXPIRED") {
    rows = rows.filter((x) => x.effStatus === "EXPIRED" || x.effStatus === "TRIAL_EXPIRED" || x.effStatus === "NO_SUB");
  } else if (state.obStoreFilter === "SUSPENDED") {
    rows = rows.filter((x) => x.effStatus === "SUSPENDED");
  }

  if (state.obStoreSearch) {
    const q = state.obStoreSearch;
    rows = rows.filter(
      (x) =>
        getObStoreName(x.store).toLowerCase().includes(q) ||
        getObStoreSlug(x.store).toLowerCase().includes(q) ||
        getObStoreOwnerName(x.store).toLowerCase().includes(q) ||
        getObStoreMobile(x.store).toLowerCase().includes(q) ||
        (x.user?.email || "").toLowerCase().includes(q) ||
        x.storeId.toLowerCase().includes(q)
    );
  }

  if (rows.length === 0) {
    els.obStoresTableBody.innerHTML = "";
    els.obStoresEmptyState.classList.remove("hidden");
    return;
  }

  els.obStoresEmptyState.classList.add("hidden");
  els.obStoresTableBody.innerHTML = rows
    .map(({ store, storeId, user, effStatus, expiryMs, daysLeft, productsCount, ordersCount }) => {
      const isSuspended = effStatus === "SUSPENDED";
      const slug = getObStoreSlug(store);
      const liveUrl = buildObStorefrontUrl(slug);
      return `
      <tr>
        <td>
          <div class="cell-title">${escapeHtml(getObStoreName(store))}</div>
          <div class="cell-sub mono">${escapeHtml(slug ? `/${slug}` : storeId)}</div>
          ${
            liveUrl
              ? `<a href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener noreferrer" class="ob-store-url-link">Open Live Store &#8599;</a>`
              : ""
          }
        </td>
        <td>
          <div class="cell-title">${escapeHtml(getObStoreOwnerName(store))}</div>
          <div class="cell-sub">${escapeHtml(getObStoreMobile(store))}${user?.email ? ` &middot; ${escapeHtml(user.email)}` : ""}</div>
        </td>
        <td>${statusPillHtml(effStatus)}</td>
        <td>
          <div class="cell-title">${expiryMs ? formatDateShortIst(expiryMs) : "—"}</div>
          <div class="cell-sub">${daysLeft > 0 ? `${daysLeft} day${daysLeft === 1 ? "" : "s"} left` : "Expired / Locked"}</div>
        </td>
        <td>
          <div class="cell-title">${productsCount} Products</div>
          <div class="cell-sub">${ordersCount} Orders</div>
        </td>
        <td class="text-right">
          <div class="row-actions">
            <button type="button" class="btn btn-primary btn-sm" data-ob-extend-store="${escapeHtml(storeId)}">Manage Plan / Days</button>
            ${
              isSuspended
                ? `<button type="button" class="btn btn-emerald btn-sm" data-ob-unsuspend-store="${escapeHtml(storeId)}">Reactivate</button>`
                : `<button type="button" class="btn btn-ghost-danger btn-sm" data-ob-suspend-store="${escapeHtml(storeId)}">Suspend</button>`
            }
          </div>
        </td>
      </tr>`;
    })
    .join("");

  els.obStoresTableBody.querySelectorAll("[data-ob-extend-store]").forEach((btn) => {
    btn.addEventListener("click", () => openObStoreManageModal(btn.dataset.obExtendStore));
  });

  els.obStoresTableBody.querySelectorAll("[data-ob-suspend-store]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const storeId = btn.dataset.obSuspendStore;
      const store = state.obStores.find((s) => getObStoreId(s) === storeId);
      if (!store) return;
      askConfirm({
        title: `Suspend "${getObStoreName(store)}"?`,
        message: "This immediately pauses both the seller app and public storefront URL until you reactivate it.",
        okLabel: "Suspend Store",
        okClass: "btn-danger",
        onConfirm: () => setObStoreSuspended(store, true),
      });
    });
  });

  els.obStoresTableBody.querySelectorAll("[data-ob-unsuspend-store]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const storeId = btn.dataset.obUnsuspendStore;
      const store = state.obStores.find((s) => getObStoreId(s) === storeId);
      if (!store) return;
      setObStoreSuspended(store, false);
    });
  });
}

function openObStoreManageModal(storeId) {
  const store = state.obStores.find((s) => getObStoreId(s) === storeId);
  if (!store) return;
  const sub = state.obSubscriptions.get(storeId) || null;
  const now = Date.now();
  const paidExp = Number(sub?.paidExpiryMillis || 0);
  const trialExp = Number(sub?.trialExpiryMillis || 0);
  const paidDaysLeft = paidExp > now ? Math.ceil((paidExp - now) / DAY_MS) : 0;
  const trialDaysLeft = trialExp > now ? Math.ceil((trialExp - now) / DAY_MS) : 0;
  const effStatus =
    store.suspended === true || store.status === "SUSPENDED"
      ? "SUSPENDED"
      : computeEffectiveStatus(sub, now);

  state.extendTargetApp = "OWNBAZAAR";
  state.extendShopId = storeId;
  els.extendShopDesc.textContent = `[OwnBazaar] Manage monthly validity, paid days, or free trial days for "${getObStoreName(store)}" (${getObStoreOwnerName(store)}).`;
  els.extendCurrentSummary.innerHTML = `
    <div><strong>Current Status:</strong> ${escapeHtml(effStatus.replace(/_/g, " "))}</div>
    <div><strong>Paid Expiry:</strong> ${paidExp > 0 ? `${escapeHtml(formatDateShortIst(paidExp))} (${paidDaysLeft}d left)` : "None"}</div>
    <div><strong>Trial Expiry:</strong> ${trialExp > 0 ? `${escapeHtml(formatDateShortIst(trialExp))} (${trialDaysLeft}d left)` : "None"}</div>
  `;

  els.extendMonthsInput.value = 1;
  els.paidExactDaysInput.value = paidDaysLeft;
  els.trialExactDaysInput.value =
    trialDaysLeft > 0 ? Math.min(90, trialDaysLeft) : clampTrialDays(state.obConfig.trialDays);
  els.extendNoteInput.value = "";

  setShopManageMode("monthly");
  openModal("extend-modal");
}

async function applyObStorePlanAdjustment() {
  const storeId = state.extendShopId;
  const store = state.obStores.find((s) => getObStoreId(s) === storeId);
  if (!store) return;

  const mode = state.manageMode;
  const refNote = (els.extendNoteInput.value.trim() || "ADMIN_ADJUSTED").slice(0, 64);
  const planPrice = Math.max(1, Math.min(100000, Math.round(Number(state.obConfig.planPriceInr) || 99)));
  const now = Date.now();
  let successSummary = "";

  els.confirmExtendBtn.disabled = true;
  els.confirmExtendBtn.textContent = "Syncing...";

  try {
    await runTransaction(obDb, async (tx) => {
      const subRef = doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptions, storeId);
      const storeRef = doc(obDb, OWNBAZAAR_COLLECTIONS.stores, storeId);
      const subSnap = await tx.get(subRef);
      const storeSnap = await tx.get(storeRef);
      const existingSub = subSnap.exists() ? subSnap.data() : null;

      const existingTrialStart = Number(existingSub?.trialStartMillis || 0) || now;
      const existingTrialExp = Number(existingSub?.trialExpiryMillis || 0);
      const existingPaidStart = Number(existingSub?.paidStartMillis || 0);
      const existingPaidExp = Number(existingSub?.paidExpiryMillis || 0);

      let updatePayload = {};
      if (mode === "monthly") {
        const months = Math.round(Number(els.extendMonthsInput.value));
        if (!Number.isInteger(months) || months < 1 || months > 36) {
          throw new Error("Enter valid months between 1 and 36.");
        }
        const baseMillis = Math.max(now, existingPaidExp, existingTrialExp);
        const newExpiryMillis = nextFirstOfMonthIstMillis(baseMillis, months);
        const effectiveDays = Math.max(1, Math.min(3650, Math.round((newExpiryMillis - now) / DAY_MS)));
        const label = formatDateShortIst(newExpiryMillis);
        updatePayload = {
          status: "ACTIVE",
          planPriceInr: planPrice,
          planDays: effectiveDays,
          paidStartMillis: existingPaidStart > 0 ? existingPaidStart : now,
          paidExpiryMillis: newExpiryMillis,
          lastApprovedUtr: refNote,
        };
        successSummary = `Activated OwnBazaar store "${getObStoreName(store)}" until ${label}!`;
      } else if (mode === "paid-days") {
        const days = Math.round(Number(els.paidExactDaysInput.value));
        if (!Number.isInteger(days) || days < 0 || days > 3650) {
          throw new Error("Enter valid paid days between 0 and 3650.");
        }
        if (days === 0) {
          const expiredPaidMs = Math.max(1, now - 1000);
          updatePayload = {
            status: existingTrialExp > now ? "TRIAL_ACTIVE" : "EXPIRED",
            planPriceInr: planPrice,
            planDays: Math.max(1, Number(existingSub?.planDays || 30)),
            paidStartMillis: existingPaidStart > 0 ? existingPaidStart : expiredPaidMs,
            paidExpiryMillis: expiredPaidMs,
            lastApprovedUtr: refNote,
          };
          successSummary = `Expired paid plan immediately for "${getObStoreName(store)}".`;
        } else {
          const newExpiryMillis = now + days * DAY_MS;
          const label = formatDateShortIst(newExpiryMillis);
          updatePayload = {
            status: "ACTIVE",
            planPriceInr: planPrice,
            planDays: Math.max(1, Math.min(3650, days)),
            paidStartMillis: existingPaidStart > 0 ? existingPaidStart : now,
            paidExpiryMillis: newExpiryMillis,
            lastApprovedUtr: refNote,
          };
          successSummary = `Updated "${getObStoreName(store)}" paid validity to ${days}d (till ${label}).`;
        }
      } else {
        const days = Math.round(Number(els.trialExactDaysInput.value));
        if (!Number.isInteger(days) || days < 0 || days > 90) {
          throw new Error("Enter valid trial days between 0 and 90.");
        }
        const paidStillActive = existingPaidExp > now;
        if (days === 0) {
          updatePayload = {
            status: paidStillActive ? "ACTIVE" : "TRIAL_EXPIRED",
            trialStartMillis: existingTrialStart,
            trialExpiryMillis: Math.max(existingTrialStart, now - 1000),
          };
          successSummary = `Ended free trial for "${getObStoreName(store)}".`;
        } else {
          const newTrialExp = now + days * DAY_MS;
          const label = formatDateShortIst(newTrialExp);
          updatePayload = {
            status: paidStillActive ? "ACTIVE" : "TRIAL_ACTIVE",
            trialStartMillis: existingTrialStart,
            trialExpiryMillis: newTrialExp,
          };
          successSummary = `Updated "${getObStoreName(store)}" free trial to ${days}d (till ${label}).`;
        }
      }

      if (subSnap.exists()) {
        tx.update(subRef, { ...updatePayload, updatedAt: serverTimestamp() });
      } else {
        tx.set(subRef, {
          storeId,
          ownerUid: store.ownerUid || "",
          status: updatePayload.status || "TRIAL_EXPIRED",
          planPriceInr: planPrice,
          planDays: updatePayload.planDays || 30,
          trialStartMillis: updatePayload.trialStartMillis ?? now,
          trialExpiryMillis: updatePayload.trialExpiryMillis ?? now,
          paidStartMillis: updatePayload.paidStartMillis ?? 0,
          paidExpiryMillis: updatePayload.paidExpiryMillis ?? 0,
          lastApprovedUtr: updatePayload.lastApprovedUtr ?? refNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (storeSnap.exists()) {
        tx.update(storeRef, {
          suspended: false,
          subscriptionStatus: updatePayload.status,
          updatedAt: serverTimestamp(),
        });
      }
    });

    closeModal("extend-modal");
    showToast(successSummary);
  } catch (err) {
    showToast(`OwnBazaar update failed: ${formatFirestoreError(err)}`, "error");
  } finally {
    els.confirmExtendBtn.disabled = false;
    els.confirmExtendBtn.textContent = "Apply Changes Now";
  }
}

async function setObStoreSuspended(store, suspend) {
  const storeId = getObStoreId(store);
  const sub = state.obSubscriptions.get(storeId);
  const now = Date.now();
  const planPrice = Math.max(1, Math.min(100000, Math.round(Number(state.obConfig.planPriceInr) || 99)));
  const planDays = Math.max(1, Math.min(3650, Math.round(Number(state.obConfig.planDays) || 30)));
  const nextStatus = suspend ? "SUSPENDED" : computeFallbackStatus(sub, now);

  try {
    const subRef = doc(obDb, OWNBAZAAR_COLLECTIONS.subscriptions, storeId);
    const storeRef = doc(obDb, OWNBAZAAR_COLLECTIONS.stores, storeId);

    if (sub) {
      await updateDoc(subRef, {
        status: nextStatus,
        planPriceInr: Number(sub.planPriceInr) >= 1 ? Math.round(Number(sub.planPriceInr)) : planPrice,
        planDays: Number(sub.planDays) >= 1 ? Math.round(Number(sub.planDays)) : planDays,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(subRef, {
        storeId,
        ownerUid: store.ownerUid || "",
        status: nextStatus,
        planPriceInr: planPrice,
        planDays,
        trialStartMillis: now,
        trialExpiryMillis: now,
        paidStartMillis: 0,
        paidExpiryMillis: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Update store document so public storefront & seller app lock immediately
    await setDoc(
      storeRef,
      {
        suspended: suspend,
        subscriptionStatus: nextStatus,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    showToast(
      suspend
        ? `OwnBazaar store "${getObStoreName(store)}" suspended.`
        : `OwnBazaar store "${getObStoreName(store)}" reactivated!`
    );
  } catch (err) {
    showToast(`OwnBazaar action failed: ${formatFirestoreError(err)}`, "error");
  }
}

// --- OwnBazaar Live Orders ---

els.obOrderFilterPills?.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.obOrderFilter = btn.dataset.obOrderFilter || "ALL";
    els.obOrderFilterPills.querySelectorAll(".filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.obOrderFilter === state.obOrderFilter);
    });
    renderObOrders();
  });
});

els.obOrderSearchInput?.addEventListener("input", (e) => {
  state.obOrderSearch = e.target.value.trim().toLowerCase();
  renderObOrders();
});

function normalizeOrderStatus(raw) {
  const s = String(raw || "PENDING").toUpperCase();
  if (s === "COMPLETED" || s === "DELIVERED") return "DELIVERED";
  if (s === "CONFIRMED" || s === "ACCEPTED" || s === "PACKED" || s === "SHIPPED") return "CONFIRMED";
  if (s === "CANCELLED" || s === "REJECTED") return "CANCELLED";
  return "PENDING";
}

function renderObOrders() {
  if (!els.obOrdersTableBody) return;
  const storeNameMap = new Map();
  state.obStores.forEach((s) => storeNameMap.set(getObStoreId(s), getObStoreName(s)));

  const normalized = state.obOrders.map((o) => {
    const storeId = String(o.storeId || o.shopId || "");
    const storeName = o.storeName || storeNameMap.get(storeId) || storeId || "Store";
    const statusNorm = normalizeOrderStatus(o.status);
    const total = Number(o.totalAmount ?? o.grandTotal ?? o.totalInr ?? 0);
    const customerName = String(o.customerName || o.buyerName || "Customer");
    const customerPhone = String(o.customerPhone || o.customerMobile || o.phone || "—");
    const paymentMode = String(o.paymentMethod || o.paymentMode || "COD");
    const createdMs = toMillis(o.createdAt || o.orderDate);
    return { order: o, storeId, storeName, statusNorm, total, customerName, customerPhone, paymentMode, createdMs };
  });

  els.obCountOrderAll.textContent = String(normalized.length);
  els.obCountOrderPending.textContent = String(normalized.filter((x) => x.statusNorm === "PENDING").length);
  els.obCountOrderConfirmed.textContent = String(normalized.filter((x) => x.statusNorm === "CONFIRMED").length);
  els.obCountOrderDelivered.textContent = String(normalized.filter((x) => x.statusNorm === "DELIVERED").length);
  els.obCountOrderCancelled.textContent = String(normalized.filter((x) => x.statusNorm === "CANCELLED").length);

  let rows = normalized;
  if (state.obOrderFilter !== "ALL") {
    rows = rows.filter((x) => x.statusNorm === state.obOrderFilter);
  }
  if (state.obOrderSearch) {
    const q = state.obOrderSearch;
    rows = rows.filter(
      (x) =>
        x.order.id.toLowerCase().includes(q) ||
        String(x.order.orderNumber || "").toLowerCase().includes(q) ||
        x.storeName.toLowerCase().includes(q) ||
        x.customerName.toLowerCase().includes(q) ||
        x.customerPhone.toLowerCase().includes(q)
    );
  }

  if (rows.length === 0) {
    els.obOrdersTableBody.innerHTML = "";
    els.obOrdersEmptyState.classList.remove("hidden");
    return;
  }

  els.obOrdersEmptyState.classList.add("hidden");
  els.obOrdersTableBody.innerHTML = rows
    .slice(0, 100)
    .map(({ order, storeName, statusNorm, total, customerName, customerPhone, paymentMode, createdMs }) => {
      const pillCls =
        statusNorm === "DELIVERED"
          ? "pill-success"
          : statusNorm === "CONFIRMED"
            ? "pill-primary"
            : statusNorm === "CANCELLED"
              ? "pill-danger"
              : "pill-warning";
      return `
      <tr>
        <td>
          <div class="cell-title mono">#${escapeHtml(order.orderNumber || order.id.slice(0, 8))}</div>
          <div class="cell-sub">${escapeHtml(formatDateTime(createdMs))}</div>
        </td>
        <td>
          <div class="cell-title">${escapeHtml(storeName)}</div>
          <div class="cell-sub mono">${escapeHtml(order.storeSlug || order.storeId || "—")}</div>
        </td>
        <td>
          <div class="cell-title">${escapeHtml(customerName)}</div>
          <div class="cell-sub">${escapeHtml(customerPhone)}</div>
        </td>
        <td>
          <div class="cell-title">${formatInr(total)}</div>
          <div class="cell-sub">${escapeHtml(paymentMode)}</div>
        </td>
        <td><span class="pill ${pillCls}">${escapeHtml(order.status || statusNorm)}</span></td>
      </tr>`;
    })
    .join("");
}

// --- OwnBazaar System, Maintenance & App Version Control ---

els.obSysMaintToggle?.addEventListener("change", () => {
  els.obMaintWarningBanner?.classList.toggle("hidden", !els.obSysMaintToggle.checked);
});

els.obSystemForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const maintMode = els.obSysMaintToggle.checked;
  const maintMsg = els.obSysMaintMsg.value.trim() || DEFAULT_OWNBAZAAR_CONFIG.maintenanceMessage;
  const latestCode = Math.round(Number(els.obSysLatestCode.value));
  const latestName = els.obSysLatestName.value.trim();
  const minCode = Math.round(Number(els.obSysMinCode.value));
  const updateUrl = normalizeDirectDownloadUrl(els.obSysUpdateUrl.value.trim());
  const updateNotes = els.obSysUpdateNotes.value.trim();

  if (!Number.isInteger(latestCode) || latestCode < 1 || latestCode > 100000) {
    return showToast("Latest version code must be a positive integer.", "error");
  }
  if (!Number.isInteger(minCode) || minCode < 1 || minCode > 100000) {
    return showToast("Minimum supported version code must be a positive integer.", "error");
  }
  if (minCode > latestCode) {
    return showToast("Minimum supported version code cannot exceed Latest version code.", "error");
  }
  if (!latestName) {
    return showToast("Latest version name is required.", "error");
  }
  if (updateUrl && !/^https?:\/\//i.test(updateUrl)) {
    return showToast("Download URL must start with https://", "error");
  }

  const doSave = async () => {
    els.obSaveSystemBtn.disabled = true;
    els.obSaveSystemBtn.textContent = "Syncing...";
    try {
      const payload = buildFullObConfigPayload({
        maintenanceMode: maintMode,
        maintenanceMessage: maintMsg,
        latestAppVersionCode: latestCode,
        latestAppVersionName: latestName,
        minSupportedVersionCode: minCode,
        updateUrl,
        updateNotes,
      });
      await setDoc(doc(obDb, OWNBAZAAR_COLLECTIONS.config, OWNBAZAAR_CONFIG_DOC_ID), payload, {
        merge: true,
      });
      showToast(
        maintMode
          ? "OwnBazaar Maintenance Mode ENABLED & synced live!"
          : "OwnBazaar System & Update controls synced live!"
      );
    } catch (err) {
      showToast(`Failed to save OwnBazaar system config: ${formatFirestoreError(err)}`, "error");
    } finally {
      els.obSaveSystemBtn.disabled = false;
      els.obSaveSystemBtn.textContent = "Save OwnBazaar System Controls";
    }
  };

  if (maintMode && !state.obConfig.maintenanceMode) {
    askConfirm({
      title: "Enable OwnBazaar Maintenance Mode?",
      message:
        "This will immediately show the Maintenance Lock Screen to online OwnBazaar sellers until you turn it off.",
      okLabel: "Enable Maintenance Mode",
      okClass: "btn-danger",
      onConfirm: doSave,
    });
  } else {
    await doSave();
  }
});

populateObConfigForms();
renderHub();
