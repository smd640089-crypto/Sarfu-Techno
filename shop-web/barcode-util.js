/**
 * My Merchant Owner Web Dashboard — Barcode, Camera Scanner & Image Utilities
 * - Pure-JS ISO/IEC 15417 CODE 128B vector SVG generator (zero external print deps)
 * - Live Camera Barcode Scanner (native BarcodeDetector + html5-qrcode fallback)
 * - Client-side Canvas Image Compressor (Firestore-safe raw Base64)
 * - Android-compatible SKU / Barcode / Staff Invite code generators
 */

const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

function sanitizeBarcodeText(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^\x20-\x7E]/g, "");
  return cleaned || "000000";
}

function countConsecutiveDigits(str, startIndex) {
  let count = 0;
  for (let i = startIndex; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    if (ch >= 48 && ch <= 57) count += 1;
    else break;
  }
  return count;
}

/**
 * Generates a crisp, scannable ISO/IEC 15417 CODE 128 (Auto B/C) SVG string.
 * Automatically compresses numeric runs using Code 128C so 203-DPI 50mm thermal
 * labels have wider, cleaner bars that scan reliably.
 * Always renders pure black bars on a pure white background (immune to Dark Mode).
 */
export function generateCode128Svg(rawText, options = {}) {
  const text = sanitizeBarcodeText(rawText);
  const barHeight = Number(options.height || 46);
  const quietZone = Number(options.quietZone || 10);

  const codes = [];
  const startDigits = countConsecutiveDigits(text, 0);
  let mode =
    (startDigits >= 4 || (text.length === 2 && startDigits === 2)) ? "C" : "B";
  codes.push(mode === "C" ? 105 : 104); // Start C (105) or Start B (104)

  let i = 0;
  while (i < text.length) {
    if (mode === "C") {
      if (countConsecutiveDigits(text, i) >= 2) {
        codes.push(Number(text.slice(i, i + 2)));
        i += 2;
      } else {
        codes.push(100); // Latch to Code B
        mode = "B";
      }
    } else {
      const digits = countConsecutiveDigits(text, i);
      const runsToEnd = i + digits === text.length;
      const shouldSwitchToC =
        (runsToEnd && digits >= 4 && digits % 2 === 0) ||
        (!runsToEnd && digits >= 6 && digits % 2 === 0);

      if (shouldSwitchToC) {
        codes.push(99); // Latch to Code C
        mode = "C";
      } else {
        const val = text.charCodeAt(i) - 32;
        if (val >= 0 && val <= 94) {
          codes.push(val);
        }
        i += 1;
      }
    }
  }

  let checksum = codes[0];
  for (let idx = 1; idx < codes.length; idx += 1) {
    checksum += codes[idx] * idx;
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  const rects = [];
  let cursor = quietZone;

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    if (!pattern) continue;
    for (let j = 0; j < pattern.length; j += 1) {
      const width = Number(pattern[j]);
      if (j % 2 === 0) {
        rects.push(`<rect x="${cursor}" y="0" width="${width}" height="${barHeight}" fill="#000000"/>`);
      }
      cursor += width;
    }
  }

  const totalWidth = cursor + quietZone;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${barHeight}" preserveAspectRatio="none" shape-rendering="crispEdges" class="barcode-svg" role="img" aria-label="Barcode ${text.replace(/"/g, "")}">
    <rect x="0" y="0" width="${totalWidth}" height="${barHeight}" fill="#ffffff"/>
    ${rects.join("")}
  </svg>`;
}

/**
 * Detects Firestore-allowed barcodeFormat: 'EAN_13', 'UPC_A', or 'CODE_128'.
 */
export function detectBarcodeFormat(code) {
  const clean = String(code || "").trim();
  if (/^\d{13}$/.test(clean)) return "EAN_13";
  if (/^\d{12}$/.test(clean)) return "UPC_A";
  return "CODE_128";
}

/**
 * Generates random alphanumeric characters excluding ambiguous glyphs (0, O, 1, I).
 */
export function randomAlphaNum(length) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function randomDigits(length) {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String(bytes[i] % 10);
  }
  return out;
}

export function sanitizeCodeToken(text, maxLen, fallback) {
  const clean = String(text || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, maxLen);
  return clean || fallback;
}

export function generateBaseSku(category, productName, seq) {
  const cat = sanitizeCodeToken(category, 3, "PRD");
  const name = sanitizeCodeToken(productName, 3, "ITM");
  const num = String(Math.max(1, Number(seq) || 1)).padStart(4, "0");
  return `${cat}-${name}-${num}`;
}

export function generateVariantSku(category, colour, size, seq) {
  const cat = sanitizeCodeToken(category, 3, "PRD");
  const col = sanitizeCodeToken(colour, 3, "STD");
  const sz = sanitizeCodeToken(size, 4, "FREE");
  const num = String(Math.max(1, Number(seq) || 1)).padStart(4, "0");
  return `${cat}-${col}-${sz}-${num}`;
}

export function generateInternalBarcode(shopId, seq) {
  const shopToken = sanitizeCodeToken(shopId, 4, "SHOP").slice(-4).padStart(4, "X");
  const seqToken = String(Math.max(1, Number(seq) || 1)).padStart(5, "0");
  const rand = randomDigits(3);
  return `MM${shopToken}${seqToken}${rand}`;
}

/**
 * Compresses an uploaded image File via offscreen canvas and returns raw Base64
 * (without "data:image/jpeg;base64," prefix) so it matches Android's photoBase64 schema
 * and stays safely below the 450,000-character Firestore rule limit.
 */
export function compressImageFileToBase64(file, maxDim = 480, quality = 0.72) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve("");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image format."));
      img.onload = () => {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.max(1, Math.round((height * maxDim) / width));
            width = maxDim;
          } else {
            width = Math.max(1, Math.round((width * maxDim) / height));
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas unavailable."));
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let q = quality;
        let dataUrl = canvas.toDataURL("image/jpeg", q);
        let raw = dataUrl.split(",")[1] || "";

        while (raw.length > 380000 && q > 0.3) {
          q -= 0.12;
          dataUrl = canvas.toDataURL("image/jpeg", q);
          raw = dataUrl.split(",")[1] || "";
        }

        if (raw.length > 440000) {
          reject(new Error("Image is still too large after compression. Please pick a smaller image."));
          return;
        }
        resolve(raw);
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

// =========================================================================
// Live Camera Barcode Scanner (Native BarcodeDetector + html5-qrcode fallback)
// =========================================================================

let activeStream = null;
let activeRafId = null;
let activeHtml5Scanner = null;
let scannerRunning = false;
let html5QrScriptPromise = null;

function loadHtml5QrCodeLibrary() {
  if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
  if (html5QrScriptPromise) return html5QrScriptPromise;

  html5QrScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
    script.async = true;
    script.onload = () => {
      if (window.Html5Qrcode) resolve(window.Html5Qrcode);
      else reject(new Error("Barcode scanner library failed to initialize."));
    };
    script.onerror = () => reject(new Error("Could not load fallback camera scanner library."));
    document.head.appendChild(script);
  });
  return html5QrScriptPromise;
}

export async function stopCameraBarcodeScanner() {
  scannerRunning = false;
  if (activeRafId !== null) {
    cancelAnimationFrame(activeRafId);
    activeRafId = null;
  }
  if (activeStream) {
    try {
      activeStream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    activeStream = null;
  }
  if (activeHtml5Scanner) {
    try {
      await activeHtml5Scanner.stop();
    } catch {
      // ignore
    }
    try {
      activeHtml5Scanner.clear();
    } catch {
      // ignore
    }
    activeHtml5Scanner = null;
  }
}

/**
 * Starts live camera barcode scanning.
 * Prefers native window.BarcodeDetector (Chrome/Edge/Android WebView) for instant detection,
 * and falls back seamlessly to html5-qrcode on Safari/Firefox.
 */
export async function startCameraBarcodeScanner({
  videoEl,
  fallbackContainerId,
  onDetected,
  onStatus,
}) {
  await stopCameraBarcodeScanner();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Camera access is not supported in this browser. Use a USB scanner or type the barcode.");
  }

  scannerRunning = true;
  let lastCode = "";
  let lastScanTime = 0;

  const emitCode = (raw) => {
    const code = String(raw || "").trim();
    if (!code) return;
    const now = Date.now();
    if (code === lastCode && now - lastScanTime < 1800) return;
    lastCode = code;
    lastScanTime = now;
    onDetected(code);
  };

  // Path 1: Native BarcodeDetector API (fast, zero-dependency on Chromium browsers)
  if ("BarcodeDetector" in window) {
    try {
      const supported = typeof window.BarcodeDetector.getSupportedFormats === "function"
        ? await window.BarcodeDetector.getSupportedFormats()
        : ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "qr_code"];
      const desired = ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "codabar", "itf", "qr_code"]
        .filter((f) => supported.includes(f));

      if (desired.length > 0) {
        const detector = new window.BarcodeDetector({ formats: desired });
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (!scannerRunning) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        activeStream = stream;
        if (videoEl) {
          videoEl.hidden = false;
          videoEl.srcObject = stream;
          await videoEl.play();
        }
        if (onStatus) onStatus("Camera active — align barcode inside the frame");

        let busy = false;
        const loop = async () => {
          if (!scannerRunning || !videoEl) return;
          if (!busy && videoEl.readyState >= 2) {
            busy = true;
            try {
              const results = await detector.detect(videoEl);
              if (results && results.length > 0 && results[0].rawValue) {
                emitCode(results[0].rawValue);
              }
            } catch {
              // ignore single-frame decode errors
            } finally {
              busy = false;
            }
          }
          if (scannerRunning) {
            activeRafId = requestAnimationFrame(loop);
          }
        };
        activeRafId = requestAnimationFrame(loop);
        return;
      }
    } catch (err) {
      if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
        scannerRunning = false;
        throw new Error("Camera permission denied. Allow camera access or use a USB scanner.");
      }
      // Otherwise fall through to html5-qrcode
    }
  }

  // Path 2: Fallback via html5-qrcode (Safari / Firefox)
  if (videoEl) videoEl.hidden = true;
  if (onStatus) onStatus("Loading camera scanner...");
  const Html5Qrcode = await loadHtml5QrCodeLibrary();
  if (!scannerRunning) return;

  const fallbackEl = document.getElementById(fallbackContainerId);
  if (fallbackEl) fallbackEl.hidden = false;

  const scanner = new Html5Qrcode(fallbackContainerId);
  activeHtml5Scanner = scanner;

  await scanner.start(
    { facingMode: "environment" },
    {
      fps: 10,
      qrbox: { width: 260, height: 120 },
      aspectRatio: 1.6,
    },
    (decodedText) => emitCode(decodedText),
    () => {
      // ignore per-frame miss
    }
  );
  if (onStatus) onStatus("Camera active — align barcode inside the frame");
}
