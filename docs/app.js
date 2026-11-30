/* GHESI 2021 Lookup Tool – runs entirely in the browser. */
(function (root) {
  "use strict";

  var HK1980 = "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 " +
    "+ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.243648,-1.158828,-1.094246 +units=m +no_defs";

  var GEO_LEVELS = ["ssug", "lsug", "stpug", "ltpug", "dc"];
  var LEVEL_LABEL = { ssug: "SSUG", lsug: "LSUG", stpug: "STPUG", ltpug: "LTPUG", dc: "DC" };
  var DECILE_LABEL = ["D1 (most well-off)", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10 (least well-off)"];
  var MODE_LEVELS = { coord: GEO_LEVELS, su: ["ssug", "lsug"], tpu: ["stpug", "ltpug"] };

  var data = { units: null, geom: {}, lookup: null };

  /* ---------- value checks ---------- */
  var RANGE = {
    lat: [22.1, 22.6], lon: [113.8, 114.5],
    n: [800000, 848000], e: [800000, 865000]
  };
  function within(v, r) { return typeof v === "number" && !isNaN(v) && v >= r[0] && v <= r[1]; }
  function toNum(v) {
    if (v === null || v === undefined) return NaN;
    if (typeof v === "number") return v;
    var s = String(v).replace(/,/g, "").trim();
    return s === "" ? NaN : Number(s);
  }

  /* Two numbers from one pasted line (the last two numbers on the line are used). */
  function numsFromLine(line) {
    var nums = (String(line).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    return nums.length < 2 ? null : [nums[nums.length - 2], nums[nums.length - 1]];
  }

  /* system: "wgs84" (first = latitude, second = longitude) or "hk1980" (first = northing, second = easting) */
  function checkCoord(first, second, system) {
    var a = toNum(first), b = toNum(second);
    if (isNaN(a) || isNaN(b)) return { error: "Missing or non-numeric coordinate" };
    if (system === "wgs84") {
      if (within(a, RANGE.lat) && within(b, RANGE.lon)) return { lat: a, lon: b };
      if (within(b, RANGE.lat) && within(a, RANGE.lon)) return { lat: b, lon: a, note: "latitude and longitude swapped" };
      if (a > 1000 && b > 1000) return { error: "Values look like HK1980 Grid; select \"Northing and Easting (HK1980)\"" };
      return { error: "Outside Hong Kong latitude/longitude range" };
    }
    if (within(a, RANGE.n) && within(b, RANGE.e)) return { n: a, e: b };
    if (a > RANGE.n[1] && within(a, RANGE.e) && within(b, RANGE.n)) return { n: b, e: a, note: "northing and easting swapped" };
    if (Math.abs(a) < 200 && Math.abs(b) < 200) return { error: "Values look like latitude/longitude; select \"Latitude and longitude (WGS84)\"" };
    return { error: "Outside HK1980 Grid range for Hong Kong" };
  }

  function normSU(s) {
    if (s === null || s === undefined) return null;
    var m = String(s).replace(/\s/g, "").match(/^(\d{3})\/?(\d{2})$/);
    return m ? m[1] + m[2] : null;
  }
  function normTPU(s) {
    if (s === null || s === undefined) return null;
    var m = String(s).replace(/\s/g, "").match(/^(\d{3})$/);
    return m ? m[1] : null;
  }

  /* ---------- geometry ---------- */
  function inRing(x, y, r) {
    var inside = false;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inParts(x, y, parts) {
    for (var p = 0; p < parts.length; p++) {
      var rings = parts[p];
      if (!inRing(x, y, rings[0])) continue;
      var hole = false;
      for (var h = 1; h < rings.length; h++) if (inRing(x, y, rings[h])) { hole = true; break; }
      if (!hole) return true;
    }
    return false;
  }
  function locate(x, y, feats) {
    for (var i = 0; i < feats.length; i++) {
      var f = feats[i], b = f[1];
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      if (inParts(x, y, f[2])) return f[0];
    }
    return null;
  }

  /* ---------- output columns ---------- */
  function unitCols(lvl) {
    var L = LEVEL_LABEL[lvl];
    var name = lvl === "dc" ? "District Council district" : L;
    var cols = [name + " code", name + " name"];
    if (lvl === "dc") cols.push("District Council district name (Chinese)");
    cols.push(L + " mean GHESI decile", L + " GHESI category", L + " study population", L + " study households");
    DECILE_LABEL.forEach(function (d) { cols.push(L + " " + d); });
    return cols;
  }
  function unitVals(lvl, id) {
    var u = id ? data.units[lvl][id] : null;
    var v = [id || null, u ? u.n : null];
    if (lvl === "dc") v.push(u ? u.zh : null);
    if (!u) return v.concat([null, null, null, null], new Array(10).fill(null));
    v.push(u.m, u.c, u.p, u.h);
    return v.concat(u.d);
  }
  function fmtSU(code) { return code ? code.slice(0, 3) + "/" + code.slice(3) : null; }
  function noHH(ids) {
    return ids.ssug && data.units.ssug[ids.ssug] && data.units.ssug[ids.ssug].m === null ? "; SSUG has no study households" : "";
  }

  /* ---------- matching ---------- */
  var toGrid = null, toWgs = null;
  function projs() {
    if (!toGrid) { toGrid = root.proj4("EPSG:4326", HK1980); toWgs = root.proj4(HK1980, "EPSG:4326"); }
  }

  function matchCoord(first, second, system) {
    projs();
    var c = checkCoord(first, second, system);
    var lead = [null, null, null, null];
    if (c.error) return { status: c.error, cells: lead, ids: {} };
    var x, y, lat, lon;
    if (system === "wgs84") { lat = c.lat; lon = c.lon; var g = toGrid.forward([lon, lat]); x = g[0]; y = g[1]; }
    else { x = c.e; y = c.n; var w = toWgs.forward([x, y]); lon = w[0]; lat = w[1]; }
    var ids = {}, miss = [];
    GEO_LEVELS.forEach(function (l) { ids[l] = locate(x, y, data.geom[l]); if (!ids[l]) miss.push(LEVEL_LABEL[l]); });
    var status = miss.length === GEO_LEVELS.length ? "Outside GHESI coverage" :
      miss.length ? "Partly matched (outside " + miss.join(", ") + ")" : "Matched";
    if (c.note) status += " (" + c.note + ")";
    status += noHH(ids);
    return {
      status: status, ids: ids,
      cells: [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6, Math.round(y * 100) / 100, Math.round(x * 100) / 100]
    };
  }

  function groupStatus(levels, ids, missingWord) {
    var bad = levels.filter(function (l) { return ids[l] && !data.units[l][ids[l]]; });
    var none = levels.filter(function (l) { return !ids[l]; });
    var s = "Matched";
    if (none.length) s += "; no " + none.map(function (l) { return LEVEL_LABEL[l]; }).join(", ") + " in " + missingWord;
    if (bad.length) s += "; " + bad.map(function (l) { return LEVEL_LABEL[l] + " " + ids[l]; }).join(", ") + " not found in GHESI data";
    return s + noHH(ids);
  }

  function matchSU(v) {
    var code = normSU(v);
    var s = code ? data.lookup.su[code] : null;
    if (!code) return { status: "Not a valid SU code", cells: [null, null], ids: {} };
    if (!s) return { status: "SU not found in lookup table", cells: [null, null], ids: {} };
    return { status: groupStatus(["ssug", "lsug"], s, "lookup table"), cells: [fmtSU(code), s.n], ids: s };
  }
  function matchTPU(v) {
    var code = normTPU(v);
    var t = code ? data.lookup.tpu[code] : null;
    if (!code) return { status: "Not a valid TPU code", cells: [null], ids: {} };
    if (!t) return { status: "TPU not found in lookup table", cells: [null], ids: {} };
    return { status: groupStatus(["stpug", "ltpug"], t, "lookup table"), cells: [code], ids: t };
  }

  function leadHead(mode) {
    if (mode === "coord") return ["GHESI status", "Latitude (WGS84)", "Longitude (WGS84)", "Northing (HK1980)", "Easting (HK1980)"];
    if (mode === "su") return ["GHESI status", "SU", "Name of SU"];
    return ["GHESI status", "TPU"];
  }

  /* records: [{orig: [...cells], a: value, b: value}] ; inHead: original headers */
  function buildRow(mode, rec, system) {
    var m = mode === "coord" ? matchCoord(rec.a, rec.b, system) : mode === "su" ? matchSU(rec.a) : matchTPU(rec.a);
    var row = rec.orig.concat([m.status], m.cells);
    MODE_LEVELS[mode].forEach(function (l) { row = row.concat(unitVals(l, m.ids[l])); });
    return row;
  }
  function buildHead(mode, inHead) {
    var h = inHead.concat(leadHead(mode));
    MODE_LEVELS[mode].forEach(function (l) { h = h.concat(unitCols(l)); });
    return h;
  }

  /* ---------- lookup table (docs/data/lookup_table.xlsx, supplied separately) ---------- */
  var ALIASES = {
    su: ["subunit", "su", "sub-unit", "subunit code", "su code"],
    suName: ["name of subunit", "subunit name", "name of su", "su name"],
    ssug: ["small subunit group", "ssug", "small subunit group code", "ssug code"],
    lsug: ["large subunit group", "lsug", "large subunit group code", "lsug code"],
    tpu: ["tertiary planning unit", "tpu", "tertiary planning unit code", "tpu code"],
    stpug: ["small tertiary planning unit group", "stpug", "stpug code"],
    ltpug: ["large tertiary planning unit group", "ltpug", "ltpug code"]
  };
  function normHead(h) {
    return String(h == null ? "" : h).toLowerCase().replace(/\(in english\)/g, "").replace(/\s+/g, " ").trim();
  }
  function idStr(v) {
    if (v === null || v === undefined || v === "") return null;
    return String(v).trim();
  }
  function parseLookup(wb, XLSX) {
    var su = {}, tpu = {}, hasSU = false, hasTPU = false;
    wb.SheetNames.forEach(function (sn) {
      var rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: false });
      for (var h = 0; h < Math.min(rows.length, 10); h++) {
        var col = {};
        (rows[h] || []).forEach(function (cell, c) {
          var n = normHead(cell);
          Object.keys(ALIASES).forEach(function (k) { if (col[k] === undefined && ALIASES[k].indexOf(n) >= 0) col[k] = c; });
        });
        if (col.su === undefined && col.tpu === undefined) continue;
        rows.slice(h + 1).forEach(function (r) {
          if (col.su !== undefined) {
            var code = normSU(idStr(r[col.su]));
            if (code) {
              hasSU = true;
              su[code] = { n: col.suName !== undefined ? idStr(r[col.suName]) : null,
                ssug: col.ssug !== undefined ? idStr(r[col.ssug]) : null,
                lsug: col.lsug !== undefined ? idStr(r[col.lsug]) : null };
            }
          }
          if (col.tpu !== undefined && (col.stpug !== undefined || col.ltpug !== undefined)) {
            var t = normTPU(idStr(r[col.tpu]));
            if (t) {
              hasTPU = true;
              var prev = tpu[t] || {};
              tpu[t] = { stpug: col.stpug !== undefined ? idStr(r[col.stpug]) : prev.stpug || null,
                ltpug: col.ltpug !== undefined ? idStr(r[col.ltpug]) : prev.ltpug || null };
            }
          }
        });
        break;
      }
    });
    return { su: su, tpu: tpu, hasSU: hasSU, hasTPU: hasTPU };
  }

  /* ---------- output files ---------- */
  function resultSheet(res) {
    var XLSX = root.XLSX;
    var ws = XLSX.utils.aoa_to_sheet([res.head].concat(res.rows));
    var range = XLSX.utils.decode_range(ws["!ref"]);
    for (var c = res.inCols; c <= range.e.c; c++) {
      var h = res.head[c];
      var fmt = / D\d/.test(h) ? "0.0%" : /mean GHESI decile/.test(h) ? "0.0" : /study (population|households)/.test(h) ? "#,##0" : null;
      if (!fmt) continue;
      for (var r = 1; r <= range.e.r; r++) {
        var cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
        if (cell && cell.t === "n") cell.z = fmt;
      }
    }
    ws["!cols"] = res.head.map(function (h) { return { wch: Math.min(Math.max(String(h).length, 10), 40) }; });
    return ws;
  }
  function buildWorkbook(res) {
    var XLSX = root.XLSX;
    var notes = [
      ["GHESI 2021 Lookup Tool – notes"],
      [""],
      ["Lookup type", res.modeLabel],
      ["Generated", new Date().toLocaleString("en-GB")],
      [""],
      ["SSUG", "Small Subunit Group"],
      ["LSUG", "Large Subunit Group"],
      ["STPUG", "Small Tertiary Planning Unit Group"],
      ["LTPUG", "Large Tertiary Planning Unit Group"],
      ["DC", "District Council district"],
      ["D1 – D10", "Frequency distribution of study households by GHESI decile (D1 = most well-off, D10 = least well-off)"],
      ["Mean GHESI decile", "Mean decile of study households in the unit"],
      ["GHESI category", "Shape category of the decile distribution"],
      [""],
      ["Coordinates", "Latitude and longitude (WGS84) are converted to HK1980 Grid (EPSG:2326). Each point is matched by point-in-polygon to the SSUG, LSUG, STPUG, LTPUG and District Council district boundaries (unsimplified)."],
      ["SU and TPU", "SU and TPU codes are matched to groups through the GHESI lookup table."],
      ["Blank values", "Blank statistics indicate an unmatched input or a unit with no study households."]
    ];
    var wn = XLSX.utils.aoa_to_sheet(notes);
    wn["!cols"] = [{ wch: 20 }, { wch: 110 }];
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, resultSheet(res), "Result");
    XLSX.utils.book_append_sheet(wb, wn, "Notes");
    return wb;
  }
  function buildCSV(res) {
    var esc = function (v) {
      if (v === null || v === undefined) return "";
      var s = String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return "\ufeff" + [res.head].concat(res.rows).map(function (r) { return r.map(esc).join(","); }).join("\r\n");
  }

  var api = { checkCoord: checkCoord, numsFromLine: numsFromLine, normSU: normSU, normTPU: normTPU, locate: locate,
    matchCoord: matchCoord, matchSU: matchSU, matchTPU: matchTPU, buildRow: buildRow, buildHead: buildHead,
    parseLookup: parseLookup, buildWorkbook: buildWorkbook, buildCSV: buildCSV, data: data, HK1980: HK1980 };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ================= UI ================= */
  var $ = function (id) { return document.getElementById(id); };
  var state = { mode: "coord", system: "wgs84", source: "paste", file: null, last: null };

  var TEXT = {
    coord: {
      wgs84: { a: "Latitude", b: "Longitude", ex: "22.2819, 114.1586\n22.3193, 114.1694\n22.3964, 114.1095\n22.3133, 114.2655",
        hint: "One point per line: <b>latitude, longitude</b> in decimal degrees (e.g. <code>22.3193, 114.1694</code>). Commas, tabs or spaces may separate the values." },
      hk1980: { a: "Northing", b: "Easting", ex: "815892, 834385\n820033, 835498\n828572, 829330\n819371, 845399",
        hint: "One point per line: <b>northing, easting</b> in metres (e.g. <code>820033, 835498</code>). Commas, tabs or spaces may separate the values." }
    },
    su: { a: "SU code", ex: "11101\n111/02\n113/24\n999/99", hint: "One SU code per line, as <code>11101</code> or <code>111/01</code>." },
    tpu: { a: "TPU code", ex: "111\n212\n652\n999", hint: "One 3-digit TPU code per line (e.g. <code>111</code>)." }
  };
  var MODE_LABEL = { coord: "Coordinates", su: "Subunit (SU)", tpu: "Tertiary Planning Unit (TPU)" };
  var OUT_NOTE = {
    coord: "Output: SSUG, LSUG, STPUG, LTPUG and District Council district.",
    su: "Output: Small Subunit Group (SSUG) and Large Subunit Group (LSUG).",
    tpu: "Output: Small Tertiary Planning Unit Group (STPUG) and Large Tertiary Planning Unit Group (LTPUG)."
  };

  function txt() { return state.mode === "coord" ? TEXT.coord[state.system] : TEXT[state.mode]; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function refresh() {
    var t = txt();
    document.querySelectorAll(".tab").forEach(function (b) { b.setAttribute("aria-selected", b.dataset.mode === state.mode ? "true" : "false"); });
    $("step-system").classList.toggle("hidden", state.mode !== "coord");
    document.querySelectorAll(".stepnum").forEach(function (n, i) {
      n.textContent = state.mode === "coord" ? i + 1 : Math.max(i, 1);
    });
    $("out-note").textContent = OUT_NOTE[state.mode];
    document.querySelectorAll("input[name=system]").forEach(function (r) { r.checked = r.value === state.system; r.closest(".choice").classList.toggle("on", r.checked); });
    document.querySelectorAll("input[name=source]").forEach(function (r) { r.checked = r.value === state.source; r.closest(".choice").classList.toggle("on", r.checked); });
    $("paste-box").classList.toggle("hidden", state.source !== "paste");
    $("upload-box").classList.toggle("hidden", state.source !== "upload");
    $("paste-hint").innerHTML = t.hint;
    $("input").placeholder = t.ex.split("\n").slice(0, 2).join("\n");
    $("col-b-wrap").classList.toggle("hidden", state.mode !== "coord");
    $("col-a-label").textContent = t.a + " column";
    $("col-b-label").textContent = (t.b || "") + " column";
    if (state.file) fillColumns();
    clearResults();
  }

  function clearResults() {
    state.last = null;
    $("step-results").classList.add("hidden");
    $("dl-xlsx").disabled = true; $("dl-csv").disabled = true;
    setStatus("");
  }
  function setStatus(t, bad) { var s = $("status"); s.textContent = t; s.classList.toggle("bad", !!bad); }

  /* ---- upload ---- */
  function readFile(file) {
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var wb = root.XLSX.read(new Uint8Array(e.target.result), { type: "array", raw: /\.csv$/i.test(file.name) });
        state.file = { name: file.name, wb: wb, sheet: wb.SheetNames[0] };
        $("file-name").textContent = file.name;
        $("sheet").innerHTML = wb.SheetNames.map(function (s) { return "<option>" + esc(s) + "</option>"; }).join("");
        $("sheet-wrap").classList.toggle("hidden", wb.SheetNames.length < 2);
        $("file-detail").classList.remove("hidden");
        fillColumns();
        clearResults();
      } catch (err) { setStatus("The file could not be read: " + err.message, true); }
    };
    reader.readAsArrayBuffer(file);
  }
  function sheetRows() {
    var ws = state.file.wb.Sheets[state.file.sheet];
    var rows = root.XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: false });
    return rows.filter(function (r) { return r.some(function (v) { return v !== null && String(v).trim() !== ""; }); });
  }
  var GUESS = {
    Latitude: /^(lat|latitude|y_?wgs|wgs84_?lat)/i, Longitude: /^(lon|lng|long|longitude|x_?wgs|wgs84_?lon)/i,
    Northing: /^(n|northing|y|hk1980_?n|grid_?n|y_?coord)/i, Easting: /^(e|easting|x|hk1980_?e|grid_?e|x_?coord)/i,
    "SU code": /^(su|subunit|sub-unit|tpusu|su_?code)/i, "TPU code": /^(tpu|tertiary|tpu_?code)/i
  };
  function fillColumns() {
    var rows = sheetRows(), head = rows[0] || [];
    var t = txt();
    var opts = head.map(function (h, i) { return "<option value=\"" + i + "\">" + esc(h === null ? "Column " + (i + 1) : h) + "</option>"; }).join("");
    $("col-a").innerHTML = opts; $("col-b").innerHTML = opts;
    var pick = function (label, fallback) {
      var re = GUESS[label];
      for (var i = 0; i < head.length; i++) if (re && re.test(String(head[i] || "").trim())) return i;
      return Math.min(fallback, Math.max(head.length - 1, 0));
    };
    $("col-a").value = pick(t.a, 0);
    if (state.mode === "coord") $("col-b").value = pick(t.b, 1);
    $("file-rows").textContent = Math.max(rows.length - 1, 0) + " data rows, " + head.length + " columns";
    var prev = rows.slice(0, 4);
    $("file-preview").innerHTML = "<thead><tr>" + head.map(function (h) { return "<th>" + esc(h === null ? "" : h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      prev.slice(1).map(function (r) { return "<tr>" + head.map(function (_, i) { return "<td>" + esc(r[i] === null || r[i] === undefined ? "" : r[i]) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody>";
  }

  /* ---- data loading ---- */
  function getJSON(path) {
    return fetch(path).then(function (r) { if (!r.ok) throw new Error(path + " (" + r.status + ")"); return r.json(); });
  }
  function ensureData(mode) {
    var jobs = [];
    if (!data.units) jobs.push(getJSON("data/units.json").then(function (d) { data.units = d; }));
    if (mode === "coord" && !data.geom.dc) jobs.push(getJSON("data/manifest.json").then(function (man) {
      return Promise.all(GEO_LEVELS.map(function (l) {
        return Promise.all(man[l].map(function (fn) { return getJSON("data/" + fn); })).then(function (parts) {
          data.geom[l] = [].concat.apply([], parts);
        });
      }));
    }));
    if (mode !== "coord" && !data.lookup) jobs.push(
      fetch("data/lookup_table.xlsx").then(function (r) {
        if (!r.ok) throw new Error("LOOKUP");
        return r.arrayBuffer();
      }).then(function (buf) { data.lookup = parseLookup(root.XLSX.read(buf, { type: "array" }), root.XLSX); })
    );
    return Promise.all(jobs).then(function () {
      if (mode === "su" && !data.lookup.hasSU) throw new Error("LOOKUP_SU");
      if (mode === "tpu" && !data.lookup.hasTPU) throw new Error("LOOKUP_TPU");
    });
  }

  /* ---- collect records ---- */
  function collect() {
    var recs = [], inHead;
    if (state.source === "paste") {
      var lines = $("input").value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      inHead = ["Row", "Input"];
      lines.forEach(function (line, i) {
        var r = { orig: [i + 1, line] };
        if (state.mode === "coord") { var n = numsFromLine(line); r.a = n ? n[0] : null; r.b = n ? n[1] : null; }
        else r.a = line;
        recs.push(r);
      });
    } else {
      if (!state.file) return { error: "Choose a file to upload." };
      var rows = sheetRows(), head = rows[0] || [];
      var ca = +$("col-a").value, cb = +$("col-b").value;
      if (state.mode === "coord" && ca === cb) return { error: "Choose two different columns." };
      inHead = head.map(function (h, i) { return h === null ? "Column " + (i + 1) : h; });
      rows.slice(1).forEach(function (r) {
        var orig = head.map(function (_, i) { return r[i] === undefined ? null : r[i]; });
        recs.push({ orig: orig, a: r[ca], b: state.mode === "coord" ? r[cb] : null });
      });
    }
    if (!recs.length) return { error: state.source === "paste" ? "Paste at least one line." : "The file has no data rows." };
    return { recs: recs, inHead: inHead };
  }

  /* ---- run in batches so the page stays responsive ---- */
  function run() {
    var c = collect();
    if (c.error) { setStatus(c.error, true); return; }
    var mode = state.mode, system = state.system;
    $("run").disabled = true; clearResults();
    setStatus(mode === "coord" && !data.geom.dc ? "Loading boundaries (first run only)…" : "Running…");
    ensureData(mode).then(function () {
      var head = buildHead(mode, c.inHead), rows = [], i = 0;
      (function batch() {
        var end = Math.min(i + 400, c.recs.length);
        for (; i < end; i++) rows.push(buildRow(mode, c.recs[i], system));
        if (i < c.recs.length) { setStatus("Matching… " + i + " of " + c.recs.length); setTimeout(batch, 0); return; }
        state.last = { mode: mode, head: head, rows: rows, inCols: c.inHead.length, modeLabel: MODE_LABEL[mode] +
          (mode === "coord" ? (system === "wgs84" ? " – Latitude and longitude (WGS84)" : " – Northing and Easting (HK1980)") : "") };
        render(state.last);
        setStatus("");
        $("run").disabled = false; $("dl-xlsx").disabled = false; $("dl-csv").disabled = false;
      })();
    }).catch(function (e) {
      var msg = e.message === "LOOKUP" ? "The SU/TPU lookup table has not been added yet (docs/data/lookup_table.xlsx)." :
        e.message === "LOOKUP_SU" ? "The lookup table has no Subunit column." :
        e.message === "LOOKUP_TPU" ? "The lookup table has no Tertiary Planning Unit column with STPUG/LTPUG columns." :
        "Failed to load reference data: " + e.message;
      setStatus(msg, true); $("run").disabled = false;
    });
  }

  function render(res) {
    var si = res.inCols;
    var ok = 0, part = 0;
    res.rows.forEach(function (r) { var s = String(r[si]); if (/^Matched/.test(s)) ok++; else if (/^Partly/.test(s)) part++; });
    var fail = res.rows.length - ok - part;
    $("chips").innerHTML =
      '<span class="chip">Total <b>' + res.rows.length + '</b></span>' +
      '<span class="chip good">Matched <b>' + ok + '</b></span>' +
      (part ? '<span class="chip mid">Partly matched <b>' + part + '</b></span>' : "") +
      '<span class="chip ' + (fail ? "badc" : "") + '">Not matched <b>' + fail + '</b></span>';
    var show = [];
    res.head.forEach(function (h, i) {
      if (i < si) { if (i < 3) show.push(i); return; }
      if (!/ D\d| study |Chinese|Latitude|Longitude|Northing|Easting/.test(h)) show.push(i);
    });
    var html = "<thead><tr>" + show.map(function (i) { return "<th>" + esc(res.head[i]) + "</th>"; }).join("") + "</tr></thead><tbody>";
    res.rows.slice(0, 50).forEach(function (r) {
      html += "<tr>" + show.map(function (i) {
        var v = r[i] === null || r[i] === undefined ? "" : r[i];
        var cls = i === si ? (/^Matched/.test(String(v)) ? "ok" : /^Partly/.test(String(v)) ? "mid" : "bad") : "";
        return "<td" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(v) + "</td>";
      }).join("") + "</tr>";
    });
    $("preview").innerHTML = html + "</tbody>";
    $("preview-note").textContent = (res.rows.length > 50 ? "Showing the first 50 of " + res.rows.length + " rows. " : "") +
      "The download contains all rows, plus study population, study households and the D1–D10 decile distribution for each unit.";
    $("step-results").classList.remove("hidden");
    $("step-results").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function fileBase() {
    var stamp = new Date().toISOString().slice(0, 10);
    return "GHESI_Lookup_" + { coord: "Coordinates", su: "SU", tpu: "TPU" }[state.last.mode] + "_" + stamp;
  }

  /* ---- wire up ---- */
  document.querySelectorAll(".tab").forEach(function (b) {
    b.addEventListener("click", function () { state.mode = b.dataset.mode; refresh(); });
  });
  document.querySelectorAll("input[name=system]").forEach(function (r) {
    r.addEventListener("change", function () { state.system = r.value; refresh(); });
  });
  document.querySelectorAll("input[name=source]").forEach(function (r) {
    r.addEventListener("change", function () { state.source = r.value; refresh(); });
  });
  $("example").addEventListener("click", function () { $("input").value = txt().ex; });
  $("clear").addEventListener("click", function () { $("input").value = ""; clearResults(); });
  $("file").addEventListener("change", function (e) { if (e.target.files[0]) readFile(e.target.files[0]); });
  var drop = $("drop");
  ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); }); });
  drop.addEventListener("drop", function (e) { if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });
  $("sheet").addEventListener("change", function () { state.file.sheet = $("sheet").value; fillColumns(); clearResults(); });
  $("col-a").addEventListener("change", clearResults);
  $("col-b").addEventListener("change", clearResults);
  $("run").addEventListener("click", run);
  $("dl-xlsx").addEventListener("click", function () {
    if (state.last) root.XLSX.writeFile(buildWorkbook(state.last), fileBase() + ".xlsx");
  });
  $("dl-csv").addEventListener("click", function () {
    if (!state.last) return;
    var blob = new Blob([buildCSV(state.last)], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = fileBase() + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });
  refresh();
})(typeof window !== "undefined" ? window : globalThis);
