(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.AquinasCurveEngine = api;
  }
  if (typeof window !== "undefined") {
    window.AquinasCurveEngine = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var TICKS_PER_SEC = 254016000000;
  var MAX_MULTIPOINT_ANCHORS = 16;
  var MAX_BAKED_KEYS_PER_SPAN = 600;
  var ALLOWED_DENSITIES = {
    "1frame": true,
    "2frames": true,
    "adaptive": true
  };
  var ALLOWED_APPLY_MODES = {
    "smart_bake": true,
    "native_bezier": true,
    "native_hold": true,
    "native_ease_in": true,
    "native_ease_out": true,
    "native_exact": true
  };
  var ALLOWED_DIRECTIONS = {
    "in": true,
    "out": true,
    "inOut": true
  };
  var ALLOWED_CURVE_TYPES = {
    "linear": true,
    "bezier": true,
    "multipoint": true,
    "back": true,
    "bounce": true,
    "elastic": true
  };

  function isFiniteNum(v) {
    return typeof v === "number" && isFinite(v) && !isNaN(v);
  }

  function clamp(v, minV, maxV) {
    if (v < minV) return minV;
    if (v > maxV) return maxV;
    return v;
  }

  function roundTo(v, digits) {
    var f = Math.pow(10, digits || 4);
    return Math.round(v * f) / f;
  }

  function hasProtoKey(obj) {
    return (
      Object.prototype.hasOwnProperty.call(obj, "__proto__") ||
      Object.prototype.hasOwnProperty.call(obj, "constructor") ||
      Object.prototype.hasOwnProperty.call(obj, "prototype")
    );
  }

  function defaultMultipoint() {
    return [
      { x: 0, y: 0, inX: 0, inY: 0, outX: 0.16, outY: 0 },
      { x: 0.5, y: 1.0, inX: 0.34, inY: 1.0, outX: 0.66, outY: 1.0 },
      { x: 1, y: 1, inX: 0.84, inY: 1, outX: 1, outY: 1 }
    ];
  }

  function validateCurve(curve) {
    if (!curve || typeof curve !== "object" || Array.isArray(curve)) {
      return { ok: false, error: "Curva deve ser um objeto válido." };
    }
    if (hasProtoKey(curve)) {
      return { ok: false, error: "Chaves reservadas não são permitidas na curva." };
    }
    var type = typeof curve.type === "string" ? curve.type.trim() : "";
    if (!ALLOWED_CURVE_TYPES[type]) {
      return { ok: false, error: "Tipo de curva inválido: " + String(type) };
    }

    if (type === "linear") {
      return { ok: true, value: { type: "linear" } };
    }

    if (type === "bezier") {
      if (!isFiniteNum(curve.x1) || !isFiniteNum(curve.y1) || !isFiniteNum(curve.x2) || !isFiniteNum(curve.y2)) {
        return { ok: false, error: "Curva Bézier requer x1, y1, x2 e y2 numéricos finitos." };
      }
      return {
        ok: true,
        value: {
          type: "bezier",
          x1: roundTo(clamp(curve.x1, 0, 1), 4),
          y1: roundTo(clamp(curve.y1, -2, 3), 4),
          x2: roundTo(clamp(curve.x2, 0, 1), 4),
          y2: roundTo(clamp(curve.y2, -2, 3), 4)
        }
      };
    }

    if (type === "multipoint") {
      if (!Array.isArray(curve.points) || curve.points.length < 3 || curve.points.length > MAX_MULTIPOINT_ANCHORS) {
        return { ok: false, error: "Curva Multi-Ponto requer entre 3 e " + MAX_MULTIPOINT_ANCHORS + " pontos." };
      }
      var pts = [];
      for (var i = 0; i < curve.points.length; i++) {
        var p = curve.points[i];
        if (!p || typeof p !== "object" || Array.isArray(p) || hasProtoKey(p)) {
          return { ok: false, error: "Ponto inválido no índice " + i + "." };
        }
        if (!isFiniteNum(p.x) || !isFiniteNum(p.y)) {
          return { ok: false, error: "Ponto " + i + " requer coordenadas x e y finitas." };
        }
        var px = roundTo(clamp(p.x, 0, 1), 4);
        var py = roundTo(clamp(p.y, -2, 3), 4);
        var inX = isFiniteNum(p.inX) ? roundTo(clamp(p.inX, 0, 1), 4) : px;
        var inY = isFiniteNum(p.inY) ? roundTo(clamp(p.inY, -2, 3), 4) : py;
        var outX = isFiniteNum(p.outX) ? roundTo(clamp(p.outX, 0, 1), 4) : px;
        var outY = isFiniteNum(p.outY) ? roundTo(clamp(p.outY, -2, 3), 4) : py;
        pts.push({ x: px, y: py, inX: inX, inY: inY, outX: outX, outY: outY });
      }
      pts.sort(function (a, b) { return a.x - b.x; });
      // Enforce endpoints (0, 0) and (1, 1)
      pts[0].x = 0;
      pts[0].y = 0;
      pts[0].inX = 0;
      pts[0].inY = 0;
      var last = pts.length - 1;
      pts[last].x = 1;
      pts[last].y = 1;
      pts[last].outX = 1;
      pts[last].outY = 1;
      // Guarantee strictly increasing x with tiny min gap and handles within segment
      for (var j = 1; j < pts.length; j++) {
        if (pts[j].x <= pts[j - 1].x) {
          pts[j].x = roundTo(clamp(pts[j - 1].x + 0.01, 0, 1), 4);
        }
      }
      for (var k = last - 1; k >= 0; k--) {
        if (pts[k].x >= pts[k + 1].x) {
          pts[k].x = roundTo(clamp(pts[k + 1].x - 0.01, 0, 1), 4);
        }
      }
      for (var s = 0; s < pts.length - 1; s++) {
        var segL = pts[s].x;
        var segR = pts[s + 1].x;
        pts[s].outX = roundTo(clamp(pts[s].outX, segL, segR), 4);
        pts[s + 1].inX = roundTo(clamp(pts[s + 1].inX, segL, segR), 4);
      }
      return { ok: true, value: { type: "multipoint", points: pts } };
    }

    var direction = typeof curve.direction === "string" ? curve.direction : "out";
    if (!ALLOWED_DIRECTIONS[direction]) {
      return { ok: false, error: "Direção inválida (use in, out ou inOut)." };
    }

    if (type === "back") {
      if (curve.overshoot !== undefined && !isFiniteNum(curve.overshoot)) {
        return { ok: false, error: "Overshoot deve ser numérico finito." };
      }
      var overshoot = curve.overshoot !== undefined ? curve.overshoot : 1.70158;
      return {
        ok: true,
        value: {
          type: "back",
          direction: direction,
          overshoot: roundTo(clamp(overshoot, 0.1, 6.0), 4)
        }
      };
    }

    if (type === "bounce") {
      if (curve.bounces !== undefined && !isFiniteNum(curve.bounces)) {
        return { ok: false, error: "Número de quiques deve ser numérico finito." };
      }
      if (curve.decay !== undefined && !isFiniteNum(curve.decay)) {
        return { ok: false, error: "Decaimento deve ser numérico finito." };
      }
      var bounces = curve.bounces !== undefined ? Math.round(curve.bounces) : 3;
      var decay = curve.decay !== undefined ? curve.decay : 0.45;
      return {
        ok: true,
        value: {
          type: "bounce",
          direction: direction,
          bounces: clamp(bounces, 1, 8),
          decay: roundTo(clamp(decay, 0.1, 0.9), 4)
        }
      };
    }

    if (type === "elastic") {
      if (curve.amplitude !== undefined && !isFiniteNum(curve.amplitude)) {
        return { ok: false, error: "Amplitude deve ser numérica finita." };
      }
      if (curve.period !== undefined && !isFiniteNum(curve.period)) {
        return { ok: false, error: "Período deve ser numérico finito." };
      }
      var amplitude = curve.amplitude !== undefined ? curve.amplitude : 1.0;
      var period = curve.period !== undefined ? curve.period : 0.3;
      return {
        ok: true,
        value: {
          type: "elastic",
          direction: direction,
          amplitude: roundTo(clamp(amplitude, 0, 3.0), 4),
          period: roundTo(clamp(period, 0.05, 1.5), 4)
        }
      };
    }

    return { ok: false, error: "Tipo de curva não suportado." };
  }

  // ---- Cubic Bézier solver (Newton-Raphson + bisection fallback) ----
  function bezierCoord(u, p1, p2) {
    var inv = 1 - u;
    return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
  }

  function bezierDeriv(u, p1, p2) {
    var inv = 1 - u;
    return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
  }

  function solveCubicBezier(x, x1, y1, x2, y2) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var cx1 = clamp(x1, 0, 1);
    var cx2 = clamp(x2, 0, 1);
    if (cx1 === y1 && cx2 === y2) return x;

    var u = x;
    var eps = 1e-7;
    // Newton-Raphson (8 iterations)
    for (var i = 0; i < 8; i++) {
      var err = bezierCoord(u, cx1, cx2) - x;
      if (Math.abs(err) < eps) {
        return bezierCoord(u, y1, y2);
      }
      var d = bezierDeriv(u, cx1, cx2);
      if (Math.abs(d) < 1e-6) break;
      u = u - err / d;
      if (u < 0 || u > 1) break;
    }

    // Bisection fallback for guaranteed convergence
    var lo = 0;
    var hi = 1;
    u = x;
    for (var j = 0; j < 28; j++) {
      var val = bezierCoord(u, cx1, cx2);
      if (Math.abs(val - x) < eps) break;
      if (val < x) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
    return bezierCoord(u, y1, y2);
  }

  // ---- Mathematical physics curves ----
  function evalBackOut(t, s) {
    var c3 = s + 1;
    var tm = t - 1;
    return 1 + c3 * tm * tm * tm + s * tm * tm;
  }

  function evalBackIn(t, s) {
    var c3 = s + 1;
    return c3 * t * t * t - s * t * t;
  }

  function evalBack(t, dir, overshoot) {
    var s = isFiniteNum(overshoot) ? overshoot : 1.70158;
    if (dir === "in") return evalBackIn(t, s);
    if (dir === "inOut") {
      var s2 = s * 1.525;
      if (t < 0.5) {
        var u = 2 * t;
        return 0.5 * (u * u * ((s2 + 1) * u - s2));
      }
      var v = 2 * t - 2;
      return 0.5 * (v * v * ((s2 + 1) * v + s2) + 2);
    }
    return evalBackOut(t, s);
  }

  function evalBounceOut(t, bounces, decay) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    var n = clamp(Math.round(isFiniteNum(bounces) ? bounces : 3), 1, 8);
    var d = clamp(isFiniteNum(decay) ? decay : 0.45, 0.1, 0.9);

    // Classic Penner proportions when default parameters are used
    if (n === 3 && Math.abs(d - 0.45) < 0.001) {
      var n1 = 7.5625;
      var d1 = 2.75;
      if (t < 1 / d1) {
        return n1 * t * t;
      } else if (t < 2 / d1) {
        var t1 = t - 1.5 / d1;
        return n1 * t1 * t1 + 0.75;
      } else if (t < 2.5 / d1) {
        var t2 = t - 2.25 / d1;
        return n1 * t2 * t2 + 0.9375;
      } else {
        var t3 = t - 2.625 / d1;
        return n1 * t3 * t3 + 0.984375;
      }
    }

    // Generalized parametric bounce (exact continuous contact points & endpoint 1 -> 1)
    var sqrtD = Math.sqrt(d);
    var widths = [1];
    var totalW = 1;
    for (var i = 1; i <= n; i++) {
      var w = 2 * Math.pow(sqrtD, i);
      widths.push(w);
      totalW += w;
    }
    var cur = 0;
    for (var seg = 0; seg <= n; seg++) {
      var segW = widths[seg] / totalW;
      if (t <= cur + segW || seg === n) {
        if (seg === 0) {
          var u0 = t / segW;
          return u0 * u0;
        }
        var mid = cur + segW * 0.5;
        var half = segW * 0.5;
        var norm = (t - mid) / half; // -1..1
        var height = Math.pow(d, seg);
        return 1 - height * (1 - norm * norm);
      }
      cur += segW;
    }
    return 1;
  }

  function evalBounce(t, dir, bounces, decay) {
    if (dir === "in") return 1 - evalBounceOut(1 - t, bounces, decay);
    if (dir === "inOut") {
      if (t < 0.5) return 0.5 * (1 - evalBounceOut(1 - 2 * t, bounces, decay));
      return 0.5 * (1 + evalBounceOut(2 * t - 1, bounces, decay));
    }
    return evalBounceOut(t, bounces, decay);
  }

  function evalElasticOut(t, amplitude, period) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    var a = clamp(isFiniteNum(amplitude) ? amplitude : 1.0, 0, 3.0);
    var p = clamp(isFiniteNum(period) ? period : 0.3, 0.05, 1.5);
    if (a < 1) {
      var base = 1 - Math.pow(2, -10 * t);
      var osc1 = Math.pow(2, -10 * t) * Math.sin(((t - p / 4) * (2 * Math.PI)) / p) + 1;
      return base + a * (osc1 - base);
    }
    var s = (p / (2 * Math.PI)) * Math.asin(1 / a);
    return a * Math.pow(2, -10 * t) * Math.sin(((t - s) * (2 * Math.PI)) / p) + 1;
  }

  function evalElasticIn(t, amplitude, period) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    var a = clamp(isFiniteNum(amplitude) ? amplitude : 1.0, 0, 3.0);
    var p = clamp(isFiniteNum(period) ? period : 0.3, 0.05, 1.5);
    if (a < 1) {
      var base = Math.pow(2, 10 * (t - 1));
      var osc1 = -(Math.pow(2, 10 * (t - 1)) * Math.sin(((t - 1 - p / 4) * (2 * Math.PI)) / p));
      return base + a * (osc1 - base);
    }
    var s = (p / (2 * Math.PI)) * Math.asin(1 / a);
    return -(a * Math.pow(2, 10 * (t - 1)) * Math.sin(((t - 1 - s) * (2 * Math.PI)) / p));
  }

  function evalElastic(t, dir, amplitude, period) {
    if (dir === "in") return evalElasticIn(t, amplitude, period);
    if (dir === "inOut") {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      var a = clamp(isFiniteNum(amplitude) ? amplitude : 1.0, 0, 3.0);
      var p = clamp(isFiniteNum(period) ? period : 0.3, 0.05, 1.5) * 1.5;
      var u = t * 2 - 1;
      if (a < 1) {
        if (u < 0) {
          var baseL = 0.5 * Math.pow(2, 10 * u);
          var oscL = -0.5 * (Math.pow(2, 10 * u) * Math.sin(((u - p / 4) * (2 * Math.PI)) / p));
          return baseL + a * (oscL - baseL);
        }
        var baseR = 1 - 0.5 * Math.pow(2, -10 * u);
        var oscR = 0.5 * (Math.pow(2, -10 * u) * Math.sin(((u - p / 4) * (2 * Math.PI)) / p)) + 1;
        return baseR + a * (oscR - baseR);
      }
      var s = (p / (2 * Math.PI)) * Math.asin(1 / a);
      if (u < 0) {
        return -0.5 * (a * Math.pow(2, 10 * u) * Math.sin(((u - s) * (2 * Math.PI)) / p));
      }
      return a * Math.pow(2, -10 * u) * Math.sin(((u - s) * (2 * Math.PI)) / p) * 0.5 + 1;
    }
    return evalElasticOut(t, amplitude, period);
  }

  function evalMultipoint(points, t) {
    if (!Array.isArray(points) || points.length < 2) return t;
    for (var i = 0; i < points.length - 1; i++) {
      var p0 = points[i];
      var p1 = points[i + 1];
      if (t >= p0.x && t <= p1.x) {
        var dx = p1.x - p0.x;
        if (dx <= 1e-8) return p1.y;
        var localT = (t - p0.x) / dx;
        var lx1 = clamp((p0.outX - p0.x) / dx, 0, 1);
        var lx2 = clamp((p1.inX - p0.x) / dx, 0, 1);
        var dy = p1.y - p0.y;
        if (Math.abs(dy) <= 1e-8) {
          // Flat value segment — still evaluate y handles directly in absolute coordinates
          var u = localT;
          var eps = 1e-7;
          for (var it = 0; it < 8; it++) {
            var err = bezierCoord(u, lx1, lx2) - localT;
            if (Math.abs(err) < eps) break;
            var der = bezierDeriv(u, lx1, lx2);
            if (Math.abs(der) < 1e-6) break;
            u -= err / der;
            if (u < 0 || u > 1) break;
          }
          if (u < 0 || u > 1 || isNaN(u)) {
            var lo = 0, hi = 1;
            u = localT;
            for (var bi = 0; bi < 24; bi++) {
              var v = bezierCoord(u, lx1, lx2);
              if (Math.abs(v - localT) < eps) break;
              if (v < localT) lo = u;
              else hi = u;
              u = (lo + hi) * 0.5;
            }
          }
          var inv = 1 - u;
          return inv * inv * inv * p0.y +
            3 * inv * inv * u * p0.outY +
            3 * inv * u * u * p1.inY +
            u * u * u * p1.y;
        }
        var ly1 = (p0.outY - p0.y) / dy;
        var ly2 = (p1.inY - p0.y) / dy;
        var localY = solveCubicBezier(localT, lx1, ly1, lx2, ly2);
        return p0.y + localY * dy;
      }
    }
    return t;
  }

  function evaluateCurve(curve, t) {
    if (!isFiniteNum(t) || t <= 0) return 0;
    if (t >= 1) return 1;
    if (!curve || typeof curve !== "object") return t;
    var type = curve.type;
    if (type === "linear") return t;
    if (type === "bezier") {
      return solveCubicBezier(t, curve.x1, curve.y1, curve.x2, curve.y2);
    }
    if (type === "multipoint") {
      return evalMultipoint(curve.points, t);
    }
    if (type === "back") {
      return evalBack(t, curve.direction || "out", curve.overshoot);
    }
    if (type === "bounce") {
      return evalBounce(t, curve.direction || "out", curve.bounces, curve.decay);
    }
    if (type === "elastic") {
      return evalElastic(t, curve.direction || "out", curve.amplitude, curve.period);
    }
    return t;
  }

  // ---- Sampling & Speed Graph ----
  function sampleCurve(curve, steps) {
    var n = clamp(Math.round(isFiniteNum(steps) ? steps : 64), 4, 512);
    var out = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n;
      out.push({ t: t, y: evaluateCurve(curve, t) });
    }
    return out;
  }

  function sampleSpeedCurve(curve, steps) {
    var n = clamp(Math.round(isFiniteNum(steps) ? steps : 64), 4, 512);
    var h = 1 / (n * 4);
    var raw = [];
    var maxAbs = 0;
    for (var i = 0; i <= n; i++) {
      var t = i / n;
      var tL = Math.max(0, t - h);
      var tR = Math.min(1, t + h);
      var dt = tR - tL;
      var vel = dt > 0 ? (evaluateCurve(curve, tR) - evaluateCurve(curve, tL)) / dt : 0;
      var spd = Math.abs(vel);
      if (spd > maxAbs) maxAbs = spd;
      raw.push({ t: t, signedVelocity: vel, speed: spd });
    }
    return {
      samples: raw,
      maxSpeed: maxAbs > 0 ? maxAbs : 1
    };
  }

  // Converts After Effects-style Speed Graph handles (influence 0.01..1, slope >= 0) to cubic Bézier
  function speedHandlesToBezier(outInfluence, outSlope, inInfluence, inSlope) {
    var x1 = clamp(isFiniteNum(outInfluence) ? outInfluence : 0.33, 0.01, 1);
    var sOut = clamp(isFiniteNum(outSlope) ? outSlope : 0, -6, 12);
    var inInf = clamp(isFiniteNum(inInfluence) ? inInfluence : 0.33, 0.01, 1);
    var sIn = clamp(isFiniteNum(inSlope) ? inSlope : 0, -6, 12);
    var x2 = clamp(1 - inInf, 0, 0.99);
    var y1 = clamp(sOut * x1, -2, 3);
    var y2 = clamp(1 - sIn * inInf, -2, 3);
    return {
      type: "bezier",
      x1: roundTo(x1, 4),
      y1: roundTo(y1, 4),
      x2: roundTo(x2, 4),
      y2: roundTo(y2, 4)
    };
  }

  function bezierToSpeedHandles(x1, y1, x2, y2) {
    var cx1 = clamp(isFiniteNum(x1) ? x1 : 0.33, 0.001, 1);
    var cx2 = clamp(isFiniteNum(x2) ? x2 : 0.67, 0, 0.999);
    var inInf = Math.max(0.001, 1 - cx2);
    return {
      outInfluence: roundTo(cx1, 4),
      outSlope: roundTo((isFiniteNum(y1) ? y1 : 0) / cx1, 4),
      inInfluence: roundTo(inInf, 4),
      inSlope: roundTo((1 - (isFiniteNum(y2) ? y2 : 1)) / inInf, 4)
    };
  }

  // ---- Value Interpolation (1D scalar or N-D array) ----
  function interpolateValue(startVal, endVal, progress) {
    if (Array.isArray(startVal) && Array.isArray(endVal)) {
      var len = Math.min(startVal.length, endVal.length);
      var out = [];
      for (var i = 0; i < len; i++) {
        var sv = Number(startVal[i]);
        var ev = Number(endVal[i]);
        out.push(roundTo(sv + (ev - sv) * progress, 5));
      }
      return out;
    }
    var s = Number(startVal);
    var e = Number(endVal);
    return roundTo(s + (e - s) * progress, 5);
  }

  function cloneValue(val) {
    if (Array.isArray(val)) {
      var arr = [];
      for (var i = 0; i < val.length; i++) arr.push(Number(val[i]));
      return arr;
    }
    return Number(val);
  }

  function isValidPropValue(val) {
    if (isFiniteNum(val)) return true;
    if (Array.isArray(val) && val.length > 0 && val.length <= 4) {
      for (var i = 0; i < val.length; i++) {
        if (!isFiniteNum(val[i])) return false;
      }
      return true;
    }
    return false;
  }

  // Douglas-Peucker perpendicular error simplification for adaptive baking
  function douglasPeuckerIndices(pts, tolerance) {
    var n = pts.length;
    if (n <= 2) {
      return n === 2 ? [0, 1] : [0];
    }
    var keep = new Array(n);
    for (var i = 0; i < n; i++) keep[i] = false;
    keep[0] = true;
    keep[n - 1] = true;

    // Always preserve strict local extrema so Bounce / Elastic / Back peaks never get flattened
    for (var ex = 1; ex < n - 1; ex++) {
      var dyPrev = pts[ex].y - pts[ex - 1].y;
      var dyNext = pts[ex + 1].y - pts[ex].y;
      if ((dyPrev > 1e-6 && dyNext < -1e-6) || (dyPrev < -1e-6 && dyNext > 1e-6)) {
        keep[ex] = true;
      }
    }

    // Iterative stack over intervals bounded by currently kept points
    var stack = [];
    var prevKeep = 0;
    for (var idx = 1; idx < n; idx++) {
      if (keep[idx]) {
        if (idx - prevKeep > 1) {
          stack.push([prevKeep, idx]);
        }
        prevKeep = idx;
      }
    }

    while (stack.length > 0) {
      var seg = stack.pop();
      var a = seg[0];
      var b = seg[1];
      var pa = pts[a];
      var pb = pts[b];
      var dx = pb.t - pa.t;
      var dy = pb.y - pa.y;
      var denom = Math.sqrt(dx * dx + dy * dy);
      var maxDist = -1;
      var maxIdx = -1;
      for (var k = a + 1; k < b; k++) {
        var pk = pts[k];
        var dist = denom > 1e-12
          ? Math.abs(dy * pk.t - dx * pk.y + pb.t * pa.y - pb.y * pa.t) / denom
          : Math.abs(pk.y - pa.y);
        if (dist > maxDist) {
          maxDist = dist;
          maxIdx = k;
        }
      }
      if (maxDist > tolerance && maxIdx !== -1) {
        keep[maxIdx] = true;
        if (maxIdx - a > 1) stack.push([a, maxIdx]);
        if (b - maxIdx > 1) stack.push([maxIdx, b]);
      }
    }

    var indices = [];
    for (var m = 0; m < n; m++) {
      if (keep[m]) indices.push(m);
    }
    return indices;
  }

  /**
   * Bakes a mathematical curve over a single span into frame-aligned keyframes.
   */
  function bakeSpanKeyframes(span, curve, options) {
    if (!span || typeof span !== "object") {
      return { ok: false, error: "Trecho (span) inválido." };
    }
    var startSec = Number(span.startSec);
    var endSec = Number(span.endSec);
    if (!isFiniteNum(startSec) || !isFiniteNum(endSec)) {
      return { ok: false, error: "Timestamps do trecho devem ser finitos." };
    }
    if (endSec <= startSec) {
      return { ok: false, error: "O keyframe final precisa estar depois do inicial." };
    }
    if (!isValidPropValue(span.startValue) || !isValidPropValue(span.endValue)) {
      return { ok: false, error: "Valores do trecho devem ser números ou vetores numéricos." };
    }
    if (Array.isArray(span.startValue) !== Array.isArray(span.endValue)) {
      return { ok: false, error: "Dimensões incompatíveis entre valor inicial e final." };
    }
    if (Array.isArray(span.startValue) && span.startValue.length !== span.endValue.length) {
      return { ok: false, error: "Vetores inicial e final possuem tamanhos diferentes." };
    }

    var curveCheck = validateCurve(curve);
    if (!curveCheck.ok) return curveCheck;
    var cleanCurve = curveCheck.value;

    var opts = options || {};
    var fps = isFiniteNum(opts.fps) && opts.fps > 0 ? clamp(opts.fps, 1, 240) : 30;
    var frameTicks = (isFiniteNum(opts.timebaseTicks) && opts.timebaseTicks > 0)
      ? Math.round(opts.timebaseTicks)
      : Math.round(TICKS_PER_SEC / fps);
    var frameDurSec = frameTicks / TICKS_PER_SEC;
    var density = ALLOWED_DENSITIES[opts.density] ? opts.density : "1frame";
    var maxKeys = (isFiniteNum(opts.maxKeys) && opts.maxKeys >= 4)
      ? Math.min(Math.round(opts.maxKeys), MAX_BAKED_KEYS_PER_SPAN)
      : MAX_BAKED_KEYS_PER_SPAN;
    var adaptiveTol = (isFiniteNum(opts.adaptiveTolerance) && opts.adaptiveTolerance > 0)
      ? clamp(opts.adaptiveTolerance, 0.0005, 0.05)
      : 0.002;

    var rawSpanDur = endSec - startSec;
    var startTicksStr = (span.startTicks !== undefined && String(span.startTicks).trim() !== "" && /^\d+$/.test(String(span.startTicks).trim()))
      ? String(span.startTicks).trim()
      : String(Math.round(startSec * TICKS_PER_SEC));
    var endTicksStr = (span.endTicks !== undefined && String(span.endTicks).trim() !== "" && /^\d+$/.test(String(span.endTicks).trim()))
      ? String(span.endTicks).trim()
      : String(Math.round(endSec * TICKS_PER_SEC));

    // Exact anchor endpoint preservation (prevents duplicate phantom keys when Premiere keys sit on sub-frame ticks)
    var exactStartKey = {
      timeSec: startSec,
      ticks: startTicksStr,
      value: cloneValue(span.startValue),
      progress: 0,
      isAnchor: true
    };
    var exactEndKey = {
      timeSec: endSec,
      ticks: endTicksStr,
      value: cloneValue(span.endValue),
      progress: 1,
      isAnchor: true
    };

    var epsSec = frameDurSec * 0.45;
    if (rawSpanDur < frameDurSec * 0.5) {
      return { ok: false, error: "Trecho curto demais (menos de 1 frame)." };
    }

    var interiorMinSec = startSec + epsSec;
    var interiorMaxSec = endSec - epsSec;
    var firstInteriorBucket = Math.ceil((interiorMinSec * TICKS_PER_SEC) / frameTicks);
    var lastInteriorBucket = Math.floor((interiorMaxSec * TICKS_PER_SEC) / frameTicks);
    var totalFrames = Math.max(1, Math.round(rawSpanDur / frameDurSec));

    // Linear curve or spans without room for interior frames always keep the exact 2 anchor keyframes
    if (cleanCurve.type === "linear" || firstInteriorBucket > lastInteriorBucket) {
      return {
        ok: true,
        warning: (cleanCurve.type !== "linear" && firstInteriorBucket > lastInteriorBucket)
          ? "Trecho curto: mantidos os 2 keyframes âncora originais."
          : null,
        curve: cleanCurve,
        density: density,
        strideFrames: 1,
        keys: [exactStartKey, exactEndKey]
      };
    }

    var warning = null;
    var interiorBuckets = [];
    var stride = 1;
    var interiorRange = lastInteriorBucket - firstInteriorBucket + 1;
    var maxInteriorKeys = Math.max(2, maxKeys - 2);

    if (density === "adaptive") {
      // Sample dense interior grid + exact anchors, run Douglas-Peucker keeping peaks
      var sampleStride = interiorRange > 1800 ? Math.ceil(interiorRange / 1800) : 1;
      var densePts = [{ bucket: null, timeSec: startSec, t: 0, y: 0, isAnchor: true }];
      for (var fb = firstInteriorBucket; fb <= lastInteriorBucket; fb += sampleStride) {
        var fSec = (fb * frameTicks) / TICKS_PER_SEC;
        var frac = clamp((fSec - startSec) / rawSpanDur, 0, 1);
        densePts.push({ bucket: fb, timeSec: fSec, t: frac, y: evaluateCurve(cleanCurve, frac), isAnchor: false });
      }
      densePts.push({ bucket: null, timeSec: endSec, t: 1, y: 1, isAnchor: true });

      var keptIdx = douglasPeuckerIndices(densePts, adaptiveTol);
      var curTol = adaptiveTol;
      var guard = 0;
      while (keptIdx.length > maxKeys && guard < 8) {
        curTol *= 1.8;
        keptIdx = douglasPeuckerIndices(densePts, curTol);
        guard++;
      }
      if (keptIdx.length > maxKeys) {
        warning = "Trecho longo: densidade adaptativa ajustada para caber em " + maxKeys + " keyframes.";
        var step = (keptIdx.length - 1) / (maxKeys - 1);
        for (var ti = 1; ti < maxKeys - 1; ti++) {
          var chosenPt = densePts[keptIdx[Math.round(ti * step)]];
          if (chosenPt && chosenPt.bucket !== null) interiorBuckets.push(chosenPt.bucket);
        }
      } else {
        for (var ki = 0; ki < keptIdx.length; ki++) {
          var ptKeep = densePts[keptIdx[ki]];
          if (ptKeep && !ptKeep.isAnchor && ptKeep.bucket !== null) {
            interiorBuckets.push(ptKeep.bucket);
          }
        }
      }
    } else {
      stride = density === "2frames" ? 2 : 1;
      var expectedInterior = Math.floor((interiorRange - 1) / stride) + 1;
      if (expectedInterior > maxInteriorKeys) {
        stride = Math.ceil(interiorRange / maxInteriorKeys);
        warning = "Trecho muito longo (" + totalFrames + "f): espaçamento ajustado para " + stride + " frame(s) (limite " + maxKeys + ").";
      }
      // Align 2-frame stride relative to start anchor so a 60f span yields clean frames 0, 2, 4, ..., 58, 60 (31 keys)
      var startFrameApprox = Math.round((startSec * TICKS_PER_SEC) / frameTicks);
      var firstStrideBucket = stride > 1
        ? (startFrameApprox + stride)
        : firstInteriorBucket;
      while (firstStrideBucket < firstInteriorBucket) firstStrideBucket += stride;
      for (var b = firstStrideBucket; b <= lastInteriorBucket; b += stride) {
        interiorBuckets.push(b);
      }
    }

    // Build final keys: exact start anchor + deduplicated strict interior keys + exact end anchor
    var keys = [exactStartKey];
    var seen = {};
    for (var s = 0; s < interiorBuckets.length; s++) {
      var bk = interiorBuckets[s];
      var bkStr = String(bk);
      if (seen[bkStr]) continue;
      seen[bkStr] = true;
      var ticksNum = bk * frameTicks;
      var kSec = ticksNum / TICKS_PER_SEC;
      if (kSec <= interiorMinSec || kSec >= interiorMaxSec) continue;
      var tNorm = clamp((kSec - startSec) / rawSpanDur, 0, 1);
      var prog = evaluateCurve(cleanCurve, tNorm);
      keys.push({
        timeSec: kSec,
        ticks: String(ticksNum),
        value: interpolateValue(span.startValue, span.endValue, prog),
        progress: roundTo(prog, 5),
        isAnchor: false
      });
    }
    keys.push(exactEndKey);

    return {
      ok: true,
      warning: warning,
      curve: cleanCurve,
      density: density,
      strideFrames: stride,
      keys: keys
    };
  }

  function buildCurveSvgPath(curve, width, height, pad) {
    var w = isFiniteNum(width) ? width : 64;
    var h = isFiniteNum(height) ? height : 40;
    var p = isFiniteNum(pad) ? pad : 6;
    var samples = sampleCurve(curve, 40);
    var minY = 0;
    var maxY = 1;
    for (var i = 0; i < samples.length; i++) {
      if (samples[i].y < minY) minY = samples[i].y;
      if (samples[i].y > maxY) maxY = samples[i].y;
    }
    var rangeY = maxY - minY;
    if (rangeY < 0.01) rangeY = 1;
    var innerW = Math.max(4, w - p * 2);
    var innerH = Math.max(4, h - p * 2);
    var parts = [];
    for (var j = 0; j < samples.length; j++) {
      var x = p + samples[j].t * innerW;
      var y = p + (1 - (samples[j].y - minY) / rangeY) * innerH;
      parts.push((j === 0 ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1));
    }
    return parts.join(" ");
  }

  // ---- 18 Curated Built-in Presets (PT-BR) ----
  var BUILTIN_PRESETS = [
    { id: "linear", name: "Linear", category: "Essenciais", defaultFavorite: false, curve: { type: "linear" } },
    { id: "ease-in-out", name: "Ease In Out", category: "Essenciais", defaultFavorite: true, curve: { type: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 } },
    { id: "ease-in", name: "Ease In", category: "Essenciais", defaultFavorite: false, curve: { type: "bezier", x1: 0.42, y1: 0, x2: 1, y2: 1 } },
    { id: "ease-out", name: "Ease Out", category: "Essenciais", defaultFavorite: false, curve: { type: "bezier", x1: 0, y1: 0, x2: 0.58, y2: 1 } },
    { id: "expo-in-out", name: "Expo In Out", category: "Essenciais", defaultFavorite: true, curve: { type: "bezier", x1: 0.87, y1: 0, x2: 0.13, y2: 1 } },
    { id: "snap-out", name: "Snap Out", category: "Essenciais", defaultFavorite: true, curve: { type: "bezier", x1: 0.16, y1: 1, x2: 0.3, y2: 1 } },
    { id: "quart-out", name: "Quart Out", category: "Essenciais", defaultFavorite: false, curve: { type: "bezier", x1: 0.25, y1: 1, x2: 0.5, y2: 1 } },
    { id: "cubic-in", name: "Cubic In", category: "Essenciais", defaultFavorite: false, curve: { type: "bezier", x1: 0.32, y1: 0, x2: 0.67, y2: 0 } },
    { id: "circ-in-out", name: "Circ In Out", category: "Essenciais", defaultFavorite: false, curve: { type: "bezier", x1: 0.85, y1: 0, x2: 0.15, y2: 1 } },
    { id: "back-out", name: "Back Out", category: "Físicas", defaultFavorite: true, curve: { type: "back", direction: "out", overshoot: 1.70158 } },
    { id: "back-in-out", name: "Back In Out", category: "Físicas", defaultFavorite: false, curve: { type: "back", direction: "inOut", overshoot: 1.70158 } },
    { id: "bounce-out", name: "Bounce Out", category: "Físicas", defaultFavorite: true, curve: { type: "bounce", direction: "out", bounces: 3, decay: 0.45 } },
    { id: "bounce-strong", name: "Bounce Forte", category: "Físicas", defaultFavorite: false, curve: { type: "bounce", direction: "out", bounces: 4, decay: 0.55 } },
    { id: "elastic-out", name: "Elastic Out", category: "Físicas", defaultFavorite: true, curve: { type: "elastic", direction: "out", amplitude: 1.0, period: 0.3 } },
    { id: "elastic-soft", name: "Elastic Suave", category: "Físicas", defaultFavorite: false, curve: { type: "elastic", direction: "out", amplitude: 1.0, period: 0.5 } },
    {
      id: "multi-pulse",
      name: "Pulso Suave",
      category: "Multi-Ponto",
      defaultFavorite: false,
      curve: {
        type: "multipoint",
        points: [
          { x: 0, y: 0, inX: 0, inY: 0, outX: 0.12, outY: 0 },
          { x: 0.35, y: 1.18, inX: 0.24, inY: 1.18, outX: 0.45, outY: 1.18 },
          { x: 0.68, y: 0.92, inX: 0.58, inY: 0.92, outX: 0.78, outY: 0.92 },
          { x: 1, y: 1, inX: 0.88, inY: 1, outX: 1, outY: 1 }
        ]
      }
    },
    {
      id: "multi-hold-mid",
      name: "Pausa no Meio",
      category: "Multi-Ponto",
      defaultFavorite: false,
      curve: {
        type: "multipoint",
        points: [
          { x: 0, y: 0, inX: 0, inY: 0, outX: 0.15, outY: 0 },
          { x: 0.35, y: 0.5, inX: 0.22, inY: 0.5, outX: 0.48, outY: 0.5 },
          { x: 0.65, y: 0.5, inX: 0.52, inY: 0.5, outX: 0.78, outY: 0.5 },
          { x: 1, y: 1, inX: 0.85, inY: 1, outX: 1, outY: 1 }
        ]
      }
    },
    {
      id: "multi-double-kick",
      name: "Duplo Impulso",
      category: "Multi-Ponto",
      defaultFavorite: false,
      curve: {
        type: "multipoint",
        points: [
          { x: 0, y: 0, inX: 0, inY: 0, outX: 0.08, outY: 0 },
          { x: 0.25, y: 0.75, inX: 0.18, inY: 0.75, outX: 0.32, outY: 0.75 },
          { x: 0.55, y: 0.35, inX: 0.45, inY: 0.35, outX: 0.64, outY: 0.35 },
          { x: 1, y: 1, inX: 0.82, inY: 1, outX: 1, outY: 1 }
        ]
      }
    }
  ];

  /** Bézier equivalente (2 keyframes) ou null quando a curva não cabe em uma Bézier só. */
  function toNativeBezier(curve) {
    if (!curve || typeof curve !== "object") return null;
    if (curve.type === "linear") return { type: "linear" };
    if (curve.type === "bezier") {
      var good = [curve.x1, curve.y1, curve.x2, curve.y2].every(isFiniteNum);
      return good ? { type: "bezier", x1: curve.x1, y1: curve.y1, x2: curve.x2, y2: curve.y2 } : null;
    }
    // Back In e Back Out são polinômios de grau 3: viram Bézier sem perder nada
    if (curve.type === "back" && curve.direction !== "inOut") {
      var s = isFiniteNum(curve.overshoot) ? curve.overshoot : 1.70158;
      return curve.direction === "in"
        ? { type: "bezier", x1: 1 / 3, y1: 0, x2: 2 / 3, y2: -s / 3 }
        : { type: "bezier", x1: 1 / 3, y1: 1 + s / 3, x2: 2 / 3, y2: 1 };
    }
    return null;
  }

  function describeCurve(curve) {
    if (!curve || typeof curve !== "object") return "Linear";
    if (curve.type === "linear") return "Linear";
    if (curve.type === "bezier") {
      return "Bézier (" + roundTo(curve.x1, 2) + ", " + roundTo(curve.y1, 2) + ", " + roundTo(curve.x2, 2) + ", " + roundTo(curve.y2, 2) + ")";
    }
    if (curve.type === "multipoint") {
      return "Multi-Ponto (" + (curve.points ? curve.points.length : 0) + " pts)";
    }
    if (curve.type === "back") return "Back " + (curve.direction || "out");
    if (curve.type === "bounce") return "Bounce " + (curve.direction || "out");
    if (curve.type === "elastic") return "Elastic " + (curve.direction || "out");
    return String(curve.type);
  }

  function normalizeRawKeyframesToCurvePoints(keys) {
    if (!Array.isArray(keys) || keys.length < 2) return [];
    var k0 = keys[0];
    var kN = keys[keys.length - 1];
    var t0 = Number(k0.timeSec);
    var tN = Number(kN.timeSec);
    var dt = tN - t0;
    if (!isFiniteNum(dt) || dt <= 1e-8) return [];

    var out = [];
    var isArr = Array.isArray(k0.value) && Array.isArray(kN.value);
    if (isArr) {
      var len = Math.min(k0.value.length, kN.value.length);
      var dVec = [];
      var dMagSq = 0;
      for (var d = 0; d < len; d++) {
        var diff = Number(kN.value[d]) - Number(k0.value[d]);
        dVec.push(diff);
        dMagSq += diff * diff;
      }
      if (dMagSq <= 1e-12) return [{ t: 0, y: 0 }, { t: 1, y: 1 }];
      for (var i = 0; i < keys.length; i++) {
        var ki = keys[i];
        var ti = clamp((Number(ki.timeSec) - t0) / dt, 0, 1);
        var proj = 0;
        if (Array.isArray(ki.value)) {
          for (var c = 0; c < len; c++) {
            proj += (Number(ki.value[c]) - Number(k0.value[c])) * dVec[c];
          }
        }
        out.push({ t: ti, y: roundTo(proj / dMagSq, 5) });
      }
      return out;
    }

    var v0 = Number(k0.value);
    var vN = Number(kN.value);
    var dv = vN - v0;
    if (!isFiniteNum(dv) || Math.abs(dv) <= 1e-12) return [{ t: 0, y: 0 }, { t: 1, y: 1 }];
    for (var j = 0; j < keys.length; j++) {
      var kj = keys[j];
      var tj = clamp((Number(kj.timeSec) - t0) / dt, 0, 1);
      var yj = (Number(kj.value) - v0) / dv;
      out.push({ t: tj, y: roundTo(yj, 5) });
    }
    return out;
  }

  function detectExternalBakedSpanEnd(keys, startIdx, frameDurSec) {
    if (!Array.isArray(keys) || startIdx < 0 || startIdx >= keys.length - 1) return -1;
    var fd = (isFiniteNum(frameDurSec) && frameDurSec > 0.001) ? frameDurSec : (1 / 30);
    var maxGap = fd * 2.55;
    var endIdx = startIdx;
    for (var k = startIdx; k < keys.length - 1; k++) {
      var t0 = Number(keys[k] && keys[k].timeSec);
      var t1 = Number(keys[k + 1] && keys[k + 1].timeSec);
      var dt = t1 - t0;
      if (!isFiniteNum(dt) || dt <= 0 || dt > maxGap) break;
      endIdx = k + 1;
    }
    return (endIdx - startIdx >= 3) ? endIdx : -1;
  }

  function mergeContiguousSpansForUnbake(spans) {
    if (!Array.isArray(spans) || spans.length === 0) return [];
    var groups = {};
    var order = [];
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      if (!sp) continue;
      var gk = String(sp.clipUid || "") + "|" + String(sp.compIndex) + "|" + String(sp.propIndex);
      if (!groups[gk]) {
        groups[gk] = [];
        order.push(gk);
      }
      groups[gk].push(sp);
    }
    var merged = [];
    for (var g = 0; g < order.length; g++) {
      var list = groups[order[g]].slice().sort(function (a, b) {
        return Number(a.startSec) - Number(b.startSec);
      });
      var cur = Object.assign({}, list[0], { _mergedCount: 1 });
      for (var j = 1; j < list.length; j++) {
        var next = list[j];
        var gap = Number(next.startSec) - Number(cur.endSec);
        if (gap <= 0.08) {
          if (Number(next.endSec) >= Number(cur.endSec)) {
            cur.endSec = next.endSec;
            cur.endTicks = next.endTicks;
            cur.endValue = cloneValue(next.endValue);
            if (next.endRelSec !== undefined) cur.endRelSec = next.endRelSec;
            if (next.absEndSec !== undefined) cur.absEndSec = next.absEndSec;
          }
          cur._mergedCount += 1;
        } else {
          merged.push(cur);
          cur = Object.assign({}, next, { _mergedCount: 1 });
        }
      }
      merged.push(cur);
    }
    return merged;
  }

  return {
    TICKS_PER_SEC: TICKS_PER_SEC,
    MAX_MULTIPOINT_ANCHORS: MAX_MULTIPOINT_ANCHORS,
    MAX_BAKED_KEYS_PER_SPAN: MAX_BAKED_KEYS_PER_SPAN,
    ALLOWED_DENSITIES: ALLOWED_DENSITIES,
    ALLOWED_APPLY_MODES: ALLOWED_APPLY_MODES,
    ALLOWED_DIRECTIONS: ALLOWED_DIRECTIONS,
    ALLOWED_CURVE_TYPES: ALLOWED_CURVE_TYPES,
    BUILTIN_PRESETS: BUILTIN_PRESETS,
    defaultMultipoint: defaultMultipoint,
    validateCurve: validateCurve,
    evaluateCurve: evaluateCurve,
    sampleCurve: sampleCurve,
    sampleSpeedCurve: sampleSpeedCurve,
    speedHandlesToBezier: speedHandlesToBezier,
    bezierToSpeedHandles: bezierToSpeedHandles,
    interpolateValue: interpolateValue,
    toNativeBezier: toNativeBezier,
    bakeSpanKeyframes: bakeSpanKeyframes,
    buildCurveSvgPath: buildCurveSvgPath,
    describeCurve: describeCurve,
    normalizeRawKeyframesToCurvePoints: normalizeRawKeyframesToCurvePoints,
    detectExternalBakedSpanEnd: detectExternalBakedSpanEnd,
    mergeContiguousSpansForUnbake: mergeContiguousSpansForUnbake
  };
});
