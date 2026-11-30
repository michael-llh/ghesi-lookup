/* GHESI 2021 Lookup Tool – runs entirely in the browser. */
(function (root) {
  "use strict";

  var HK1980 = "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 " +
    "+ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.243648,-1.158828,-1.094246 +units=m +no_defs";

  var LEVEL_LABEL = { ssug: "SSUG", lsug: "LSUG", stpug: "STPUG", ltpug: "LTPUG", dc: "DC" };
  var DECILE_LABEL = ["D1 (most well-off)", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10 (least well-off)"];

  var GEO_LEVELS = ["ssug", "lsug", "stpug", "ltpug", "dc"];
  var data = { units: null, geom: {}, lookup: null, lookupError: null };

  /* ---------- parsing ---------- */
  function lines(text) {
    return text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length; });
  }

  function isLat(v) { return v >= 22.0 && v <= 22.7; }
  function isLon(v) { return v >= 113.7 && v <= 114.6; }
  function isGrid(v) { return v >= 790000 && v <= 875000; }

  function parseCoord(line, order) {
    var nums = (line.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    if (nums.length < 2) return { error: "Two numbers not found" };
    var a = nums[nums.length - 2], b = nums[nums.length - 1];
    if (isLat(a) && isLon(b)) return { type: "Latitude, Longitude", lat: a, lon: b };
    if (isLon(a) && isLat(b)) return { type: "Longitude, Latitude", lat: b, lon: a };
    if (isGrid(a) && isGrid(b)) {
      return order === "NE"
        ? { type: "HK 1980 Grid (N, E)", x: b, y: a }
        : { type: "HK 1980 Grid (E, N)", x: a, y: b };
    }
    return { error: "Not recognised as HK 1980 Grid or Hong Kong latitude/longitude" };
  }

  function normSU(s) {
    var m = s.replace(/\s/g, "").match(/^(\d{3})\/?(\d{2})$/);
    return m ? m[1] + m[2] : null;
  }
  function normTPU(s) {
    var m = s.replace(/\s/g, "").match(/^(\d{3})$/);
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
    var cat = u.c;
    v.push(u.m, cat, u.p, u.h);
    return v.concat(u.d);
  }
  function fmtSU(code) { return code ? code.slice(0, 3) + "/" + code.slice(3) : null; }

  /* ---------- runners ---------- */
  function runCoord(list, order) {
    var head = ["Row", "Input", "Input type", "Easting (HK 1980 Grid)", "Northing (HK 1980 Grid)", "Latitude (WGS 84)", "Longitude (WGS 84)", "Status"];
    GEO_LEVELS.forEach(function (l) { head = head.concat(unitCols(l)); });
    var toGrid = root.proj4 ? root.proj4("EPSG:4326", HK1980) : null;
    var toWgs = root.proj4 ? root.proj4(HK1980, "EPSG:4326") : null;
    var rows = list.map(function (line, i) {
      var p = parseCoord(line, order);
      var base = [i + 1, line];
      if (p.error) return base.concat([null, null, null, null, null, p.error]);
      var x, y, lat, lon;
      if (p.lat !== undefined) { lat = p.lat; lon = p.lon; var g = toGrid.forward([lon, lat]); x = g[0]; y = g[1]; }
      else { x = p.x; y = p.y; var w = toWgs.forward([x, y]); lon = w[0]; lat = w[1]; }
      var ids = {}, miss = [];
      GEO_LEVELS.forEach(function (l) { ids[l] = locate(x, y, data.geom[l]); if (!ids[l]) miss.push(LEVEL_LABEL[l]); });
      var status = miss.length === GEO_LEVELS.length ? "Outside GHESI coverage" :
        miss.length ? "Partly matched (outside " + miss.join(", ") + ")" : "Matched";
      if (ids.ssug && data.units.ssug[ids.ssug] && data.units.ssug[ids.ssug].m === null) status += "; SSUG has no study households";
      var row = base.concat([p.type, Math.round(x * 100) / 100, Math.round(y * 100) / 100,
        Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6, status]);
      GEO_LEVELS.forEach(function (l) { row = row.concat(unitVals(l, ids[l])); });
      return row;
    });
    return { head: head, rows: rows };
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
        rows[h].forEach(function (cell, c) {
          var n = normHead(cell);
          Object.keys(ALIASES).forEach(function (k) { if (col[k] === undefined && ALIASES[k].indexOf(n) >= 0) col[k] = c; });
        });
        if (col.su === undefined && col.tpu === undefined) continue;
        rows.slice(h + 1).forEach(function (r) {
          if (col.su !== undefined) {
            var code = normSU(idStr(r[col.su]) || "");
            if (code) {
              hasSU = true;
              su[code] = { n: col.suName !== undefined ? idStr(r[col.suName]) : null,
                ssug: col.ssug !== undefined ? idStr(r[col.ssug]) : null,
                lsug: col.lsug !== undefined ? idStr(r[col.lsug]) : null };
            }
          }
          if (col.tpu !== undefined) {
            var t = normTPU(idStr(r[col.tpu]) || "");
            if (t && (col.stpug !== undefined || col.ltpug !== undefined)) {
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
  function groupStatus(levels, ids) {
    var bad = levels.filter(function (l) { return ids[l] && !data.units[l][ids[l]]; });
    var none = levels.filter(function (l) { return !ids[l]; });
    var s = "Matched";
    if (none.length) s = "Matched; no " + none.map(function (l) { return LEVEL_LABEL[l]; }).join(", ") + " in lookup table";
    if (bad.length) s = "Matched; " + bad.map(function (l) { return LEVEL_LABEL[l] + " " + ids[l]; }).join(", ") + " not found in GHESI data";
    if (ids.ssug && data.units.ssug[ids.ssug] && data.units.ssug[ids.ssug].m === null) s += "; SSUG has no study households";
    return s;
  }

  function runSU(list) {
    var lv = ["ssug", "lsug"];
    var head = ["Row", "Input", "Status", "SU", "Name of SU"];
    lv.forEach(function (l) { head = head.concat(unitCols(l)); });
    var rows = list.map(function (line, i) {
      var code = normSU(line);
      var s = code ? data.lookup.su[code] : null;
      var status = !code ? "Not a valid SU code" : !s ? "SU not found in lookup table" : groupStatus(lv, s);
      var row = [i + 1, line, status, s ? fmtSU(code) : null, s ? s.n : null];
      lv.forEach(function (l) { row = row.concat(unitVals(l, s ? s[l] : null)); });
      return row;
    });
    return { head: head, rows: rows };
  }

  function runTPU(list) {
    var lv = ["stpug", "ltpug"];
    var head = ["Row", "Input", "Status", "TPU"];
    lv.forEach(function (l) { head = head.concat(unitCols(l)); });
    var rows = list.map(function (line, i) {
      var code = normTPU(line);
      var t = code ? data.lookup.tpu[code] : null;
      var status = !code ? "Not a valid TPU code" : !t ? "TPU not found in lookup table" : groupStatus(lv, t);
      var row = [i + 1, line, status, t ? code : null];
      lv.forEach(function (l) { row = row.concat(unitVals(l, t ? t[l] : null)); });
      return row;
    });
    return { head: head, rows: rows };
  }

  /* ---------- Excel ---------- */
  function buildWorkbook(res, mode) {
    var XLSX = root.XLSX;
    var ws = XLSX.utils.aoa_to_sheet([res.head].concat(res.rows));
    var range = XLSX.utils.decode_range(ws["!ref"]);
    for (var c = 0; c <= range.e.c; c++) {
      var h = res.head[c];
      var fmt = / D\d/.test(h) ? "0.0%" : /mean GHESI decile/.test(h) ? "0.0" : /study (population|households)/.test(h) ? "#,##0" : null;
      if (!fmt) continue;
      for (var r = 1; r <= range.e.r; r++) {
        var cell = ws[XLSX.utils.encode_cell({ r: r, c: c })];
        if (cell && cell.t === "n") cell.z = fmt;
      }
    }
    ws["!cols"] = res.head.map(function (h) { return { wch: Math.min(Math.max(h.length, 10), 40) }; });
    ws["!freeze"] = { xSplit: 2, ySplit: 1 };
    var notes = [
      ["GHESI 2021 Lookup Tool – notes"],
      [""],
      ["Lookup type", mode === "coord" ? "Coordinates" : mode === "su" ? "Subunit (SU)" : "Tertiary Planning Unit (TPU)"],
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
      ["Coordinates", "Latitude and longitude (WGS 84) are converted to HK 1980 Grid (EPSG:2326). Each point is matched by point-in-polygon to the SSUG, LSUG, STPUG, LTPUG and District Council district boundaries (unsimplified)."],
      ["SU and TPU", "SU and TPU codes are matched to groups through the GHESI lookup table."],
      ["Blank values", "Blank statistics indicate an unmatched input or a unit with no study households."]
    ];
    var wn = XLSX.utils.aoa_to_sheet(notes);
    wn["!cols"] = [{ wch: 20 }, { wch: 110 }];
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Result");
    XLSX.utils.book_append_sheet(wb, wn, "Notes");
    return wb;
  }

  var api = { parseLookup: parseLookup, parseCoord: parseCoord, normSU: normSU, normTPU: normTPU, locate: locate,
    runCoord: runCoord, runSU: runSU, runTPU: runTPU, buildWorkbook: buildWorkbook, data: data, HK1980: HK1980 };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------- UI ---------- */
  var mode = "coord", last = null;
  var $ = function (id) { return document.getElementById(id); };
  var EXAMPLES = {
    coord: "22.2819, 114.1586\n835498, 820033\nPoint A\t22.3964\t114.1095\n114.2655, 22.3133",
    su: "11101\n111/02\n113/24\n999/99",
    tpu: "111\n212\n652\n999"
  };

  function setStatus(t) { $("status").textContent = t; }

  function getJSON(path) {
    return fetch(path).then(function (r) { if (!r.ok) throw new Error(path + " (" + r.status + ")"); return r.json(); });
  }
  function ensureData(mode) {
    var jobs = [];
    if (!data.units) jobs.push(getJSON("data/units.json").then(function (d) { data.units = d; }));
    if (mode === "coord") GEO_LEVELS.forEach(function (l) {
      if (!data.geom[l]) jobs.push(getJSON("data/" + l + "_geom.json").then(function (d) { data.geom[l] = d; }));
    });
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

  function render(res) {
    var showIdx = [];
    res.head.forEach(function (h, i) { if (!/ D\d| study /.test(h)) showIdx.push(i); });
    var t = $("preview"), html = "<thead><tr>";
    showIdx.forEach(function (i) { html += "<th>" + esc(res.head[i]) + "</th>"; });
    html += "</tr></thead><tbody>";
    var statusIdx = res.head.indexOf("Status");
    res.rows.slice(0, 20).forEach(function (r) {
      html += "<tr>";
      showIdx.forEach(function (i) {
        var v = r[i] === null || r[i] === undefined ? "" : r[i];
        var bad = i === statusIdx && !/^Matched/.test(String(v));
        html += "<td" + (bad ? ' class="bad"' : "") + ">" + esc(String(v)) + "</td>";
      });
      html += "</tr>";
    });
    t.innerHTML = html + "</tbody>";
    var ok = res.rows.filter(function (r) { return /^Matched/.test(String(r[statusIdx])); }).length;
    $("summary").textContent = ok + " of " + res.rows.length + " rows matched." +
      (res.rows.length > 20 ? " Preview shows the first 20 rows; the Excel file contains all rows." : "") +
      " Decile shares and household counts are included in the Excel file.";
    $("results").classList.remove("hidden");
  }
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  document.querySelectorAll(".tab").forEach(function (b) {
    b.addEventListener("click", function () {
      mode = b.dataset.mode;
      document.querySelectorAll(".tab").forEach(function (x) { x.setAttribute("aria-selected", x === b ? "true" : "false"); });
      document.querySelectorAll("[data-panel]").forEach(function (p) { p.classList.toggle("hidden", p.dataset.panel !== mode); });
      $("results").classList.add("hidden"); $("download").disabled = true; last = null; setStatus("");
    });
  });
  $("example").addEventListener("click", function () { $("input").value = EXAMPLES[mode]; });
  $("run").addEventListener("click", function () {
    var list = lines($("input").value);
    if (!list.length) { setStatus("Paste at least one line."); return; }
    $("run").disabled = true; $("download").disabled = true;
    setStatus(mode === "coord" && !data.geom.ssug ? "Loading boundaries (first run only, about 30 MB)…" : "Running…");
    ensureData(mode).then(function () {
      setTimeout(function () {
        last = { mode: mode, res: mode === "coord" ? runCoord(list, $("order").value) : mode === "su" ? runSU(list) : runTPU(list) };
        render(last.res);
        setStatus("Done.");
        $("download").disabled = false; $("run").disabled = false;
      }, 10);
    }).catch(function (e) {
      var msg = e.message === "LOOKUP" ? "Lookup table not yet added (docs/data/lookup_table.xlsx)." :
        e.message === "LOOKUP_SU" ? "The lookup table has no Subunit column." :
        e.message === "LOOKUP_TPU" ? "The lookup table has no Tertiary Planning Unit column with STPUG/LTPUG columns." :
        "Failed to load reference data: " + e.message;
      setStatus(msg); $("run").disabled = false;
    });
  });
  $("download").addEventListener("click", function () {
    if (!last) return;
    var stamp = new Date().toISOString().slice(0, 10);
    var name = { coord: "Coordinates", su: "SU", tpu: "TPU" }[last.mode];
    root.XLSX.writeFile(buildWorkbook(last.res, last.mode), "GHESI_Lookup_" + name + "_" + stamp + ".xlsx");
  });
})(typeof window !== "undefined" ? window : globalThis);
