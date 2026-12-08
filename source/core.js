// CB recap logic, ported from RekapCB_v2.bas. Runs in the browser and in Node (for checks).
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
    { kind: "INV1822", label: "Invoices 2018-2022", test: n => n === "INV18-22" },
    { kind: "INV2324", label: "Invoices 2023-2024", test: n => n === "INV23-24" },
    { kind: "INV", label: "Latest invoices (IN<date>)", test: n => /^IN\d\d[A-Z]{3}\d\d$/.test(n) },
    { kind: "PEN", label: "INV PENAGIHAN", test: n => n === "INV PENAGIHAN" },
    { kind: "PAY", label: "Payments (2RlzCB)", test: n => /^2RLZCB /.test(n) },
    { kind: "OFF", label: "Invoice offset", test: n => /^INVOFFSET-/.test(n) },
    { kind: "CHK", label: "Check budget (CHKBUD)", test: n => /^CHKBUD-/.test(n) },
  ];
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

  // Turn one sheet into stored records {code, d}. Only rows with a doctor code are kept.
  function extract(kind, sheetName, header, rows) {
    const out = [];
    if (MAPS[kind]) {
      const idx = MAPS[kind].map(n => colIdx(header, n, sheetName));
      for (const r of rows) {
        const code = normCode(r[idx[24]]);
        if (code) out.push({ code, d: idx.map(i => r[i] ?? null) });
      }
    } else if (kind === "PAY") {
      const c = colIdx(header, "Doctor Code", sheetName);
      colIdx(header, "CB Date", sheetName); colIdx(header, "Amount", sheetName); colIdx(header, "Doctor Name", sheetName);
      for (const r of rows) {
        const code = normCode(r[c]);
        if (code) out.push({ code, d: r.slice(0, 16).map(v => v ?? null) });
      }
    } else if (kind === "OFF") {
      const c = colIdx(header, "Doctor Code", sheetName), ci = colIdx(header, "Invoice No", sheetName),
        cd = colIdx(header, "Invoice Date", sheetName), ca = colIdx(header, "Amount", sheetName);
      for (const r of rows) {
        const code = normCode(r[c]);
        if (code) out.push({ code, d: [r[ci] ?? null, r[cd] ?? null, num(r[ca])] });
      }
    } else if (kind === "CHK") {
      const ca = colIdx(header, "Sisa budget yg bisa dipakai", sheetName), cu = colIdx(header, "Total unavailable", sheetName);
      for (const r of rows) {
        const code = normCode(r[0]);
        if (code) out.push({ code, d: [txt(r[1]), num(r[ca]), num(r[cu])] });
      }
    }
    return out;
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

  // Excel workbook (values only) with the same three sheets as the macro.
  function toWorkbook(XLSX, r, dt) {
    const dateRow = row => row.map(v => isDate(v) ? new Date(v + "T00:00:00Z") : v);
    const S = [];
    S.push(["Doctor Code", r.code], ["Doctor Name", r.docName], ["Source data updated since", Object.values(r.sheets).join(", ")],
      ["Date extracted", `${pad(dt.getDate())} ${MON[dt.getMonth()]} ${dt.getFullYear()}`], []);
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
    S.push([`E. CROSS CHECK (${chkName})`]);
    if (r.chkCount) {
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
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([PEM_HDR, ...r.pem.map(dateRow)], opts), "pemakaian");
    return wb;
  }

  root.CB = { KINDS, kindOf, sheetRows, extract, recap, toWorkbook, fileName, PEM_HDR, normCode };
})(typeof window !== "undefined" ? window : globalThis);
