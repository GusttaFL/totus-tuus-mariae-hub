// Minimal ES3-safe JSON polyfill for ExtendScript environments lacking native JSON
if (typeof JSON !== "object") {
    JSON = {};
}
(function () {
    function esc(s) {
        return String(s)
            .replace(/\\/g, "\\\\")
            .replace(/"/g, "\\\"")
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n")
            .replace(/\t/g, "\\t")
            // Nome de clipe com caractere invisível deixava a resposta ilegível para o painel
            .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, function (c) {
                var h = c.charCodeAt(0).toString(16);
                while (h.length < 4) h = "0" + h;
                return "\\u" + h;
            });
    }

    function stringifyValue(val) {
        if (val === null || val === undefined) return "null";
        var t = typeof val;
        if (t === "number") return isFinite(val) ? String(val) : "null";
        if (t === "boolean") return val ? "true" : "false";
        if (t === "string") return "\"" + esc(val) + "\"";
        if (val instanceof Array) {
            var arr = [];
            for (var i = 0; i < val.length; i++) {
                arr.push(stringifyValue(val[i]));
            }
            return "[" + arr.join(",") + "]";
        }
        if (t === "object") {
            var parts = [];
            for (var k in val) {
                if (val.hasOwnProperty && !val.hasOwnProperty(k)) continue;
                var v = val[k];
                if (typeof v === "function" || typeof v === "undefined") continue;
                parts.push("\"" + esc(k) + "\":" + stringifyValue(v));
            }
            return "{" + parts.join(",") + "}";
        }
        return "null";
    }

    if (typeof JSON.stringify !== "function") {
        JSON.stringify = stringifyValue;
    }
    if (typeof JSON.parse !== "function") {
        JSON.parse = function (str) {
            // Safe JSON-only regex gate before eval fallback in legacy ES3 ExtendScript
            var text = String(str);
            var rx = /^[\],:{}\s]*$/;
            var stripped = text
                .replace(/\\["\\\/bfnrtu]/g, "@")
                .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]")
                .replace(/(?:^|:|,)(?:\s*\[)+/g, "");
            if (!rx.test(stripped)) {
                throw new Error("Invalid JSON payload");
            }
            return eval("(" + text + ")");
        };
    }
})();
