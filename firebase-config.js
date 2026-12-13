/**
 * Sarfu Tech • My Merchant Admin — Firebase Web Configuration
 * Connected directly to the named Cloud Firestore database so all
 * My Merchant, Owner Web Dashboard & Public Storefront updates sync live
 * without changing existing schema.
 */
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCr-trujUZHUzux-gODezY4_r0i6oIojG8",
  authDomain: "gen-lang-client-0802920972.firebaseapp.com",
  projectId: "gen-lang-client-0802920972",
  storageBucket: "gen-lang-client-0802920972.firebasestorage.app",
  messagingSenderId: "782758944496",
};

export const FIRESTORE_DATABASE_ID =
  "ai-studio-android-vastraos-68e6eb3f-251f-4e69-99b1-158305af5e1e";

export const ALLOWED_ADMIN_EMAIL = "smd640089@gmail.com";
export const AUTHORIZED_ADMIN_LABEL = "Sarfu Tech";

// Preserve existing live Firestore document & collection identifiers
export const APP_CONFIG_DOC_ID = "vastraos_billing";
export const PUBLIC_RELEASES_COLLECTION = "publicReleases";

export const DEFAULT_APP_CONFIG = {
  ownerUpiId: "vastraos.billing@upi",
  ownerUpiName: "My Merchant • Sarfu Tech",
  ownerUpiQrBase64: "",
  planPriceInr: 299,
  planDays: 30,
  halfYearlyPriceInr: 1699,
  halfYearlyDays: 180,
  yearlyPriceInr: 2999,
  yearlyDays: 365,
  trialDays: 7,
  instructions:
    "Select your My Merchant plan (Monthly ₹299 / Half Yearly ₹1,699 / Yearly ₹2,999), pay via UPI QR or UPI ID, and submit your 12-digit UTR number below for instant activation.",
  maintenanceMode: false,
  maintenanceMessage:
    "My Merchant is currently undergoing scheduled maintenance. Please check back shortly.",
  latestAppVersionCode: 1,
  latestAppVersionName: "1.0",
  minSupportedVersionCode: 1,
  updateUrl: "",
  updateNotes: "",
  telegramWebhookUrl: "",
  adminPanelUrl: "",
  adminNotificationEmail: ALLOWED_ADMIN_EMAIL,
  webDashboardBaseUrl: "",
  notifyOnNewAccount: true,
  notifyOnUtrSubmit: true,
  notifyOnCancelRequest: true,
};

// ============================================================================
// OWNBAZAAR (ONLINE STORE BUILDER) — SEPARATE NAMED FIRESTORE DATABASE
// Same Firebase Blaze Project (gen-lang-client-0802920972) & Same Admin Email
// ============================================================================
export const OWNBAZAAR_DATABASE_ID =
  "ai-studio-android-c31edf4a-7254-44e1-aec7-4f4eb75e95e1";

export const OWNBAZAAR_CONFIG_DOC_ID = "global_billing";

export const OWNBAZAAR_COLLECTIONS = {
  config: "ownbazaar_config",
  stores: "ownbazaar_stores",
  products: "ownbazaar_products",
  slugs: "ownbazaar_slugs",
  orders: "ownbazaar_orders",
  subscriptions: "ownbazaar_subscriptions",
  subscriptionRequests: "ownbazaar_subscriptionRequests",
  cancellationRequests: "ownbazaar_cancellationRequests",
  users: "ownbazaar_users",
};

export const DEFAULT_OWNBAZAAR_CONFIG = {
  ownerUpiId: "sarfu.tech@upi",
  ownerUpiName: "OwnBazaar • Sarfu Tech",
  ownerUpiQrBase64: "",
  planPriceInr: 99,
  planDays: 30,
  halfYearlyPriceInr: 499,
  halfYearlyDays: 180,
  yearlyPriceInr: 999,
  yearlyDays: 365,
  trialDays: 7,
  instructions:
    "Select your OwnBazaar plan (Monthly ₹99 / Half Yearly ₹499 / Yearly ₹999), pay via UPI QR or UPI ID, and submit your 12-digit UTR number below for instant online store activation.",
  storefrontBaseUrl: "",
  sellerWebBaseUrl: "",
  maintenanceMode: false,
  maintenanceMessage:
    "OwnBazaar is currently undergoing scheduled maintenance. Please check back shortly.",
  latestAppVersionCode: 1,
  latestAppVersionName: "1.0",
  minSupportedVersionCode: 1,
  updateUrl: "",
  updateNotes: "",
  telegramWebhookUrl: "",
  adminPanelUrl: "",
  adminNotificationEmail: ALLOWED_ADMIN_EMAIL,
  notifyOnNewAccount: true,
  notifyOnUtrSubmit: true,
  notifyOnCancelRequest: true,
};

