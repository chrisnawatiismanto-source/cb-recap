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
  // PEN: OMCode Penagihan may be missing (raw report); the formula then falls back to DoctorCode.
  const OPTIONAL = { PEN: ["py voucher", "py date", "cn-total", "cn-dpp", "OMCode Penagihan"], OFF: ["Doctor Name"] };
  // Column names of the raw system reports -> the names the stored sheets use.
  const RAW = {
    INV: { "Barcode": "Barcode2" },
    PEN: { "Customer Type": "CustomerType", "Customer Code": "CustomerCode", "Bill To": "BillTo", "Ship To": "ShipTo",
      "Invoice No": "InvoiceNo", "Inv Date": "Invoice Date2", "DO No": "DONo", "DO Date": "DODate", "Item": "ItemName",
      "Category1": "Category1Description", "Category2": "Category2Description", "Category3": "Category3Description",
      "Patient Name": "PatientName", "Before Tax": "BeforeTax", "Doctor Code": "DoctorCode" },
  };
  function kindOf(name) {
    const n = String(name).trim().toUpperCase();
    const k = KINDS.find(k => k.test(n));
    return k ? k.kind : null;
  }

  const normCode = v => (v == null ? "" : String(v).trim().toUpperCase());
  const txt = v => (v == null ? "" : String(v).trim());
  const num = v => (typeof v === "number" && isFinite(v) ? v : 0);
  const pad = n => String(n).padStart(2, "0");
  const NO_END = "9999-12-31";   // an end date that never passes; shown as "no end"
  const isDate = v => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);

  // Date columns whose cells were not formatted as dates hold Excel's day number (45786); 20000-79999 = years 1954-2118.
  const DATECOL = /date|start|end|validity/i;
  const dayToIso = (col, v) => (typeof v === "number" && v >= 20000 && v < 80000 && DATECOL.test(col)
    ? new Date(Date.UTC(1899, 11, 30 + Math.floor(v))).toISOString().slice(0, 10) : v);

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
      if (cell.t === "s" && /^\s*no end\s*$/i.test(cell.v)) return NO_END;
      return cell.v;
    };
    const header = [];
    for (let c = rg.s.c; c <= rg.e.c; c++) header.push(txt(val(cellAt(rg.s.r, c))));
    const rows = [];
    for (let r = rg.s.r + 1; r <= rg.e.r; r++) {
      const row = new Array(header.length);
      let any = false;
      for (let c = rg.s.c; c <= rg.e.c; c++) { const v = dayToIso(header[c - rg.s.c], val(cellAt(r, c))); row[c - rg.s.c] = v; if (v != null) any = true; }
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
    const out = rows.map(r => Object.fromEntries(cols.map(([n, i]) => [n, r[i] ?? null])));
    // OFF: the table's total row (SUBTOTAL under Amount) is not an invoice
    return kind === "OFF" ? out.filter(o => o["Invoice No"] != null || o["Doctor Code"] != null) : out;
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

  // ---------- Styled Excel (ExcelJS): Arial 10, dd-mmm-yy dates, number and % formats ----------
  const FONT = { name: "Arial", size: 10 };
  const fillOf = argb => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
  const YELLOW = fillOf("FFFFFF00"), GREEN = fillOf("FFC6EFCE"), ORANGE = fillOf("FFFFD8A8");
  const THIN = { style: "thin" }, BOX = { top: THIN, left: THIN, bottom: THIN, right: THIN };
  const PCT_COLS = /^(cb rate %|Cb rate|Fee %|Fee|% CB)$/;
  const xlVal = v => v === undefined || v === "" ? null : v === NO_END ? "no end" : isDate(v) ? new Date(v + "T00:00:00Z") : v;
  // Number format for a value in a column: % columns, dates, whole numbers, decimals.
  function numFmt(head, colVals) {
    if (PCT_COLS.test(head || "")) return "0.00%";
    if (colVals.some(v => v instanceof Date)) return "dd-mmm-yy";
    return colVals.every(v => typeof v !== "number" || Number.isInteger(Math.round(v * 1e6) / 1e6)) ? "#,##0" : "#,##0.00";
  }
  // A plain table sheet: bold frozen header row; the last row is a GRAND TOTAL when opts.total.
  function addTable(wb, name, head, rows, opts = {}) {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    const data = rows.map(r => head.map((h, j) => xlVal(r[j])));
    ws.addRow(head); data.forEach(r => ws.addRow(r));
    head.forEach((h, j) => {
      const col = ws.getColumn(j + 1), vals = data.map(r => r[j]);
      col.numFmt = numFmt(h, vals);
      const len = Math.max(String(h).length, ...vals.slice(0, 500).map(v => v instanceof Date ? 9 : v == null ? 0 : typeof v === "number" ? 14 : String(v).length));
      col.width = Math.min(Math.max(len + 2, 8), 50);
    });
    ws.eachRow({ includeEmpty: true }, (row, i) => row.eachCell({ includeEmpty: true }, c => { c.font = FONT; }));
    ws.getRow(1).eachCell(c => { c.font = { ...FONT, bold: true }; });
    if (opts.total && data.length) {
      const row = ws.getRow(data.length + 1);
      for (let j = 1; j <= head.length; j++) { const c = row.getCell(j); c.font = { ...FONT, bold: true }; c.fill = YELLOW; }
    }
    return ws;
  }

  // Recap workbook: Summary (sections A-E), Payment and pemakaian, like the macro.
  function toExcel(ExcelJS, r, dt) {
    const S = [];   // { cells, st }: st = label | title | head | box | total | avail | unav | bold
    const add = (cells, st) => S.push({ cells, st });
    add(["Doctor Code", r.code], "label"); add(["Doctor Name", r.docName], "label");
    add(["Source data updated since", Object.values(r.sheets).join(", ")], "label");
    add(["Date extracted", `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`], "label"); add([]);
    add(["A. NET SALDO CB up to 31 Dec 2020", r.net, r.has1820 ? undefined : `(no invoices before 2021 in ${r.sheets.INV1822 || "INV18-22"}; payments up to 31 Dec 2020 only)`], "title"); add([]);
    add(["B. PEMAKAIAN (saldo cb)"], "title"); add(["Ship To", ...r.years, "Total"], "head");
    for (const p of r.pivRows) add([p.shipTo, ...p.vals, p.total], "box");
    add(["GRAND TOTAL", ...r.colTot, r.gt], "total"); add([]);
    const offName = r.sheets.OFF || "INVOFFSET";
    add(["C. DEDUCTIONS"], "title"); add(["Payment grand total (CB Date from 1 Jan 2021)", -r.payTot], "box");
    if (r.offRows.length) {
      add([`Invoice offset (${offName})`, "Amount", "Invoice Date"], "head");
      for (const o of r.offRows) add([o[0], -num(o[2]), o[1]], "box");
      add(["Total invoice offset", -r.offTot], "total");
    } else add([`Invoice offset (${offName})`, 0], "box");
    add([]); add(["D. SALDO"], "title");
    add(["Net up to 31 Dec 2020", r.net]); add(["+ Pemakaian", r.gt]); add(["- Payment", -r.payTot]); add(["- Invoice offset", -r.offTot]);
    add(["SALDO", r.saldo], "total"); add([]);
    const chkName = r.sheets.CHK || "CHKBUD";
    if (r.live) {
      add(["E. CROSS CHECK (CHKBUD calculated live from the current data)"], "title");
      add(["Available (Sisa budget yg bisa dipakai)", r.live.avail], "avail"); add(["Unavailable (Total unavailable)", r.live.unav], "unav");
      add(["Available + Unavailable", r.live.avail + r.live.unav]); add(["Difference (SALDO - Available - Unavailable)", r.saldo - r.live.avail - r.live.unav], "bold");
      add([`Uploaded ${chkName}: Available`, r.chkCount ? r.avail : undefined], "avail"); add([`Uploaded ${chkName}: Unavailable`, r.chkCount ? r.unav : undefined], "unav");
      if (r.chkCount) { add(["Difference vs uploaded: Available", r.live.avail - r.avail], "bold"); add(["Difference vs uploaded: Unavailable", r.live.unav - r.unav], "bold"); }
    } else {
      add([`E. CROSS CHECK (${chkName})`], "title");
      if (r.chkCount) {
        add(["Available (Sisa budget yg bisa dipakai)", r.avail], "avail"); add(["Unavailable (Total unavailable)", r.unav], "unav");
        add(["Available + Unavailable", r.avail + r.unav]); add(["Difference (SALDO - Available - Unavailable)", r.diff], "bold");
      } else add([`Not found in ${chkName}`]);
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Summary");
    const width = Math.max(3, ...S.map(x => x.cells.length));
    S.forEach((x, i) => {
      const row = ws.getRow(i + 1);
      x.cells.forEach((v, j) => { row.getCell(j + 1).value = xlVal(v); });
      for (let j = 1; j <= Math.max(x.cells.length, 1); j++) {
        const c = row.getCell(j), v = c.value;
        c.font = { ...FONT, bold: x.st === "label" ? j === 1 : ["title", "head", "total", "bold"].includes(x.st) };
        if (["head", "box", "total"].includes(x.st)) c.border = BOX;
        if (x.st === "total") c.fill = YELLOW;
        if (x.st === "avail" && j <= 2) c.fill = GREEN;
        if (x.st === "unav" && j <= 2) c.fill = ORANGE;
        if (v instanceof Date) c.numFmt = "dd-mmm-yy"; else if (typeof v === "number") c.numFmt = Number.isInteger(Math.round(v * 1e6) / 1e6) ? "#,##0" : "#,##0.00";
      }
    });
    ws.getColumn(1).width = 50; for (let j = 2; j <= width; j++) ws.getColumn(j).width = 16;
    const payTot = r.payHdr.map((h, j) => j === 0 ? "GRAND TOTAL" : j === r.payAmtCol ? r.payTot : null);
    addTable(wb, "Payment", r.payHdr, [...r.payRows, payTot], { total: true });
    addTable(wb, "pemakaian", PEM_HDR, [...r.pem, pemTotal(r.pem)], { total: true });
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

  // App figures minus the uploaded CHKBUD, available and unavailable apart so a wrong split shows too. null = not in CHKBUD, text "" = same.
  function uploadedDiff(r) {
    if (!r.chkCount) return null;
    const parts = r.live ? [["available", r.live.avail - r.avail], ["unavailable", r.live.unav - r.unav]] : [["saldo", r.diff]];
    return { text: parts.filter(p => Math.abs(p[1]) >= 1).map(p => p[0] + " " + (p[1] > 0 ? "+" : "-") + Math.round(Math.abs(p[1])).toLocaleString("en-US")).join(", ") };
  }
  root.CB = { uploadedDiff, DATECOL, dayToIso, KINDS, FORMULA, KEEP, RAW, kindOf, sheetRows, toObjects, asArray, recap, toExcel, addTable, fileName, PEM_HDR, normCode, chkbud, chkbudOne, pemTotal };
})(typeof window !== "undefined" ? window : globalThis);
