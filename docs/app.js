/* GHESI 2021 Lookup Tool – runs entirely in the browser. */
(function (root) {
  "use strict";
  if (root.addEventListener) root.addEventListener("error", function (ev) { var s = document.getElementById("status"); if (s) { s.textContent = "Unexpected error: " + ev.message; s.classList.add("bad"); } });

  var HK1980 = "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 " +
    "+ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.243648,-1.158828,-1.094246 +units=m +no_defs";

  var GEO_LEVELS = ["ssug", "lsug", "stpug", "ltpug", "dc"];
  var MATCH_LAYERS = ["su", "dc"]; /* boundaries matched by point-in-polygon; the four groups come from the lookup table */
  var LEVEL_LABEL = { ssug: "SSUG", lsug: "LSUG", stpug: "STPUG", ltpug: "LTPUG", dc: "DCD" };
  var LEVEL_FULL = { ssug: "Small Subunit Group", lsug: "Large Subunit Group", stpug: "Small Tertiary Planning Unit Group", ltpug: "Large Tertiary Planning Unit Group", dc: "District Council District" };
  var DECILE_LABEL = ["D1 (most well-off)", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10 (least well-off)"];
  var MODE_LEVELS = { coord: GEO_LEVELS, su: ["ssug", "lsug"], tpu: ["stpug", "ltpug"], addr: GEO_LEVELS };

  var data = { units: null, geom: {}, lookup: null, unr: null }; /* unr: optional custom data file supplied by the user */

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
      if (within(b, RANGE.lat) && within(a, RANGE.lon)) return { lat: b, lon: a, note: "Latitude and Longitude swapped" };
      if (a > 1000 && b > 1000) return { error: "Values look like HK1980 Grid; select \"Northing and Easting (HK1980)\"" };
      return { error: "Outside Hong Kong Latitude/Longitude range" };
    }
    if (within(a, RANGE.n) && within(b, RANGE.e)) return { n: a, e: b };
    if (a > RANGE.n[1] && within(a, RANGE.e) && within(b, RANGE.n)) return { n: b, e: a, note: "northing and easting swapped" };
    if (Math.abs(a) < 200 && Math.abs(b) < 200) return { error: "Values look like Latitude/Longitude; select \"Latitude and Longitude (WGS84)\"" };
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
    var name = lvl === "dc" ? "District Council District" : L;
    var cols = [name + " code", name + " name"];
    if (lvl === "dc") cols.push("District Council District name (Chinese)");
    cols.push(L + " mean GHESI decile", L + " GHESI category", L + " study population", L + " study households");
    DECILE_LABEL.forEach(function (d) { cols.push(L + " " + d); });
    return cols;
  }
  function unitVals(lvl, id) {
    var u = id ? data.units[lvl][id] : null;
    if (u && data.unr) { /* replace the published Data Download figures by the custom data file, where the unit is listed in it */
      var o = data.unr[lvl] && data.unr[lvl][lvl === "dc" ? String(u.n).trim().toLowerCase() : id];
      if (o) u = { n: u.n, zh: u.zh, d: o.d, m: o.m !== null ? o.m : u.m, c: o.c !== null ? o.c : u.c, p: o.p !== null ? o.p : u.p, h: o.h !== null ? o.h : u.h };
    }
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
    var lead = [null, null, null, null, null];
    if (c.error) return { status: c.error, cells: lead, ids: {} };
    var x, y, lat, lon;
    if (system === "wgs84") { lat = c.lat; lon = c.lon; var g = toGrid.forward([lon, lat]); x = g[0]; y = g[1]; }
    else { x = c.e; y = c.n; var w = toWgs.forward([x, y]); lon = w[0]; lat = w[1]; }
    var ids = {}, miss = [];
    var suCode = locate(x, y, data.geom.su), row = suCode ? data.lookup.su[suCode] : null;
    ids.dc = locate(x, y, data.geom.dc);
    ["ssug", "lsug", "stpug", "ltpug"].forEach(function (l) { ids[l] = row ? row[l] : null; });
    GEO_LEVELS.forEach(function (l) { if (!ids[l]) miss.push(LEVEL_LABEL[l]); });
    var status = miss.length === GEO_LEVELS.length ? "Outside GHESI coverage" :
      miss.length ? "Partly mapped (outside " + miss.join(", ") + ")" : "Mapped";
    if (c.note) status += " (" + c.note + ")";
    if (suCode && !row) status += "; Subunit " + suCode + " not found in lookup table";
    status += noHH(ids);
    return {
      status: status, ids: ids,
      cells: (system === "wgs84" ? [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6] : [Math.round(y * 100) / 100, Math.round(x * 100) / 100]).concat([
        ids.dc && data.units.dc[ids.dc] ? data.units.dc[ids.dc].n : null, suCode ? suCode.slice(0, 3) : null, suCode ? suCode.slice(3) : null]) /* mapped units: District Council District, TPU (first 3 digits), SU (last 2 digits) */
    };
  }

  function groupStatus(levels, ids, missingWord) {
    var bad = levels.filter(function (l) { return ids[l] && !data.units[l][ids[l]]; });
    var none = levels.filter(function (l) { return !ids[l]; });
    var s = "Mapped";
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

  /* ---------- Address Lookup Service (Government of the HKSAR, https://www.als.gov.hk) ---------- */
  var ALS_URL = "https://www.als.gov.hk/lookup", ALS_LOW_SCORE = 50, ALS_MAX = 1000, alsCache = {};
  var REGION = { HK: "Hong Kong", KLN: "Kowloon", NT: "New Territories" };
  function alsText(p) { /* one-line English address from the structured record (Chinese if no English part) */
    var e = p.EngPremisesAddress || p.ChiPremisesAddress || {}, st = e.EngStreet || e.ChiStreet || {}, ds = e.EngDistrict || e.ChiDistrict || {};
    var no = st.BuildingNoFrom ? st.BuildingNoFrom + (st.BuildingNoTo ? "-" + st.BuildingNoTo : "") : "";
    return [e.BuildingName, [no, st.StreetName].filter(Boolean).join(" "), ds.DcDistrict, REGION[e.Region] || e.Region].filter(Boolean).join(", ");
  }
  function alsFetch(q) { /* best suggested record, or null */
    if (alsCache[q]) return alsCache[q];
    var once = function () {
      var ctl = typeof AbortController !== "undefined" ? new AbortController() : null, t = ctl ? setTimeout(function () { ctl.abort(); }, 20000) : null;
      return fetch(ALS_URL + "?n=1&q=" + encodeURIComponent(q), { headers: { Accept: "application/json" }, signal: ctl ? ctl.signal : undefined })
        .then(function (r) { if (t) clearTimeout(t); if (!r.ok) throw new Error("ALS " + r.status); return r.json(); });
    };
    return (alsCache[q] = once().catch(function () { return new Promise(function (ok) { setTimeout(ok, 600); }).then(once); }).then(function (d) {
      var s = (d && d.SuggestedAddress) || [];
      return s.length ? { p: s[0].Address.PremisesAddress, score: s[0].ValidationInformation ? Number(s[0].ValidationInformation.Score) : null } : null;
    }));
  }
  function matchAddress(v) { /* resolves to { status, cells, ids } like the other modes */
    var q = v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim(), blank = new Array(10).fill(null);
    if (!q) return Promise.resolve({ status: "Blank address", cells: blank, ids: {} });
    return alsFetch(q).then(function (res) {
      if (!res) return { status: "Address not found", cells: blank, ids: {} };
      var g = res.p.GeospatialInformation, ga = res.p.GeoAddress || null, txt = alsText(res.p);
      if (!g || g.Northing === undefined || g.Easting === undefined) return { status: "Address found but no coordinates", cells: [null, null, null, ga, txt, res.score, null, null, null, null], ids: {} };
      var N = Number(g.Northing), E = Number(g.Easting), m = matchCoord(N, E, "hk1980");
      var low = res.score !== null && res.score < ALS_LOW_SCORE ? "; low-confidence address match (score " + res.score + ")" : "";
      return { status: m.status + low, ids: m.ids, cells: [m.cells[2], m.cells[3], m.cells[4], ga, txt, res.score, Number(g.Latitude), Number(g.Longitude), N, E] };
    }).catch(function () { return { status: "Address lookup failed (network or service error)", cells: blank, ids: {} }; });
  }
  function buildRowAddr(rec) {
    return matchAddress(rec.a).then(function (m) {
      var row = rec.orig.concat([m.status], m.cells);
      MODE_LEVELS.addr.forEach(function (l) { row = row.concat(unitVals(l, m.ids[l])); });
      return row;
    });
  }

  /* Columns after the original ones: layer-1 group and layer-2 label ("Status" has no group). */
  function leadCols(mode, system) {
    if (mode === "coord") return (system === "wgs84"
      ? [["Input", "Latitude (WGS84)"], ["Input", "Longitude (WGS84)"]]
      : [["Input", "Northing (HK1980 Grid)"], ["Input", "Easting (HK1980 Grid)"]]
    ).concat([["Mapped geographical units", "District Council District"], ["Mapped geographical units", "Tertiary Planning Unit"], ["Mapped geographical units", "Subunit"]]);
    if (mode === "addr") return [["Mapped geographical units", "District Council District"], ["Mapped geographical units", "Tertiary Planning Unit"], ["Mapped geographical units", "Subunit"],
      ["Address lookup", "Building CSUID"], ["Address lookup", "Address"], ["Address lookup", "Match score"],
      ["Geocode", "Latitude (WGS84)"], ["Geocode", "Longitude (WGS84)"], ["Geocode", "Northing (HK1980 Grid)"], ["Geocode", "Easting (HK1980 Grid)"]];
    if (mode === "su") return [["Input", "Subunit (SU)"], ["Input", "Name of Subunit (SU)"]];
    return [["Input", "Tertiary Planning Unit (TPU)"]];
  }
  function leadHead(mode, system) { return ["Status"].concat(leadCols(mode, system).map(function (c) { return c[1]; })); }

  /* records: [{orig: [...cells], a: value, b: value}] ; inHead: original headers */
  function buildRow(mode, rec, system) {
    var m = mode === "coord" ? matchCoord(rec.a, rec.b, system) : mode === "su" ? matchSU(rec.a) : matchTPU(rec.a);
    var row = rec.orig.concat([m.status], m.cells);
    MODE_LEVELS[mode].forEach(function (l) { row = row.concat(unitVals(l, m.ids[l])); });
    return row;
  }
  /* Column headers as in the GHESI Data Download Excel file (line breaks replaced by spaces). */
  var EXACT = {
    id: { ssug: "Small Subunit Group", lsug: "Large Subunit Group", stpug: "Small Tertiary Planning Unit Group", ltpug: "Large Tertiary Planning Unit Group" },
    name: { ssug: "Name of Small Subunit Group (in English)", lsug: "Name of Large Subunit Group (in English)",
      stpug: "Name of Small Tertiary Planning Unit Group (in English)", ltpug: "Name of Large Tertiary Planning Unit Group (in English)",
      dc: "Name of District Council district (in English)" },
    dec: ["1st (most well-off)", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th (least well-off)"],
    mean: "Mean GHESI decile"
  };

  /* Columns of the table for the selected levels. Level blocks follow the layout written by unitVals(). */
  function outputColumns(res, sel) {
    var mode = res.mode, cols = [], i;
    var lc = leadCols(mode, res.system);
    var start = res.inCols + 1 + lc.length;
    for (i = 0; i < start; i++) {
      var k = i - res.inCols - 1, g = k >= 0 ? lc[k][0] : null; /* original columns and Status have no layer-1 group */
      cols.push({ label: res.head[i], flat: g ? g + " – " + res.head[i] : res.head[i], group: g, idx: i, type: i < res.inCols ? "in" : "lead" });
    }
    var starts = {};
    MODE_LEVELS[mode].forEach(function (l) { starts[l] = start; start += l === "dc" ? 17 : 16; }); /* block positions follow the data layout */
    MODE_LEVELS[mode].slice().reverse().forEach(function (l) { /* shown from DCD down to SSUG */
      var s = starts[l], dc = l === "dc";
      if (sel && sel[l] === false) return;
      var L = LEVEL_LABEL[l], p = L + " – ", g = "GHESI attributes – " + LEVEL_FULL[l] + " (" + L + ") level";
      var add = function (lab, idx, type) { cols.push({ label: lab, flat: p + lab, group: g, idx: idx, type: type, level: l }); };
      if (!dc) add(EXACT.id[l], s, "id");
      add(EXACT.name[l], s + 1, "name");
      var m = s + 2 + (dc ? 1 : 0);
      for (var d = 0; d < 10; d++) add(EXACT.dec[d], m + 4 + d, "dec");
      add(EXACT.mean, m, "mean");
    });
    return cols;
  }
  function viewOf(res, sel) {
    var cols = outputColumns(res, sel);
    return { cols: cols, head: cols.map(function (c) { return c.flat; }), layer1: cols.map(function (c) { return c.group; }), layer2: cols.map(function (c) { return c.label; }),
      rows: res.rows.map(function (r) { return cols.map(function (c) { return r[c.idx] === undefined ? null : r[c.idx]; }); }) };
  }

  /* Editable texts (docs/content/remarks.txt); the defaults below are used if the file cannot be read. */
  var remarks = {
    notes: [
      ["SSUG", "Small Subunit Group"], ["LSUG", "Large Subunit Group"],
      ["STPUG", "Small Tertiary Planning Unit Group"], ["LTPUG", "Large Tertiary Planning Unit Group"],
      ["DCD", "District Council District"],
      ["1st (most well-off) to 10th (least well-off)", "Frequency distribution of study households by decile"],
      ["Mean GHESI decile", "Mean decile of study households in the geographical unit"]
    ]
  };
  function parseRemarks(text) {
    var out = {}, key = null;
    String(text).replace(/\r/g, "").split("\n").forEach(function (line) {
      var m = /^\[([^\]]+)\]\s*$/.exec(line);
      if (m) { key = m[1].trim(); out[key] = []; return; }
      if (key === null || /^\s*#/.test(line)) return;
      out[key].push(line);
    });
    var res = {};
    Object.keys(out).forEach(function (k) {
      var lines = out[k];
      if (k === "notes" || k === "levels") {
        res[k] = lines.filter(function (l) { return l.indexOf("|") > 0; }).map(function (l) {
          var i = l.indexOf("|"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
        });
      } else if (k.indexOf("example.") === 0) {
        res[k] = lines.map(function (l) { return l.trim(); }).filter(Boolean); /* one example record per line */
      } else {
        res[k] = lines.join("\n").split(/\n\s*\n/).map(function (p) { return p.replace(/\s*\n\s*/g, " ").trim(); }).filter(Boolean);
      }
    });
    return res;
  }

  function buildHead(mode, inHead, system) {
    var h = inHead.concat(leadHead(mode, system));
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
              if (col.tpu === undefined && (col.stpug !== undefined || col.ltpug !== undefined)) { /* TPU = first three digits of the Subunit code */
                hasTPU = true;
                tpu[code.slice(0, 3)] = { stpug: col.stpug !== undefined ? idStr(r[col.stpug]) : null, ltpug: col.ltpug !== undefined ? idStr(r[col.ltpug]) : null };
              }
              su[code] = { n: col.suName !== undefined ? idStr(r[col.suName]) : null,
                stpug: col.stpug !== undefined ? idStr(r[col.stpug]) : null, ltpug: col.ltpug !== undefined ? idStr(r[col.ltpug]) : null,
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

  /* ---------- custom data file (optional Excel file with sheets DC, LTPUG, STPUG, LSUG, SSUG) ---------- */
  function parseUnrounded(wb, XLSX) {
    var out = {}, counts = {}, SHEETS = { dc: "dc", dcd: "dc", ltpug: "ltpug", stpug: "stpug", lsug: "lsug", ssug: "ssug" };
    wb.SheetNames.forEach(function (sn) {
      var lvl = SHEETS[sn.trim().toLowerCase()];
      if (!lvl) return;
      var rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: true });
      var o = lvl === "dc" ? 0 : 1; /* DC sheet: name, then figures; other sheets: ID, name, then figures */
      var map = {}, n = 0;
      rows.forEach(function (r) {
        var key = r[0] === null || r[0] === undefined ? "" : String(r[0]).trim();
        if (!key || key === "Overall") return;
        var d = [], ok = true;
        for (var i = 0; i < 10; i++) { var v = r[1 + o + i]; if (typeof v !== "number") { ok = false; break; } d.push(v); }
        if (!ok) return; /* heading rows */
        var num = function (v) { return typeof v === "number" ? v : null; };
        map[lvl === "dc" ? key.toLowerCase() : key] = { d: d, m: num(r[11 + o]), c: r[12 + o] === null || r[12 + o] === undefined ? null : String(r[12 + o]), p: num(r[13 + o]), h: num(r[14 + o]) };
        n++;
      });
      out[lvl] = map; counts[lvl] = n;
    });
    return { map: out, counts: counts, total: Object.keys(counts).reduce(function (t, k) { return t + counts[k]; }, 0) };
  }

  /* ---------- output files ---------- */
  function resultSheet(res, v) {
    var XLSX = root.XLSX;
    var ws = XLSX.utils.aoa_to_sheet([v.layer1.map(function (g, i) { return g === null ? v.layer2[i] : g; }), v.layer2.map(function (l, i) { return v.layer1[i] === null ? null : l; })].concat(v.rows));
    var merges = [], n = v.cols.length;
    for (var q = 0; q < n; q++) {
      if (v.layer1[q] === null) { merges.push({ s: { r: 0, c: q }, e: { r: 1, c: q } }); continue; }
      var q2 = q; while (q2 + 1 < n && v.layer1[q2 + 1] === v.layer1[q]) q2++;
      if (q2 > q) merges.push({ s: { r: 0, c: q }, e: { r: 0, c: q2 } });
      q = q2;
    }
    ws["!merges"] = merges;
    var range = XLSX.utils.decode_range(ws["!ref"]);
    for (var c = 0; c <= range.e.c; c++) {
      var fmt = v.cols[c].type === "dec" ? "0.0%" : v.cols[c].type === "mean" ? "0.0" : null;
      if (!fmt) continue;
      for (var r = 2; r <= range.e.r; r++) {
        var cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
        if (cell && cell.t === "n") cell.z = fmt;
      }
    }
    ws["!cols"] = v.cols.map(function (c) { /* wide enough for every heading (two lines at most), based on the GHESI Data Download file */
      var t = c.type, L = String(c.label).length;
      if (t === "dec") return { wch: 12 };
      if (t === "mean") return { wch: 13 };
      if (t === "id") return { wch: 20 };
      if (t === "name") return { wch: 45 };
      return { wch: c.label === "Status" ? 40 : Math.min(Math.max(L + 3, 12), 40) };
    });
    ws["!rows"] = [{ hpt: 18 }, { hpt: 28 }];
    /* formatting as in the GHESI Data Download files: Times New Roman 10, thin borders, bold centred headings */
    var thin = { style: "thin", color: { rgb: "000000" } }, border = { top: thin, bottom: thin, left: thin, right: thin };
    for (var rr = 0; rr <= range.e.r; rr++) for (var cc = 0; cc <= range.e.c; cc++) {
      var ref = XLSX.utils.encode_cell({ r: rr, c: cc }), cl = ws[ref];
      if (!cl) cl = ws[ref] = { t: "s", v: "" }; /* empty and merged cells keep their borders */
      var head = rr < 2;
      cl.s = { font: { name: "Times New Roman", sz: 10, bold: head }, border: border,
        alignment: head ? { horizontal: "center", vertical: "center", wrapText: true } : { vertical: "center" } };
    }
    return ws;
  }
  function buildWorkbook(res, sel) {
    var XLSX = root.XLSX, v = viewOf(res, sel);
    var notes = [["GHESI 2021 Lookup Tool – notes"], [""], ["Lookup type", res.modeLabel], ["Generated", new Date().toLocaleString("en-GB")], ["Data source", res.unrounded ? "Custom GHESI data file supplied by the user (" + res.unrounded + ")" : "Published GHESI Data Download files"], [""]].concat(remarks.notes);
    var wn = XLSX.utils.aoa_to_sheet(notes);
    wn["!cols"] = [{ wch: 44 }, { wch: 110 }];
    Object.keys(wn).forEach(function (k) { if (k.charAt(0) !== "!") wn[k].s = { font: { name: "Times New Roman", sz: 10, bold: k === "A1" }, alignment: { vertical: "top", wrapText: true } }; });
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, resultSheet(res, v), "Result");
    XLSX.utils.book_append_sheet(wb, wn, "Notes");
    return wb;
  }
  function buildCSV(res, sel) {
    var v = viewOf(res, sel);
    var esc = function (x) {
      if (x === null || x === undefined) return "";
      var s = String(x);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return "\ufeff" + [v.head].concat(v.rows).map(function (r) { return r.map(esc).join(","); }).join("\r\n");
  }

  var api = { checkCoord: checkCoord, numsFromLine: numsFromLine, normSU: normSU, normTPU: normTPU, locate: locate,
    matchCoord: matchCoord, matchSU: matchSU, matchTPU: matchTPU, buildRow: buildRow, buildHead: buildHead,
    parseLookup: parseLookup, buildWorkbook: buildWorkbook, buildCSV: buildCSV, outputColumns: outputColumns, viewOf: viewOf, parseRemarks: parseRemarks, remarks: remarks, EXACT: EXACT, data: data, HK1980: HK1980 };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ================= UI ================= */
  var $ = function (id) { return document.getElementById(id); };
  var state = { mode: "coord", system: "wgs84", source: "paste", file: null, last: null, sel: {} };
  var rx = {};

  var TEXT = {
    coord: {
      wgs84: { a: "Latitude", b: "Longitude", ex: "22.2853, 114.1588\n22.2793, 114.1613\n22.2759, 114.1503\n22.2945, 114.1727", exNote: "",
        hint: "One point per line: <b>Latitude, Longitude</b> in decimal degrees (e.g. <code>22.2853, 114.1588</code>). Commas, tabs or spaces may separate the values." },
      hk1980: { a: "Northing", b: "Easting", ex: "816268, 834405\n815604, 834663\n815227, 833529\n817287, 835838", exNote: "",
        hint: "One point per line: <b>northing, easting</b> in metres (e.g. <code>816268, 834405</code>). Commas, tabs or spaces may separate the values." }
    },
    su: { a: "Subunit", ex: "11101\n11102\n113/24\n212/01\n652/01", hint: "One SU code per line, as <code>11101</code> or <code>111/01</code>." },
    addr: { a: "Address", ex: "Two International Finance Centre, 8 Finance Street, Central\nBank of China Tower, 1 Garden Road, Central\nPeak Tower, 128 Peak Road\nHong Kong Space Museum, 10 Salisbury Road",
      exNote: "",
      hint: "One address per line, in English or Chinese, with the building name or the street number and street name (e.g. <code>Two International Finance Centre, 8 Finance Street, Central</code>). A maximum of 1,000 addresses can be looked up per run.",
      intro: "Obtain the GHESI decile distributions across 5 levels of geographical units from a list of addresses. Each address is sent to the Address Lookup Service of the Government of the Hong Kong Special Administrative Region to find its location; the Excel or CSV file itself is not uploaded." },
    tpu: { a: "Tertiary Planning Unit", ex: "111\n112\n113\n114\n115", hint: "One 3-digit TPU code per line (e.g. <code>111</code>)." }
  };
  var MODE_LABEL = { coord: "Geocode", su: "Subunit (SU)", tpu: "Tertiary Planning Unit (TPU)", addr: "Address" };
  var OUT_NOTE = {
    coord: "Output: SSUG, LSUG, STPUG, LTPUG and District Council district.",
    su: "Output: Small Subunit Group (SSUG) and Large Subunit Group (LSUG).",
    tpu: "Output: Small Tertiary Planning Unit Group (STPUG) and Large Tertiary Planning Unit Group (LTPUG).",
    addr: "Output: SSUG, LSUG, STPUG, LTPUG and District Council district."
  };

  function txt() { return state.mode === "coord" ? TEXT.coord[state.system] : TEXT[state.mode]; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function renumber() {
    var n = 0;
    document.querySelectorAll("main .step").forEach(function (s) {
      if (s.classList.contains("hidden")) return;
      s.querySelector(".stepnum").textContent = ++n;
    });
  }

  function renderOut() { /* "Output level" box with one chip per level, DCD first and SSUG last */
    $("out-note").innerHTML = '<span class="out-label">Output level</span>' + MODE_LEVELS[state.mode].slice().reverse().map(function (l) {
      return '<span class="out-chip">' + esc(LEVEL_FULL[l]) + ' (' + esc(LEVEL_LABEL[l]) + ')</span>';
    }).join("");
  }

  function refresh() {
    var t = txt();
    document.querySelectorAll(".tab").forEach(function (b) { b.setAttribute("aria-selected", b.dataset.mode === state.mode ? "true" : "false"); });
    $("step-system").classList.toggle("hidden", state.mode !== "coord");
    renderOut();
    var intro = rx["intro." + state.mode] || (TEXT[state.mode] && TEXT[state.mode].intro ? [TEXT[state.mode].intro] : null) || rx.intro; /* intro per tab; [intro] is the fallback */
    if (intro) $("intro-main").textContent = intro.join(" ");
    document.querySelectorAll("input[name=system]").forEach(function (r) { r.checked = r.value === state.system; r.closest(".choice").classList.toggle("on", r.checked); });
    document.querySelectorAll("input[name=source]").forEach(function (r) { r.checked = r.value === state.source; r.closest(".choice").classList.toggle("on", r.checked); });
    $("paste-box").classList.toggle("off", state.source !== "paste");
    $("paste-box").setAttribute("aria-hidden", state.source !== "paste");
    $("upload-box").classList.toggle("off", state.source !== "upload");
    $("upload-box").setAttribute("aria-hidden", state.source !== "upload");
    $("step-cols").classList.toggle("hidden", !(state.source === "upload" && state.file));
    renumber();
    $("paste-hint").innerHTML = t.hint;
    $("input").placeholder = t.ex;
    $("ex-note").textContent = t.exNote || "";
    $("mode-title").textContent = { coord: "Lookup by Geocode", su: "Lookup by Subunit (SU)", tpu: "Lookup by Tertiary Planning Unit (TPU)", addr: "Lookup by Address" }[state.mode];
    checkLookup();
    $("col-b-wrap").classList.toggle("hidden", state.mode !== "coord");
    $("col-a-label").textContent = t.a + " column";
    $("col-b-label").textContent = (t.b || "") + " column";
    if (state.file) fillColumns();
    clearResults();
  }

  function clearResults() {
    state.last = null;
    $("step-results").classList.add("hidden"); renumber();
    $("dl-xlsx").disabled = true; $("dl-csv").disabled = true;
    setStatus("");
    if (!$("run").disabled) $("progress").classList.add("hidden");
  }
  function setStatus(t, bad) { var s = $("status"); s.textContent = t; s.classList.toggle("bad", !!bad); }

  /* ---- upload ---- */
  /* A chosen or dropped file is only held by the browser; the Upload button reads it into memory (nothing is sent or stored anywhere). */
  function selectFile(file) {
    state.pending = file; state.file = null;
    $("drop-sub").textContent = "Selected: " + file.name;
    $("upload-go").classList.remove("hidden"); $("upload-go").disabled = false; $("upload-go").textContent = "Upload"; $("upload-clear").classList.add("hidden");
    $("step-cols").classList.add("hidden"); renumber(); clearResults(); setStatus("");
  }
  function readFile(file) {
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var wb = root.XLSX.read(new Uint8Array(e.target.result), { type: "array", raw: /\.csv$/i.test(file.name) });
        state.file = { name: file.name, wb: wb, sheet: wb.SheetNames[0], hdr: 1 };
        $("hdr-row").value = 1;
        $("file-name").textContent = file.name;
        $("sheet").innerHTML = wb.SheetNames.map(function (s) { return "<option>" + esc(s) + "</option>"; }).join("");
        $("sheet-wrap").classList.toggle("hidden", wb.SheetNames.length < 2);
        $("drop-sub").textContent = "Uploaded: " + file.name + " (" + sheetTable().data.length + " data rows read)";
        $("upload-go").classList.add("hidden"); $("upload-clear").classList.remove("hidden");
        $("step-cols").classList.remove("hidden");
        renumber();
        fillColumns();
        clearResults();
      } catch (err) { setStatus("The file could not be read: " + err.message, true); $("upload-go").disabled = false; $("upload-go").textContent = "Upload"; }
    };
    reader.readAsArrayBuffer(file);
  }
  function sheetTable() { /* rows of the chosen sheet; the header row is chosen by the user (1 = first row) */
    var ws = state.file.wb.Sheets[state.file.sheet];
    var all = root.XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: true, range: 0 });
    var h = Math.min(Math.max(+state.file.hdr || 1, 1), Math.max(all.length, 1));
    var blank = function (r) { return !r.some(function (v) { return v !== null && String(v).trim() !== ""; }); };
    var width = 0; all.forEach(function (r) { if (r.length > width) width = r.length; });
    var head = (all[h - 1] || []).slice(); while (head.length < width) head.push(null);
    return { all: all, hdr: h, head: head, data: all.slice(h).filter(function (r) { return !blank(r); }), width: width };
  }
  var GUESS = {
    Latitude: /^(lat|latitude|y_?wgs|wgs84_?lat)/i, Longitude: /^(lon|lng|long|longitude|x_?wgs|wgs84_?lon)/i,
    Northing: /^(n|northing|y|hk1980_?n|grid_?n|y_?coord)/i, Easting: /^(e|easting|x|hk1980_?e|grid_?e|x_?coord)/i,
    "Subunit": /^(su|subunit|sub-unit|tpusu|su_?code)/i, "Tertiary Planning Unit": /^(tpu|tertiary|tpu_?code)/i, Address: /^(address|addr|full_?address|premises|location|地址)/i
  };
  function fillColumns() {
    var tb = sheetTable(), head = tb.head;
    var t = txt();
    var opts = head.map(function (h, i) { return "<option value=\"" + i + "\">" + esc(h === null || String(h).trim() === "" ? "Column " + (i + 1) : h) + "</option>"; }).join("");
    $("col-a").innerHTML = opts; $("col-b").innerHTML = opts;
    var pick = function (label, fallback) {
      var re = GUESS[label];
      for (var i = 0; i < head.length; i++) if (re && re.test(String(head[i] || "").trim())) return i;
      return Math.min(fallback, Math.max(head.length - 1, 0));
    };
    $("col-a").value = pick(t.a, 0);
    if (state.mode === "coord") $("col-b").value = pick(t.b, 1);
    $("file-rows").textContent = tb.data.length + " data rows, " + head.length + " columns";
    var letter = function (i) { var n = "", k = i + 1; while (k > 0) { n = String.fromCharCode(65 + (k - 1) % 26) + n; k = Math.floor((k - 1) / 26); } return n; };
    var last = Math.min(tb.all.length, Math.max(8, tb.hdr + 3));
    var html = "<tbody>";
    for (var r = 0; r < last; r++) {
      html += '<tr class="' + (r + 1 === tb.hdr ? "hdrrow" : "") + '"><td>' + (r + 1) + "</td>" + head.map(function (_, i) {
        var v = tb.all[r][i]; return "<td>" + esc(v === null || v === undefined ? "" : v) + "</td>"; }).join("") + "</tr>";
    }
    $("file-preview").innerHTML = html + "</tbody>";
  }

  /* ---- data loading ---- */
  function getJSON(path) {
    return fetch(path).then(function (r) { if (!r.ok) throw new Error(path + " (" + r.status + ")"); return r.json(); });
  }
  function ensureData(mode, onProg) {
    var jobs = [], total = 0, done = 0;
    function tick() { done++; if (onProg) onProg(total ? done / total : 1); }
    function load(path) { total++; return getJSON(path).then(function (d) { tick(); return d; }); }
    if (!data.units) jobs.push(load("data/units.json").then(function (d) { data.units = d; }));
    if ((mode === "coord" || mode === "addr") && !data.geom.dc) jobs.push(getJSON("data/manifest.json").then(function (man) {
      return Promise.all(MATCH_LAYERS.map(function (l) {
        return Promise.all(man[l].map(function (fn) { return load("data/" + fn); })).then(function (parts) {
          data.geom[l] = [].concat.apply([], parts);
        });
      }));
    }));
    if (!data.lookup) jobs.push(
      fetch("data/lookup_table.xlsx").then(function (r) {
        if (!r.ok) throw new Error("LOOKUP");
        return r.arrayBuffer();
      }).then(function (buf) { data.lookup = parseLookup(root.XLSX.read(buf, { type: "array" }), root.XLSX); })
    );
    return Promise.all(jobs).then(function () {
      if (!data.lookup.hasSU) throw new Error("LOOKUP_SU");
      if (mode === "su" && !data.lookup.hasSU) throw new Error("LOOKUP_SU");
      if (mode === "tpu" && !data.lookup.hasTPU) throw new Error("LOOKUP_TPU");
    });
  }

  /* Banner on the SU and TPU tabs when the lookup table has not been added yet. */
  var lookupState = null;
  function checkLookup() {
    var box = $("lookup-alert");
    var show = function (ok) {
      lookupState = ok;
      box.textContent = "The lookup table (docs/data/lookup_table.xlsx) could not be found, so this tab cannot return results.";
      box.classList.toggle("hidden", ok);
    };
    if (lookupState !== null) { show(lookupState); return; }
    fetch("data/lookup_table.xlsx", { method: "HEAD" }).then(function (r) { show(r.ok); }).catch(function () { show(false); });
  }

  /* ---- progress bar ---- */
  var prog = { t0: 0 };
  function fmtTime(s) {
    s = Math.max(0, Math.round(s));
    return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";
  }
  function setProgress(frac, phase) {
    frac = Math.min(1, Math.max(0, frac));
    var pct = Math.round(frac * 100), el = (Date.now() - prog.t0) / 1000;
    $("progress").classList.remove("hidden");
    $("bar-fill").style.width = pct + "%";
    $("pct").textContent = pct + "%";
    $("phase").textContent = phase || "";
    $("eta").textContent = pct >= 100 ? "Completed in " + fmtTime(el) :
      (frac > 0.03 && el > 1 ? "Estimated time remaining: " + fmtTime(el / frac * (1 - frac)) : "Estimating time remaining…");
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
      var tb = sheetTable(), head = tb.head;
      var ca = +$("col-a").value, cb = +$("col-b").value;
      if (state.mode === "coord" && ca === cb) return { error: "Choose two different columns." };
      inHead = head.map(function (h, i) { return h === null || String(h).trim() === "" ? "Column " + (i + 1) : h; });
      tb.data.forEach(function (r) {
        var orig = head.map(function (_, i) { return r[i] === undefined ? null : r[i]; });
        recs.push({ orig: orig, a: r[ca], b: state.mode === "coord" ? r[cb] : null });
      });
    }
    if (state.mode === "addr" && recs.length > ALS_MAX) return { error: "A maximum of 1,000 addresses can be looked up per run (" + recs.length + " found). Split the list and run again." };
    if (!recs.length) return { error: state.source === "paste" ? "Paste at least one line before running (the grey example is only a guide)." : "The file has no data rows." };
    return { recs: recs, inHead: inHead };
  }

  /* ---- run in batches so the page stays responsive ---- */
  function run() {
    var c = collect();
    if (c.error) { setStatus(c.error, true); return; }
    var mode = state.mode, system = state.system;
    $("run").disabled = true; clearResults();
    prog.t0 = Date.now();
    var needLoad = !data.units || !data.lookup || ((mode === "coord" || mode === "addr") && !data.geom.dc);
    var loadShare = needLoad ? 0.5 : 0;
    setStatus("");
    setProgress(0, needLoad ? "Loading boundaries (first run only)…" : "Mapping…");
    ensureData(mode, function (f) { setProgress(f * loadShare, "Loading reference data…"); }).then(function () {
      var head = buildHead(mode, c.inHead, system), rows = [], i = 0, n = c.recs.length;
      setProgress(loadShare, "Mapping " + n + " record" + (n === 1 ? "" : "s") + "…");
      var finish = function () {
        state.last = { system: system, unrounded: data.unr ? data.unrName : null, mode: mode, head: head, rows: rows, inCols: c.inHead.length, modeLabel: MODE_LABEL[mode] };
        render(state.last);
        setProgress(1, "Done");
        $("run").disabled = false;
      };
      if (mode === "addr") { /* addresses are looked up a few at a time */
        var next = 0, done = 0, rowsA = new Array(n), POOL = 5;
        setProgress(loadShare, "Looking up " + n + " address" + (n === 1 ? "" : "es") + "…");
        var worker = function () {
          if (next >= n) return Promise.resolve();
          var k = next++;
          return buildRowAddr(c.recs[k]).then(function (row) {
            rowsA[k] = row; done++;
            setProgress(loadShare + (1 - loadShare) * (done / n), "Mapping… " + done + " of " + n);
          }).then(worker);
        };
        var ws = []; for (var w = 0; w < Math.min(POOL, n); w++) ws.push(worker());
        return Promise.all(ws).then(function () { rows = rowsA; finish(); });
      }
      (function batch() {
        var end = Math.min(i + 200, n);
        for (; i < end; i++) rows.push(buildRow(mode, c.recs[i], system));
        setProgress(loadShare + (1 - loadShare) * (i / n), "Mapping… " + i + " of " + n);
        if (i < n) { setTimeout(batch, 0); return; }
        state.last = { system: system, unrounded: data.unr ? data.unrName : null, mode: mode, head: head, rows: rows, inCols: c.inHead.length, modeLabel: MODE_LABEL[mode] +
          (mode === "coord" ? (system === "wgs84" ? " – Latitude and Longitude (WGS84)" : " – Northing and Easting (HK1980)") : "") };
        render(state.last);
        setProgress(1, "Done");
        $("run").disabled = false;
      })();
    }).catch(function (e) {
      var msg = e.message === "LOOKUP" ? "The lookup table could not be found (docs/data/lookup_table.xlsx)." :
        e.message === "LOOKUP_SU" ? "The lookup table has no Subunit column." :
        e.message === "LOOKUP_TPU" ? "The lookup table has no Small/Large Tertiary Planning Unit Group columns." :
        "Failed to run the lookup: " + e.message;
      $("progress").classList.add("hidden");
      setStatus(msg, true); $("run").disabled = false;
    });
  }

  function curSel() {
    var m = state.last ? state.last.mode : state.mode;
    if (!state.sel[m]) { state.sel[m] = {}; MODE_LEVELS[m].forEach(function (l) { state.sel[m][l] = true; }); }
    return state.sel[m];
  }
  function fmtCell(c, v) {
    if (v === null || v === undefined || v === "") return "";
    if (c.type === "dec" && typeof v === "number") return (v * 100).toFixed(1) + "%";
    if (c.type === "mean" && typeof v === "number") return v.toFixed(1);
    return v;
  }
  function fixHead() { /* column headers sit in their own fixed table above the scrolling body, so the scroll bar starts below them */
    var pv = $("preview"), th = pv.querySelector("thead"), ph = $("phead");
    if (!th) return;
    var cells = pv.querySelectorAll("tbody tr:first-child td");
    if (!cells.length || !cells[0].getBoundingClientRect().width) return;
    var w = Array.prototype.map.call(cells, function (c) { return c.getBoundingClientRect().width; });
    var total = w.reduce(function (x, y) { return x + y; }, 0);
    var cg = "<colgroup>" + w.map(function (x) { return '<col style="width:' + x + 'px">'; }).join("") + "</colgroup>";
    ph.innerHTML = cg; ph.appendChild(th);
    ph.style.tableLayout = "fixed"; ph.style.width = total + "px";
    var cgb = pv.querySelector("colgroup"); if (cgb) cgb.remove();
    pv.insertAdjacentHTML("afterbegin", cg);
    pv.style.tableLayout = "fixed"; pv.style.width = total + "px";
    $("rhead").scrollLeft = $("rbody").scrollLeft;
  }
  function renderTable() {
    var res = state.last, si = res.inCols, sel = curSel();
    var v = viewOf(res, sel);
    var r1 = "", r2 = "", q, n = v.cols.length;
    for (q = 0; q < n; q++) {
      if (v.layer1[q] === null) { r1 += '<th rowspan="2">' + esc(v.layer2[q]) + "</th>"; continue; }
      var q2 = q; while (q2 + 1 < n && v.layer1[q2 + 1] === v.layer1[q]) q2++;
      r1 += '<th class="grp" colspan="' + (q2 - q + 1) + '">' + esc(v.layer1[q]) + "</th>";
      for (var z = q; z <= q2; z++) r2 += "<th" + (v.cols[z].type === "mean" ? ' class="wrapth meanth"' : v.cols[z].type === "dec" ? ' class="wrapth"' : "") + ">" + esc(v.layer2[z]) + "</th>";
      q = q2;
    }
    var html = "<thead><tr>" + r1 + "</tr><tr>" + r2 + "</tr></thead><tbody>";
    v.rows.slice(0, 50).forEach(function (r) {
      html += "<tr>" + r.map(function (x, i) {
        var s = String(x === null ? "" : x);
        var cls = i === si ? (/^Mapped/.test(s) ? "ok" : /^Partly/.test(s) ? "mid" : "bad") : "";
        return "<td" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(fmtCell(v.cols[i], x)) + "</td>";
      }).join("") + "</tr>";
    });
    $("phead").innerHTML = ""; $("preview").style.tableLayout = ""; $("preview").style.width = ""; $("phead").style.width = "";
    $("preview").innerHTML = html + "</tbody>";
    var any = MODE_LEVELS[res.mode].some(function (l) { return sel[l]; });
    $("dl-xlsx").disabled = !any; $("dl-csv").disabled = !any;
    $("preview-note").textContent = any ? (res.rows.length > 50 ? "Showing the first 50 of " + res.rows.length + " rows. " : "") + "The download contains all rows and the same columns as the table above."
      : "Select at least one geographical level.";
    fixHead();
  }
  function render(res) {
    var si = res.inCols;
    var ok = 0, part = 0;
    res.rows.forEach(function (r) { var s = String(r[si]); if (/^Mapped/.test(s)) ok++; else if (/^Partly/.test(s)) part++; });
    var fail = res.rows.length - ok - part;
    $("chips").innerHTML =
      '<span class="chip">Total <b>' + res.rows.length + '</b></span>' +
      '<span class="chip good">Mapped <b>' + ok + '</b></span>' +
      (part ? '<span class="chip mid">Partly mapped <b>' + part + '</b></span>' : "") +
      '<span class="chip ' + (fail ? "badc" : "") + '">Not mapped <b>' + fail + '</b></span>';
    var sel = curSel();
    $("level-boxes").innerHTML = MODE_LEVELS[res.mode].slice().reverse().map(function (l) {
      return '<label><input type="checkbox" data-level="' + l + '"' + (sel[l] ? " checked" : "") + '> ' + LEVEL_FULL[l] + ' (' + LEVEL_LABEL[l] + ')</label>';
    }).join("");
    $("level-boxes").querySelectorAll("input").forEach(function (cb) {
      cb.addEventListener("change", function () { sel[cb.dataset.level] = cb.checked; renderTable(); });
    });
    renderTable();
    $("step-results").classList.remove("hidden"); renumber(); fixHead();
    $("step-results").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function fileBase() {
    var stamp = new Date().toISOString().slice(0, 10);
    return "GHESI_Lookup_" + { coord: "Geocode", su: "SU", tpu: "TPU", addr: "Address" }[state.last.mode] + "_" + stamp;
  }

  /* ---- wire up ---- */
  window.addEventListener("resize", function () { if ($("phead").querySelector("thead")) { var t = $("phead").querySelector("thead"); $("preview").insertBefore(t, $("preview").firstChild); var cg0 = $("preview").querySelector("colgroup"); if (cg0) cg0.remove(); $("preview").style.tableLayout = ""; $("preview").style.width = ""; fixHead(); } });
  $("rbody").addEventListener("scroll", function () { $("rhead").scrollLeft = $("rbody").scrollLeft; });
  var stash = {};
  document.querySelectorAll(".tab").forEach(function (b) {
    b.addEventListener("click", function () {
      if (b.dataset.mode === state.mode) return;
      /* each tab keeps its own pasted text, chosen file and source */
      var cur = state.mode;
      stash[cur] = { text: $("input").value, source: state.source, file: state.file, pending: state.pending,
        dropSub: $("drop-sub").textContent, goHidden: $("upload-go").classList.contains("hidden"), goDisabled: $("upload-go").disabled,
        goText: $("upload-go").textContent, clearHidden: $("upload-clear").classList.contains("hidden"),
        fileName: $("file-name").textContent, sheetHTML: $("sheet").innerHTML, sheetVal: $("sheet").value,
        sheetWrapHidden: $("sheet-wrap").classList.contains("hidden") };
      var n = stash[b.dataset.mode] || { text: "", source: "paste", file: null, pending: null, dropSub: ".xlsx, .xls or .csv", goHidden: true, goDisabled: false, goText: "Upload", clearHidden: true, fileName: "", sheetHTML: "", sheetVal: "", sheetWrapHidden: true };
      state.mode = b.dataset.mode;
      $("input").value = n.text; state.source = n.source; state.file = n.file; state.pending = n.pending; $("file").value = "";
      $("drop-sub").textContent = n.dropSub; $("upload-go").classList.toggle("hidden", n.goHidden); $("upload-go").disabled = n.goDisabled; $("upload-go").textContent = n.goText;
      $("upload-clear").classList.toggle("hidden", n.clearHidden); $("file-name").textContent = n.fileName;
      $("sheet").innerHTML = n.sheetHTML; if (n.sheetVal) $("sheet").value = n.sheetVal; $("sheet-wrap").classList.toggle("hidden", n.sheetWrapHidden);
      refresh();
    });
  });
  document.querySelectorAll("input[name=system]").forEach(function (r) {
    r.addEventListener("change", function () { state.system = r.value; refresh(); });
  });
  document.querySelectorAll("input[name=source]").forEach(function (r) {
    r.addEventListener("change", function () { state.source = r.value; refresh(); });
  });
  $("file").addEventListener("change", function (e) { if (e.target.files[0]) { selectFile(e.target.files[0]); } });
  $("upload-clear").addEventListener("click", function (e) { /* Remove: back to the empty upload box */
    e.stopPropagation(); state.pending = null; state.file = null; $("file").value = "";
    $("drop-sub").textContent = ".xlsx, .xls or .csv"; $("upload-clear").classList.add("hidden"); $("upload-go").classList.add("hidden");
    $("step-cols").classList.add("hidden"); renumber(); clearResults(); setStatus("");
  });
  $("upload-go").addEventListener("click", function (e) { e.stopPropagation(); if (state.pending) { $("upload-go").disabled = true; $("upload-go").textContent = "Uploading…"; readFile(state.pending); } });
  $("pick").addEventListener("click", function (e) { e.stopPropagation(); $("file").click(); });
  $("drop").addEventListener("click", function () { $("file").click(); });
  $("drop").addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } });
  $("file").addEventListener("click", function (e) { e.stopPropagation(); });
  var drop = $("drop");
  ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); }); });
  drop.addEventListener("drop", function (e) { if (e.dataTransfer.files[0]) selectFile(e.dataTransfer.files[0]); });
  /* optional unrounded file: chosen, then loaded into memory by the Upload button (nothing is sent anywhere) */
  var unrPending = null;
  function unrStatus(t, bad) { var e = $("unr-status"); e.textContent = t; e.classList.toggle("bad", !!bad); }
  function unrSelect(f) {
    unrPending = f; $("unr-go").classList.remove("hidden"); $("unr-go").disabled = false; $("unr-go").textContent = "Upload";
    $("unr-clear").classList.add("hidden"); $("unr-sub").textContent = "Selected: " + f.name; unrStatus("Click Upload to use this file.");
  }
  /* Choose file is a label for the hidden input, so the browser opens the dialogue itself; a click elsewhere in the box opens it through the script */
  $("unr-pick").addEventListener("click", function (e) { e.stopPropagation(); });
  $("unr-drop").addEventListener("click", function (e) { if (!e.target.closest("button, label")) $("unr-file").click(); });
  $("unr-drop").addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("unr-file").click(); } });
  $("unr-file").addEventListener("click", function (e) { e.stopPropagation(); });
  $("unr-go").addEventListener("click", function (e) { e.stopPropagation(); });
  $("unr-clear").addEventListener("click", function (e) { e.stopPropagation(); });
  ["dragenter", "dragover"].forEach(function (ev) { $("unr-drop").addEventListener(ev, function (e) { e.preventDefault(); $("unr-drop").classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (ev) { $("unr-drop").addEventListener(ev, function (e) { e.preventDefault(); $("unr-drop").classList.remove("over"); }); });
  $("unr-drop").addEventListener("drop", function (e) { if (e.dataTransfer.files[0]) unrSelect(e.dataTransfer.files[0]); });
  $("unr-file").addEventListener("change", function (e) { if (e.target.files[0]) unrSelect(e.target.files[0]); });
  $("unr-go").addEventListener("click", function () {
    if (!unrPending) return;
    $("unr-go").disabled = true; $("unr-go").textContent = "Uploading…";
    var rd = new FileReader();
    rd.onload = function (ev) {
      try {
        var r = parseUnrounded(root.XLSX.read(new Uint8Array(ev.target.result), { type: "array" }), root.XLSX);
        if (!r.total) throw new Error("no sheets named DC, LTPUG, STPUG, LSUG or SSUG with decile figures were found");
        data.unr = r.map; data.unrName = unrPending.name; $("unr-badge").classList.remove("hidden");
        $("unr-sub").textContent = "Uploaded: " + unrPending.name; unrStatus("Custom data file loaded from " + unrPending.name + ": " + Object.keys(r.counts).map(function (k) { return LEVEL_LABEL[k] + " " + r.counts[k]; }).join(", ") + ". Click \"Run\" to apply.");
        $("unr-go").classList.add("hidden"); $("unr-clear").classList.remove("hidden"); clearResults();
      } catch (err) { unrStatus("The file could not be used: " + err.message, true); $("unr-go").disabled = false; $("unr-go").textContent = "Upload"; }
    };
    rd.readAsArrayBuffer(unrPending);
  });
  $("unr-clear").addEventListener("click", function () {
    data.unr = null; data.unrName = null; unrPending = null; $("unr-badge").classList.add("hidden"); $("unr-file").value = "";
    $("unr-clear").classList.add("hidden"); $("unr-go").classList.add("hidden");
    $("unr-sub").textContent = ".xlsx or .xls"; unrStatus(""); clearResults();
  });
  $("hdr-row").addEventListener("change", function () { if (!state.file) return; var v = Math.max(1, Math.floor(+$("hdr-row").value || 1)); $("hdr-row").value = v; state.file.hdr = v; fillColumns(); clearResults(); });
  $("sheet").addEventListener("change", function () { state.file.sheet = $("sheet").value; fillColumns(); clearResults(); });
  $("col-a").addEventListener("change", clearResults);
  $("col-b").addEventListener("change", clearResults);
  $("run").addEventListener("click", run);
  /* Embedded (e.g. in the ArcGIS dashboard, whose iframe blocks downloads): the button opens this tool in a new tab,
     passes the finished results to it, and that tab downloads the file. */
  function embedded() { try { return root.self !== root.top; } catch (e) { return true; } }
  function saveBlob(blob, name) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function makeFile(fmt) {
    if (fmt === "xlsx") {
      var out = root.XLSX.write(buildWorkbook(state.last, curSel()), { bookType: "xlsx", type: "array", bookSST: true });
      saveBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileBase() + ".xlsx");
    } else saveBlob(new Blob([buildCSV(state.last, curSel())], { type: "text/csv;charset=utf-8" }), fileBase() + ".csv");
  }
  function download(fmt) {
    if (!state.last) return;
    if (!embedded()) { makeFile(fmt); return; }
    var url = root.location.href.split(/[?#]/)[0] + "?download=" + fmt;
    var win = root.open(url, "_blank");
    if (!win) { setStatus("The browser blocked the new tab. Allow pop-ups for this page, then click the button again.", true); return; }
    var payload = { ghesi: "result", fmt: fmt, last: state.last, sel: curSel() };
    var onMsg = function (e) {
      if (e.source !== win || !e.data || e.data.ghesi !== "ready") return;
      win.postMessage(payload, "*"); root.removeEventListener("message", onMsg);
    };
    root.addEventListener("message", onMsg);
  }
  $("dl-xlsx").addEventListener("click", function () { download("xlsx"); });
  $("dl-csv").addEventListener("click", function () { download("csv"); });
  refresh();
  var remarksReady = fetch("content/remarks.txt?ts=" + Date.now(), { cache: "no-store" }).then(function (r) {
    if (!r.ok) throw new Error("remarks"); return r.text();
  }).then(function (t) {
    rx = parseRemarks(t);
    if (rx.notes && rx.notes.length) remarks.notes = rx.notes;
    ["su", "tpu", "addr"].forEach(function (m) { if (rx["example." + m] && rx["example." + m].length) TEXT[m].ex = rx["example." + m].join("\n"); });
    if (rx.levels) rx.levels.forEach(function (p) { /* checkbox names: ABBREVIATION | Full name */
      var k = p[0].toLowerCase(); if (k === "dcd") k = "dc"; /* DCD is accepted as the abbreviation of DC */
      if (LEVEL_FULL[k] !== undefined && p[1]) { LEVEL_FULL[k] = p[1]; LEVEL_LABEL[k] = p[0].trim(); }
    });
    refresh();
    if (rx.footer) $("footer").textContent = rx.footer.join(" ");
    renderOut();
  }).catch(function () { /* built-in texts stay */ });
  /* The new tab: wait for the results from the page that opened it, then download the file. */
  if (/[?&]download=(xlsx|csv)\b/.test(root.location.search) && root.opener && !embedded()) {
    var wantFmt = /[?&]download=(xlsx|csv)\b/.exec(root.location.search)[1];
    Array.prototype.forEach.call(document.body.children, function (el) { el.style.display = "none"; });
    var note = document.createElement("p"); note.id = "dl-msg"; note.style.cssText = "padding:40px 16px;text-align:center;font:16px Arial,sans-serif;color:#2e1a5c";
    note.textContent = "Preparing the download…"; document.body.appendChild(note);
    root.addEventListener("message", function (e) {
      if (e.source !== root.opener || !e.data || e.data.ghesi !== "result" || e.data.fmt !== wantFmt) return;
      remarksReady.then(function () {
        state.last = e.data.last; state.sel[e.data.last.mode] = e.data.sel;
        makeFile(wantFmt);
        $("dl-msg").textContent = "The file has been downloaded. This tab can now be closed.";
      });
    });
    root.opener.postMessage({ ghesi: "ready" }, "*");
  }
  /* "Use a custom GHESI data file (optional)" is closed by default and opened by clicking its heading */
  (function () {
    var hd = $("unr-toggle"), body = $("unr-body");
    var flip = function () { var open = body.classList.toggle("hidden") === false; hd.setAttribute("aria-expanded", open ? "true" : "false"); $("unr-chev").textContent = open ? "\u25B4" : "\u25BE"; };
    hd.addEventListener("click", flip);
    hd.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
  })();
})(typeof window !== "undefined" ? window : globalThis);

