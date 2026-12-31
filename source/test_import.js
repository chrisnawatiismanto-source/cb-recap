// node source/test_import.js : checks what "Add rows" and uploads do to text with spaces and to unformatted dates.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const ctx = { console }; ctx.window = ctx.self = ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(read("core.js"), ctx);
const app = read("app.html"), fn = app.match(/function parseVal\([\s\S]*?\n}/)[0];
const consts = ["DATECOL", "NUMERIC", "PCT", "MONS"].map(n => app.match(new RegExp("const " + n + " = .*"))[0]).join("\n");
vm.runInContext(consts + "\n" + fn + "\nglobalThis.parseVal = parseVal;", ctx);
const p = ctx.parseVal;
assert.strictEqual(p("Category2", "IOM ", null), "IOM ");
assert.strictEqual(p("Doctor Code", " OM00015-433 ", null), "OM00015-433");
assert.strictEqual(p("Category2", "  ", null), null);
assert.strictEqual(p("Start date", "45786", null), "2025-05-09");
assert.strictEqual(p("End Date", "08-Dec-26", null), "2026-12-08");
assert.strictEqual(p("Cb rate", "5%", null), 0.05);
const XLSX = { utils: { decode_range: () => ({ s: { r: 0, c: 0 }, e: { r: 1, c: 2 } }) }, SSF: { is_date: () => false } };
const s = v => ({ t: typeof v === "number" ? "n" : "s", v });
const got = ctx.CB.sheetRows(XLSX, { "!ref": "x", "!data": [["Inv Date", "Before Tax", "Category2"].map(s), [45786.5, 45786, "IOM "].map(s)] });
assert.deepStrictEqual(JSON.parse(JSON.stringify(got.rows)), [["2025-05-09", 45786, "IOM "]]);
const ud = (live, avail, unav, chkCount = 1) => ctx.CB.uploadedDiff({ live, avail, unav, chkCount, diff: 0 });
assert.strictEqual(ud({ avail: 337774, unav: 0 }, 2437774, 0).text, "available -2,100,000");
assert.strictEqual(ud({ avail: 150, unav: 50 }, 100, 100).text, "available +50, unavailable -50");   // same total, wrong split
assert.strictEqual(ud({ avail: 100.4, unav: 0 }, 100, 0).text, "");
assert.strictEqual(ud({ avail: 1, unav: 0 }, 0, 0, 0), null);
console.log("ok");
