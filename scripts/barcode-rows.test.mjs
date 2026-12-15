import assert from "node:assert/strict";
import test from "node:test";
import { parseCsvText, prepareRows, parseSpreadsheet, rowsAsCsv } from "../lib/barcodes.ts";

test("single column paste and file import preserve zeros and every valid row", async () => {
  for (const size of [1, 2, 100]) {
    const values = Array.from({length:size}, (_, i) => ["000" + i]);
    const text = values.flat().join("\r\n");
    assert.deepEqual(parseCsvText(text), values);
    const rows = await parseSpreadsheet(new File([text], "part.csv"));
    assert.deepEqual(parseCsvText(rowsAsCsv(rows)), values);
    assert.equal(prepareRows(rows, "code128").filter(x=>x.valid).length, size);
  }
});

test("quoting, captions and errors survive the local file-to-editor round trip", async () => {
  for (const source of ['001,"caption, with comma"\n002,plain', '001\tone\n002\ttwo', '"value,with,comma"']) {
    const rows = parseCsvText(source);
    assert.deepEqual(parseCsvText(rowsAsCsv(rows)),rows);
  }
  assert.equal(parseCsvText('001,"caption, with comma"')[0][1],"caption, with comma");
  assert.throws(()=>parseCsvText('001,"unterminated'));
  await assert.rejects(parseSpreadsheet(new File(['"unterminated'], "bad.csv")));
  assert.equal(prepareRows(parseCsvText("NOTNUMERIC"), "ean13")[0].valid,false);
  await assert.rejects(parseSpreadsheet(new File(["foo"],"bad.exe")));
});
