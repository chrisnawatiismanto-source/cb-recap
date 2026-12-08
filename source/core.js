// CB recap logic, ported from RekapCB_v3.bas. Runs in the browser and in Node (for checks).
(function (root) {
  'use strict';

  const PEM_HDR = ["Source Sheet", "Customer Type", "Customer Code", "Bill To", "Ship To", "Invoice No", "Inv Date", "DO No", "DO Date", "Area", "City", "Barcode2", "Item", "Category1", "Category2", "Category3", "Sales", "Collector", "Patient Name", "Quantity", "Price", "Total", "Discount", "Before Tax", "Status", "Doctor Code-fnl (OMCode Penagihan)", "Doctor name-fnl (OMName Penagihan)", "cb rate %", "saldo cb", "py voucher", "py date", "status cb"];
  const MAPS = {
    INV1822: ["CustomerType", "CustomerCode", "BillTo", "ShipTo", "InvoiceNo", "InvoiceDate", "DONo / Invoice No", "DODate", "Area", "City", "Barcode", "ItemName", "Category1Description", "Category2Description", "Category3Description", "Sales", "Collector", "PatientName", "Quantity", "Price", "Total", "Discount", "BeforeTax", "Status", "DoctorCode7", "Doctor Name", "% CB", "saldo cb", "pyvch", "pydate", "status budget4"],
    INV2324: ["Customer Type", "Customer Code", "Bill To", "Ship To", "Invoice No", "Inv Date", "DO No", "DO Date", "Area", "City", "Barcode", "Item", "Category1", "Category2", "Category3", "Sales", "Collector", "Patient Name", "Quantity", "Price", "Total", "Discount", "Before Tax", "Status", "Doctor Code-fnl", "Doctor name-fnl", "cb rate %", "saldo cb", "py voucher", "py date", "status cb"],
    INV: ["Customer Type", "Customer Code", "Bill To", "Ship To", "Invoice No", "Inv Date", "DO No", "DO Date", "Area", "City", "Barcode2", "Item", "Category1", "Category2", "Category3", "Sales", "Collector", "Patient Name", "Quantity", "Price", "Total", "Discount", "Before Tax", "Status", "Doctor Code-fnl", "Doctor name-fnl", "cb rate %", "saldo cb", "py voucher", "py date", "status cb"],
    PEN: ["CustomerType", "CustomerCode", "BillTo", "ShipTo", "InvoiceNo", "Invoice Date2", "DONo", "DODate", "Area", "City", "Barcode", "ItemName", "Category1Description", "Category2Description", "Category3Description", "Sales", "Collector", "PatientName", "Quantity", "Price", "Total", "Discount", "Before tax (fnl)", "Status", "OMCode Penagihan", "OMName Penagihan", "Fee %", "Fee cb", "py voucher", "py date", "status cb"],
  };
  // Display order of pemakaian sources, as in the macro.
  const PEM_KINDS = ["INV1822", "INV2324", "INV", "PEN"];

  // Which stored dataset a sheet name feeds. Dated names are matched by pattern.
  const KINDS = [
    { kind: "CBRATE", label: "CB rate (cb rate 2021-2023)", lookup: true, test: n => /^CB ?RATE \d/.test(n) },
    { kind: "PENMAP", label: "OMCode Penagihan (cbratepenagihan1)", lookup: true, test: n => n === "CBRATEPENAGIHAN1" },
    { kind: "PENFEE", label: "Fee Penagihan (cbratepenagihan2)", lookup: true, test: n => n === "CBRATEPENAGIHAN2" },
    { kind: "OMREQ", label: "Doctor code requests (omcode-request)", lookup: true, test: n => /^OMCODE.*REQUEST/.test(n) },
    { kind: "DOCNAME", label: "Doctor names (Doctorcode)", lookup: true, test: n => n === "DOCTORCODE" },
    { kind: "PYLIST", label: "Payments received (PYLIST)", lookup: true, test: n => /^PYLIST/.test(n) },
    { kind: "INV1822", label: "Invoices 2018-2022", test: n => n === "INV18-22" },
    { kind: "INV2324", label: "Invoices 2023-2024", test: n => n === "INV23-24" },
    { kind: "INV", label: "Latest invoices (IN<date>)", test: n => /^IN\d\d[A-Z]{3}\d\d$/.test(n) },
    { kind: "PEN", label: "INV PENAGIHAN", test: n => n === "INV PENAGIHAN" },
    { kind: "PAY", label: "CB payments (2RlzCB)", test: n => /^2RLZCB /.test(n) },
    { kind: "OFF", label: "Invoice offset", test: n => /^INVOFFSET-/.test(n) },
    { kind: "CHK", label: "Check budget (CHKBUD)", test: n => /^CHKBUD-/.test(n) },
  ];
  // Columns the database calculates (like the Excel formulas); a file may or may not have them.
  const FORMULA = {
    INV: ["Doctor Code-fnl", "Doctor name-fnl", "cb rate %", "saldo cb", "py voucher", "py date", "status cb"],
    INV2324: ["saldo cb", "py voucher", "py date", "status cb"],
    PEN: ["Before tax (fnl)", "OMName Penagihan", "Fee %", "Fee cb", "status cb"],
  };
  // Columns kept per kind (null: all). Formula columns and these optional ones may be missing from a file.
  const KEEP = {
    INV1822: MAPS.INV1822, INV2324: [...MAPS.INV2324, "Doctor Code", "Doctor"], INV: [...MAPS.INV, "Doctor Code", "Doctor"],
    PEN: [...MAPS.PEN, "BeforeTax", "cn-total", "cn-dpp", "DoctorCode", "Doctor"],
    PYLIST: ["Inv No", "Payment Doc No", "Payment Date"],
    OFF: ["Doctor Code", "Doctor Name", "Invoice No", "Invoice Date", "Amount"],
    CHK: ["Doctor Code", "Doctor Name", "Sisa budget yg bisa dipakai", "Total unavailable"],
  };
  const OPTIONAL = { PEN: ["py voucher", "py date", "cn-total", "cn-dpp"], OFF: ["Doctor Name"] };
  function kindOf(name) {
    const n = String(name).trim().toUpperCase();
    const k = KINDS.find(k => k.test(n));
    return k ? k.kind : null;
  }

  const normCode = v => (v == null ? "" : String(v).trim().toUpperCase());
  const txt = v => (v == null ? "" : String(v).trim());
  const num = v => (typeof v === "number" && isFinite(v) ? v : 0);
  const pad = n => String(n).padStart(2, "0");
  const isDate = v => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);

  // Read a SheetJS worksheet into {header, rows}; date-formatted numbers become "YYYY-MM-DD" strings.
  function sheetRows(XLSX, ws) {
    const ref = ws["!ref"];
    if (!ref) return { header: [], rows: [] };
    const rg = XLSX.utils.decode_range(ref);
    const dense = ws["!data"] || (Array.isArray(ws[0]) || Array.isArray(ws[rg.s.r]) ? ws : null);
    const cellAt = (r, c) => dense ? (dense[r] && dense[r][c]) : ws[XLSX.utils.encode_cell({ r, c })];
    const val = cell => {
      if (!cell || cell.t === "z" || cell.t === "e") return null;
      if (cell.t === "n" && cell.z && XLSX.SSF.is_date(cell.z)) {
        const d = XLSX.SSF.parse_date_code(cell.v);
        return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : null;
      }
      if (cell.t === "d") { const d = cell.v; return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
      if (cell.t === "b") return null; // macro's Num()/dates ignore booleans; text of TRUE is not needed
      return cell.v;
    };
    const header = [];
    for (let c = rg.s.c; c <= rg.e.c; c++) header.push(txt(val(cellAt(rg.s.r, c))));
    const rows = [];
    for (let r = rg.s.r + 1; r <= rg.e.r; r++) {
      const row = new Array(header.length);
      let any = false;
      for (let c = rg.s.c; c <= rg.e.c; c++) { const v = val(cellAt(r, c)); row[c - rg.s.c] = v; if (v != null) any = true; }
      if (any) rows.push(row);
    }
    return { header, rows };
  }

  function colIdx(header, name, sheet) {
    const i = header.findIndex(h => h.toLowerCase() === name.toLowerCase());
    if (i < 0) throw new Error(`Column '${name}' not found in sheet ${sheet}.`);
    return i;
  }

  // Turn one sheet into stored rows: one object per row, keyed by column name.
  function toObjects(kind, sheetName, header, rows) {
    let cols;
    if (kind === "PAY") {
      for (const n of ["Doctor Code", "CB Date", "Amount", "Doctor Name"]) colIdx(header, n, sheetName);
      cols = header.slice(0, 16).map((h, i) => [h, i]).filter(([h]) => h);
    } else if (KEEP[kind]) {
      const opt = new Set([...(FORMULA[kind] || []), ...(OPTIONAL[kind] || [])]);
      cols = [...new Set(KEEP[kind])].map(n => {
        const i = header.findIndex(h => h.toLowerCase() === n.toLowerCase());
        if (i < 0 && !opt.has(n)) throw new Error(`Column '${n}' not found in sheet ${sheetName}.`);
        return [n, i];
      }).filter(([, i]) => i >= 0);
    } else cols = header.map((h, i) => [h, i]).filter(([h]) => h);
    return rows.map(r => Object.fromEntries(cols.map(([n, i]) => [n, r[i] ?? null])));
  }
  // Stored row (sheet + formula columns) -> the array shape recap() works on.
  function asArray(kind, o, meta) {
    const get = n => o[n] ?? null;
    if (MAPS[kind]) return MAPS[kind].map(get);
    if (kind === "PAY") return ((meta.PAY && meta.PAY.header) || []).slice(0, 16).map(get);
    if (kind === "OFF") return [get("Invoice No"), get("Invoice Date"), num(get("Amount"))];
    if (kind === "CHK") return [txt(get("Doctor Name")), num(get("Sisa budget yg bisa dipakai")), num(get("Total unavailable"))];
    return null;
  }

  // Build the recap for one code. recs: [{kind, d}], meta: {PAY: {sheet, header}, ...}
  function recap(code, recs, meta) {
    code = normCode(code);
    const by = k => recs.filter(r => r.kind === k).map(r => r.d);
    let docName = "";
    // Payment
    const payHdr = (meta.PAY && meta.PAY.header) ? meta.PAY.header.slice(0, 16) : [];
    const pd = payHdr.findIndex(h => h.toLowerCase() === "cb date"), pa = payHdr.findIndex(h => h.toLowerCase() === "amount"),
      pn = payHdr.findIndex(h => h.toLowerCase() === "doctor name");
    const payRows = []; let payTot = 0, pay1820 = 0;
    for (const d of by("PAY")) {
      if (!docName) docName = txt(d[pn]);
      const dt = d[pd];
      if (!isDate(dt)) continue;
      if (dt >= "2021-01-01") { payRows.push(d); payTot += num(d[pa]); }
      else pay1820 += num(d[pa]); // every payment up to 31 Dec 2020
    }
    // pemakaian
    const pem = []; let has1820 = false, s1820 = 0;
    const piv = new Map(), yrs = new Set();
    for (const k of PEM_KINDS) {
      const sheet = meta[k] ? meta[k].sheet : k;
      for (const d of by(k)) {
        if (k === "INV1822" && !(isDate(d[5]) && d[5] >= "2021-01-01")) {
          has1820 = true; s1820 += num(d[27]);
          if (!docName) docName = txt(d[25]);
          continue;
        }
        const row = [sheet, ...d];
        pem.push(row);
        if (!docName) docName = txt(row[26]);
        const st = txt(row[4]) || "(blank)";
        const yr = isDate(row[6]) ? row[6].slice(0, 4) : "(no date)";
        if (!piv.has(st)) piv.set(st, new Map());
        const m = piv.get(st); m.set(yr, (m.get(yr) || 0) + num(row[28])); yrs.add(yr);
      }
    }
    const cmp = (a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
    const years = [...yrs].sort(cmp), shipTos = [...piv.keys()].sort(cmp);
    let gt = 0;
    const pivRows = shipTos.map(st => {
      const m = piv.get(st), vals = years.map(y => m.has(y) ? m.get(y) : null);
      const tot = vals.reduce((a, v) => a + (v || 0), 0); gt += tot;
      return { shipTo: st, vals, total: tot };
    });
    const colTot = years.map((y, j) => pivRows.reduce((a, r) => a + (r.vals[j] || 0), 0));
    // offset
    const offRows = by("OFF"); const offTot = offRows.reduce((a, d) => a + num(d[2]), 0);
    // chkbud
    const chk = by("CHK"); let avail = 0, unav = 0;
    for (const d of chk) { avail += d[1]; unav += d[2]; if (!docName) docName = d[0]; }
    const net = s1820 - pay1820;
    const saldo = net + gt - payTot - offTot;
    const found = payRows.length || pem.length || has1820 || offRows.length || chk.length || recs.length;
    return {
      code, docName, found: !!found,
      payHdr, payRows, payTot, pay1820, payAmtCol: pa,
      pem, has1820, s1820, net,
      years, pivRows, colTot, gt,
      offRows, offTot, saldo,
      chkCount: chk.length, avail, unav, diff: saldo - avail - unav,
      sheets: Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, v.sheet])),
    };
  }

  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function stamp(dt) { return pad(dt.getDate()) + MON[dt.getMonth()] + String(dt.getFullYear()).slice(2); }
  function fileName(r, dt) {
    return (r.code + "_" + r.docName + "_" + stamp(dt)).replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 150) + ".xlsx";
  }

  // GRAND TOTAL row for the pemakaian sheet: sums of the amount columns.
  function pemTotal(pem) {
    const sumCols = new Set(["Quantity", "Total", "Discount", "Before Tax", "saldo cb"]);
    return PEM_HDR.map((h, j) => j === 0 ? "GRAND TOTAL" : sumCols.has(h) ? pem.reduce((a, r) => a + num(r[j]), 0) : undefined);
  }

  // Excel workbook (values only) with the same three sheets as the macro.
  function toWorkbook(XLSX, r, dt) {
    const dateRow = row => row.map(v => isDate(v) ? new Date(v + "T00:00:00Z") : v);
    const S = [];
    S.push(["Doctor Code", r.code], ["Doctor Name", r.docName], ["Source data updated since", Object.values(r.sheets).join(", ")],
      ["Date extracted", `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`], []);
    S.push(["A. NET SALDO CB up to 31 Dec 2020", r.net, r.has1820 ? undefined : `(no invoices before 2021 in ${r.sheets.INV1822 || "INV18-22"}; payments up to 31 Dec 2020 only)`], []);
    S.push(["B. PEMAKAIAN (saldo cb)"], ["Ship To", ...r.years, "Total"]);
    for (const p of r.pivRows) S.push([p.shipTo, ...p.vals.map(v => v == null ? undefined : v), p.total]);
    S.push(["GRAND TOTAL", ...r.colTot, r.gt], []);
    S.push(["C. DEDUCTIONS"], ["Payment grand total (CB Date from 1 Jan 2021)", -r.payTot]);
    const offName = r.sheets.OFF || "INVOFFSET";
    if (r.offRows.length) {
      S.push([`Invoice offset (${offName}):`], ["Invoice No", "Amount", "Invoice Date"]);
      for (const o of r.offRows) S.push([o[0], -num(o[2]), o[1]]);
      S.push(["Total invoice offset", -r.offTot]);
    } else S.push([`Invoice offset (${offName})`, 0]);
    S.push([], ["D. SALDO"], ["Net up to 31 Dec 2020", r.net], ["+ Pemakaian", r.gt], ["- Payment", -r.payTot], ["- Invoice offset", -r.offTot], ["SALDO", r.saldo], []);
    const chkName = r.sheets.CHK || "CHKBUD";
    if (r.live) {
      S.push(["E. CROSS CHECK (CHKBUD calculated live from the current data)"],
        ["Available (Sisa budget yg bisa dipakai)", r.live.avail], ["Unavailable (Total unavailable)", r.live.unav],
        ["Available + Unavailable", r.live.avail + r.live.unav], ["Difference (SALDO - Available - Unavailable)", r.saldo - r.live.avail - r.live.unav]);
      S.push([`Uploaded ${chkName}: Available`, r.chkCount ? r.avail : undefined], [`Uploaded ${chkName}: Unavailable`, r.chkCount ? r.unav : undefined]);
    } else S.push([`E. CROSS CHECK (${chkName})`]);
    if (r.live) {} else if (r.chkCount) {
      S.push(["Available (Sisa budget yg bisa dipakai)", r.avail], ["Unavailable (Total unavailable)", r.unav],
        ["Available + Unavailable", r.avail + r.unav], ["Difference (SALDO - Available - Unavailable)", r.diff]);
      if (r.chkCount > 1) S.push([`Note: code appears ${r.chkCount} times in ${chkName}; amounts summed`]);
    } else S.push([`Not found in ${chkName}`]);

    const wb = XLSX.utils.book_new();
    const opts = { cellDates: true, dateNF: "dd-mmm-yy" };
    const s = XLSX.utils.aoa_to_sheet(S.map(dateRow), opts); s["!cols"] = [{ wch: 48 }, { wch: 16 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, s, "Summary");
    const payTotRow = new Array(16).fill(undefined); payTotRow[0] = "GRAND TOTAL"; if (r.payAmtCol >= 0) payTotRow[r.payAmtCol] = r.payTot;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([r.payHdr, ...r.payRows.map(dateRow), payTotRow], opts), "Payment");
    const pemWs = XLSX.utils.aoa_to_sheet([PEM_HDR, ...r.pem.map(dateRow), pemTotal(r.pem)], opts);
    const rc = PEM_HDR.indexOf("cb rate %");
    for (let i = 1; i <= r.pem.length; i++) { const cell = pemWs[XLSX.utils.encode_cell({ r: i, c: rc })]; if (cell && cell.t === "n") cell.z = "0.00%"; }
    XLSX.utils.book_append_sheet(wb, pemWs, "pemakaian");
    return wb;
  }

  // Live CHKBUD, same formulas as the CHKBUD sheet: parts = saldo_parts() rows {code, item, amt}.
  function chkbudRow(m, years) {
    const g = k => m.get(k) || 0;
    const a1 = g("available18-20"), a2 = g("available21-22"), ap = g("available penagihan2020") + g("available penagihan2021") + g("available penagihan2022");
    let pay22 = 0; for (const [k, v] of m) { const y = /^pay(\d{4})$/.exec(k); if (y && +y[1] <= 2022) pay22 += v; }
    let sisa = a1 + a2 + ap - pay22;
    const cells = [a1, a2, ap, a1 + a2 + ap, pay22, sisa];
    for (const y of years) { const av = g("available" + y), apy = g("available penagihan" + y), t = sisa + av + apy, py = g("pay" + y); sisa = t - py; cells.push(av, apy, t, py, sisa); }
    const off = g("offset"), avail = sisa - off, uns = years.map(y => g("unavailable" + y)), up = g("unavailable penagihan");
    const unav = uns.reduce((a, v) => a + v, 0) + up;
    cells.push(off, avail, ...uns, up, unav, sisa + unav);
    return { cells, avail, unav };
  }
  function chkbudYears(parts, thisYear) {
    let maxY = thisYear;
    for (const p of parts) { const y = /(\d{4})$/.exec(p.item || ""); if (y && +y[1] > maxY && +y[1] < 2100) maxY = +y[1]; }
    const years = []; for (let y = 2023; y <= maxY; y++) years.push(y);
    return years;
  }
  function chkbudMap(parts) {
    const by = new Map();
    for (const p of parts) { if (!p.code) continue; const m = by.get(p.code) || new Map(); by.set(p.code, m); m.set(p.item, (m.get(p.item) || 0) + Number(p.amt)); }
    return by;
  }
  // uploaded: Map code -> {name, avail, unav} from the uploaded CHKBUD sheet; names: Map code -> doctor name.
  function chkbud(parts, names, uploaded, thisYear) {
    const years = chkbudYears(parts, thisYear), by = chkbudMap(parts);
    for (const c of uploaded.keys()) if (!by.has(c)) by.set(c, new Map());
    const head = ["Doctor Code", "Doctor Name", "available18-20", "available21-22", "available penagihan 20-22", "Total saldo available", "Payment sd 31Dec22", "Sisa saldo available per 31 Dec22"];
    for (const y of years) head.push("available" + y, "available penagihan" + y, "Total available " + y, "Payment " + y, "Sisa saldo available " + y);
    head.push("OS AR (inv pribadi Doctor)", "Sisa budget yg bisa dipakai", ...years.map(y => "unavailable" + y), "unavailable penagihan", "Total unavailable", "Total Saldo (avail+unavail)",
      "Uploaded CHKBUD: Sisa budget", "Uploaded CHKBUD: Total unavailable", "Difference vs uploaded CHKBUD");
    const rows = [...by.keys()].sort().map(code => {
      const r = chkbudRow(by.get(code), years), u = uploaded.get(code);
      const name = (u && u.name) || names.get(code) || "";
      return { code, cells: [code, name, ...r.cells, u ? u.avail : null, u ? u.unav : null, u ? (r.avail - u.avail) + (r.unav - u.unav) : null] };
    });
    return { head, rows, years };
  }
  function chkbudOne(parts, code, thisYear) {
    const m = chkbudMap(parts.filter(p => p.code === code)).get(code);
    return m ? chkbudRow(m, chkbudYears(parts, thisYear)) : { avail: 0, unav: 0 };
  }

  root.CB = { KINDS, FORMULA, KEEP, kindOf, sheetRows, toObjects, asArray, recap, toWorkbook, fileName, PEM_HDR, normCode, chkbud, chkbudOne, pemTotal };
})(typeof window !== "undefined" ? window : globalThis);
