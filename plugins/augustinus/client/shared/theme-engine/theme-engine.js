(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TTMThemeEngine = api;
  }
  if (typeof window !== "undefined") {
    window.TTMThemeEngine = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var ALLOWED_IMAGE_EXT = /\.(png|jpe?g|webp|svg)$/i;
  var ALLOWED_THEME_ID = /^[a-zA-Z0-9._-]{1,64}$/;
  var DEFAULT_THEME_ID = "christ-is-king";

  var DEFAULT_TOKENS = {
    "bg": "#090a0e",
    "surface": "#0e1017",
    "card": "#11141d",
    "bar-bg": "#0c0e14",
    "slot-bg": "#0f121b",
    "slot-hover": "#192036",
    "text": "#f2f4f8",
    "muted": "#9aa4b5",
    "placeholder": "#667085",
    "accent": "#5b9aff",
    "accent-2": "#6b38a3",
    "accent-soft": "rgba(91, 154, 255, 0.16)",
    "accent-fg": "#f8fafc",
    "success": "#4ade80",
    "warning": "#fbbf24",
    "error": "#f87171",
    "border": "rgba(226, 232, 240, 0.20)",
    "border-strong": "rgba(91, 154, 255, 0.62)",
    "border-soft": "rgba(226, 232, 240, 0.09)",
    "ornament": "rgba(226, 232, 240, 0.48)",
    "btn-bg": "linear-gradient(180deg, #171b27 0%, #0f121a 100%)",
    "btn-primary-bg": "linear-gradient(135deg, #2563eb 0%, #5b2d8b 100%)",
    "border-style": "solid",
    "border-width": "1px",
    "radius": "6px",
    "slot-radius": "5px",
    "shadow": "0 18px 46px rgba(0, 0, 0, 0.72)",
    "font-sans": "\"Poppins\", \"Segoe UI\", system-ui, sans-serif",
    "font-mono": "\"Poppins\", \"Cascadia Code\", \"Consolas\", ui-monospace, monospace",
    "bg-overlay-opacity": "0.22",
    "tracery-opacity": "0.14",
    "ornaments": "on",
    "animations": "on",
    "btn-bg-image": "none",
    "slot-bg-image": "none",
    "panel-bg-image": "none",
    "bar-bg-image": "none",
    "screen-art-bar": "none",
    "screen-art-slots": "none",
    "screen-art-presets": "none",
    "screen-art-settings": "none",
    "screen-art-status": "none",
    "screen-art-hub": "none",
    "bg-size": "cover",
    "bg-position": "right 22%"
  };

  var ART_FOCAL_POSITIONS = {
    "assets/art-christ.jpg": "right 24%",
    "assets/art-augustine.jpg": "right 16%",
    "assets/art-aquinas.jpg": "right 18%",
    "assets/art-caecilia.jpg": "right 18%",
    "assets/art-mary.jpg": "right 30%",
    "assets/art-archangel.jpg": "right 24%",
    "assets/art-calvary.jpg": "right 36%",
    "assets/art-tracery.jpg": "center center"
  };

  function getArtFocalPosition(relPath, fallback) {
    var clean = sanitizeAssetPath(relPath);
    if (clean && Object.prototype.hasOwnProperty.call(ART_FOCAL_POSITIONS, clean)) {
      return ART_FOCAL_POSITIONS[clean];
    }
    return fallback || "right 22%";
  }

  var IMAGE_TOKEN_KEYS = {
    "btn-bg-image": true,
    "slot-bg-image": true,
    "panel-bg-image": true,
    "bar-bg-image": true,
    "screen-art-bar": true,
    "screen-art-slots": true,
    "screen-art-presets": true,
    "screen-art-settings": true,
    "screen-art-status": true,
    "screen-art-hub": true
  };

  function sanitizeThemeId(id) {
    if (typeof id !== "string") return null;
    var trimmed = id.trim();
    if (!ALLOWED_THEME_ID.test(trimmed)) return null;
    if (trimmed === "." || trimmed === ".." || trimmed.indexOf("..") !== -1) return null;
    return trimmed;
  }

  function sanitizeAssetPath(relPath) {
    if (typeof relPath !== "string") return null;
    var raw = relPath.trim();
    if (!raw || raw === "none") return null;
    if (raw.indexOf("\0") !== -1) return null;
    if (/^[a-zA-Z]+:/.test(raw)) return null;
    if (raw.charAt(0) === "/" || raw.charAt(0) === "\\") return null;
    if (raw.indexOf("\\\\") !== -1) return null;
    var normalized = raw.replace(/\\/g, "/");
    var segments = normalized.split("/");
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      if (!seg || seg === "." || seg === "..") return null;
      if (!/^[a-zA-Z0-9._ -]+$/.test(seg)) return null;
    }
    if (!ALLOWED_IMAGE_EXT.test(normalized)) return null;
    return normalized;
  }

  function sanitizeTokenValue(key, value) {
    if (typeof value !== "string") return null;
    var v = value.trim();
    if (!v || v.length > 260) return null;
    if (v.indexOf("\0") !== -1 || v.indexOf(";") !== -1 || v.indexOf("{") !== -1 || v.indexOf("}") !== -1) return null;
    if (IMAGE_TOKEN_KEYS[key]) {
      if (v === "none") return "none";
      return sanitizeAssetPath(v);
    }
    if (key === "ornaments" || key === "animations") {
      return (v === "off" || v === "false") ? "off" : "on";
    }
    if (/url\s*\(|expression\s*\(|@import|javascript:/i.test(v)) return null;
    return v;
  }

  // url() dentro de uma variável CSS é resolvida a partir do arquivo .css que USA a variável, não da página.
  // Com base relativa, base.css procurava as gravuras em client/shared/shared/. Por isso vira URL absoluta aqui.
  function resolveFromPage(baseUrl) {
    if (typeof document === "undefined" || typeof document.baseURI !== "string" || typeof URL !== "function") return baseUrl;
    try { return new URL(baseUrl, document.baseURI).href; } catch (_e) { return baseUrl; }
  }

  function buildAssetCssUrl(baseUrl, relPath) {
    var clean = sanitizeAssetPath(relPath);
    if (!clean) return "none";
    var cleanBase = resolveFromPage(String(baseUrl || "").replace(/\/+$/, ""));
    var encoded = clean.split("/").map(encodeURIComponent).join("/");
    return "url(\"" + cleanBase + "/" + encoded + "\")";
  }

  function mergeThemeTokens(theme, overrides) {
    var tokens = {};
    var k;
    for (k in DEFAULT_TOKENS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_TOKENS, k)) {
        tokens[k] = DEFAULT_TOKENS[k];
      }
    }
    var sources = [];
    if (theme && theme.tokens && typeof theme.tokens === "object") sources.push(theme.tokens);
    if (overrides && typeof overrides === "object") sources.push(overrides);

    for (var s = 0; s < sources.length; s++) {
      var src = sources[s];
      for (k in src) {
        if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_TOKENS, k)) continue;
        var clean = sanitizeTokenValue(k, src[k]);
        if (clean !== null) tokens[k] = clean;
      }
    }
    return tokens;
  }

  function applyThemeToDocument(theme, options) {
    if (typeof document === "undefined" || !document.documentElement) return;
    var opts = options || {};
    var tokens = mergeThemeTokens(theme, opts.overrides);
    var assetBaseUrl = opts.assetBaseUrl || "";
    var root = document.documentElement;

    for (var key in tokens) {
      if (!Object.prototype.hasOwnProperty.call(tokens, key)) continue;
      var val = tokens[key];
      if (IMAGE_TOKEN_KEYS[key]) {
        if (val && val !== "none") {
          root.style.setProperty("--ttm-" + key, buildAssetCssUrl(assetBaseUrl, val));
          root.style.setProperty("--ttm-" + key + "-pos", getArtFocalPosition(val, tokens["bg-position"]));
        } else {
          root.style.setProperty("--ttm-" + key, "none");
          root.style.setProperty("--ttm-" + key + "-pos", tokens["bg-position"] || "right 22%");
        }
      } else {
        root.style.setProperty("--ttm-" + key, val);
      }
    }

    var safeId = sanitizeThemeId(theme && theme.id) || DEFAULT_THEME_ID;
    root.setAttribute("data-ttm-theme", safeId);
    root.setAttribute("data-ttm-ornaments", tokens.ornaments === "off" ? "off" : "on");
    root.setAttribute("data-ttm-animations", tokens.animations === "off" ? "off" : "on");

    if (opts.cssHref) {
      var link = document.getElementById("ttm-theme-extra-css");
      if (!link) {
        link = document.createElement("link");
        link.id = "ttm-theme-extra-css";
        link.rel = "stylesheet";
        document.head.appendChild(link);
      }
      if (link.getAttribute("data-href") !== opts.cssHref) {
        link.setAttribute("data-href", opts.cssHref);
        link.href = opts.cssHref;
      }
    } else {
      var existing = document.getElementById("ttm-theme-extra-css");
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    }

    return tokens;
  }

  function spawnRipple(target, event) {
    if (typeof document === "undefined" || !target) return;
    if (document.documentElement.getAttribute("data-ttm-animations") === "off") return;
    var rect = target.getBoundingClientRect();
    var size = Math.max(rect.width, rect.height, 24);
    var r = document.createElement("span");
    r.className = "ttm-ripple";
    r.style.width = size + "px";
    r.style.height = size + "px";
    var cx = event ? (event.clientX - rect.left) : rect.width / 2;
    var cy = event ? (event.clientY - rect.top) : rect.height / 2;
    r.style.left = (cx - size / 2) + "px";
    r.style.top = (cy - size / 2) + "px";
    target.appendChild(r);
    setTimeout(function () {
      if (r && r.parentNode) r.parentNode.removeChild(r);
    }, 560);
  }

  return {
    DEFAULT_THEME_ID: DEFAULT_THEME_ID,
    DEFAULT_TOKENS: DEFAULT_TOKENS,
    ART_FOCAL_POSITIONS: ART_FOCAL_POSITIONS,
    getArtFocalPosition: getArtFocalPosition,
    sanitizeThemeId: sanitizeThemeId,
    sanitizeAssetPath: sanitizeAssetPath,
    sanitizeTokenValue: sanitizeTokenValue,
    buildAssetCssUrl: buildAssetCssUrl,
    mergeThemeTokens: mergeThemeTokens,
    applyThemeToDocument: applyThemeToDocument,
    spawnRipple: spawnRipple
  };
});
