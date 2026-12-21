"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { exportPdf, exportPng, exportSvg, exportZip, makeBarcodeSvg, type LabelOptions } from "@/lib/barcode-exports";
import { formatIsbn13, parseBookInput } from "@/lib/isbn";
import { MAX_FREE_ROWS_PER_BATCH, MONTHLY_FREE_BATCH_LIMIT, readStoredLimits } from "@/lib/limits";

const SAMPLE = "0306406152\n978-0-306-40615-7\n9781234567897";
const PLACEHOLDER = "0306406152\n978-0-306-40615-7\n9781234567897";
const PREVIEW_LIMIT = 12;
const TICK_MS = 40;
const LIMITS_KEY = "bulk-barcode-limits-v1";

type ExportFormat = "zip" | "svg" | "png" | "pdf";
type Phase = "empty" | "ready" | "working" | "preview" | "limit" | "error";
type BookRow = { originalRow: number; raw: string; ean13: string; caption: string; valid: boolean; error: string | null };

function buildRows(text: string): BookRow[] {
  return text
    .split(/\r?\n/)
    .map((line, index) => ({ line, originalRow: index + 1 }))
    .filter((entry) => entry.line.trim().length > 0)
    .map(({ line, originalRow }) => {
      const raw = line.trim();
      const { input, error } = parseBookInput(raw);
      if (!input) return { originalRow, raw, ean13: "", caption: "", valid: false, error: error ?? "This row could not be read." };
      return { originalRow, raw, ean13: input.ean13, caption: formatIsbn13(input.ean13), valid: true, error: null };
    });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function countBatch(): void {
  try {
    const current = readStoredLimits();
    const now = new Date();
    const next = {
      monthly: { year: now.getUTCFullYear(), month: now.getUTCMonth(), used: current.monthly.used + 1 },
      session: { used: current.session.used + 1 },
    };
    window.localStorage.setItem(LIMITS_KEY, JSON.stringify(next));
  } catch {
    /* the counter is a convenience; a blocked store must not stop a batch */
  }
}

function BarcodeFigure({ label }: { label: LabelOptions }) {
  const host = useRef<HTMLDivElement>(null);
  const { format, value, height, moduleWidth, showText, caption } = label;
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    node.replaceChildren();
    try {
      node.appendChild(makeBarcodeSvg({ format, value, height, moduleWidth, showText, caption }));
    } catch {
      /* the row table below still names the value */
    }
  }, [format, value, height, moduleWidth, showText, caption]);
  return <div className="barcode-svg" ref={host} />;
}

export function BooksBarcodeTool() {
  const [rowsText, setRowsText] = useState("");
  const [phase, setPhase] = useState<Phase>("empty");
  const [processed, setProcessed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("zip");
  const [showText, setShowText] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const rows = useMemo(() => buildRows(rowsText), [rowsText]);
  const validRows = rows.filter((row) => row.valid);
  const rejectedRows = rows.filter((row) => !row.valid);
  const summary = `${validRows.length} valid, ${rejectedRows.length} rejected`;

  function updateSource(value: string): void {
    setRowsText(value);
    setError(null);
    setLimitMessage(null);
    setExportStatus(null);
    setExportError(null);
    setProcessed(0);
    setPhase(value.trim() ? "ready" : "empty");
  }

  async function onFile(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      const { parseCsvText, parseSpreadsheet } = await import("@/lib/barcodes");
      const grid = file.name.toLowerCase().endsWith(".csv") ? parseCsvText(await file.text()) : await parseSpreadsheet(file);
      const lines = grid.map((cells) => String(cells[0] ?? "").trim()).filter((line) => line.length > 0);
      updateSource(lines.join("\n"));
    } catch {
      setError("That file could not be read. Paste the ISBN column instead.");
      setPhase("error");
    }
  }

  async function generate(): Promise<void> {
    if (phase === "working" || exporting) return;
    if (!rows.length) {
      setError("Add at least one ISBN value, or press Try a sample, before generating.");
      setPhase("error");
      return;
    }
    if (rows.length > MAX_FREE_ROWS_PER_BATCH) {
      setLimitMessage(`This batch has ${rows.length} rows. The free allowance is ${MAX_FREE_ROWS_PER_BATCH} rows per batch.`);
      setPhase("limit");
      return;
    }
    if (readStoredLimits().monthly.used >= MONTHLY_FREE_BATCH_LIMIT) {
      setLimitMessage(`You have used ${MONTHLY_FREE_BATCH_LIMIT} free batches this month.`);
      setPhase("limit");
      return;
    }
    setError(null);
    setExportStatus(null);
    setExportError(null);
    setProcessed(0);
    setPhase("working");
    try {
      for (let index = 0; index < rows.length; index += 1) {
        await sleep(TICK_MS);
        setProcessed(index + 1);
      }
      countBatch();
      setPhase("preview");
    } catch {
      setError("The batch stopped before it finished. Your rows are still here: press generate again to retry from the start.");
      setPhase("error");
    }
  }

  function labelFor(row: BookRow): LabelOptions {
    return { format: "ean13", value: row.ean13, height: 60, moduleWidth: 2, showText, caption: row.caption };
  }

  async function runExport(): Promise<void> {
    if (!validRows.length || exporting) return;
    setExporting(true);
    setExportError(null);
    setExportStatus(null);
    try {
      const labels = validRows.map((row) => ({ ...labelFor(row), row: row.originalRow }));
      if (exportFormat === "zip") await exportZip(labels);
      else if (exportFormat === "pdf") await exportPdf(labels);
      else for (const label of labels) {
        if (exportFormat === "png") await exportPng(label);
        else exportSvg(label);
      }
      setExportStatus(`Exported ${validRows.length} barcodes as ${exportFormat.toUpperCase()}.`);
    } catch {
      setExportError("The export did not finish. Your rows and results are still here: try the download again.");
    } finally {
      setExporting(false);
    }
  }

  function clearBatch(): void {
    updateSource("");
  }

  const progress = rows.length ? Math.round((processed / rows.length) * 100) : 0;
  const primaryLabel = phase === "working" ? `Checking ${processed} of ${rows.length} rows` : "Generate book barcodes";

  return (
    <section id="isbn-tool" className="home-tool-shell" aria-label="Local ISBN barcode tool">
      <div
        className="home-tool"
        data-capability="barcode.generate"
        data-operation="generate"
        data-state={phase === "preview" && rows.length ? "success" : phase}
        data-tool="books-isbn-workbench"
        data-testid="books-isbn-workbench"
        data-tool-output={rows.length ? summary : undefined}
        data-variant="books-isbn"
        data-error={phase === "error" && error ? error : undefined}
      >
        <p className="field-hint">
          <strong>Local ISBN mode.</strong> Every value is checked and encoded in this browser; nothing is uploaded.
        </p>
        <label htmlFor="source-rows">ISBN values, one per line</label>
        <textarea
          id="source-rows"
          name="rows"
          data-tool-input="rows"
          rows={5}
          value={rowsText}
          onChange={(event) => updateSource(event.target.value)}
          placeholder={PLACEHOLDER}
          aria-describedby="source-hint"
        />
        <p id="source-hint" className="field-hint">
          ISBN-10 (a final X is accepted) or ISBN-13 starting with 978 or 979. Hyphens and spaces are optional.
        </p>
        <div className="tool-actions">
          <label className="file-picker">
            Choose a file
            <input
              type="file"
              aria-label="Choose a file"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => {
                void onFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
          <button className="button-secondary" type="button" onClick={() => updateSource(SAMPLE)}>
            Try a sample
          </button>
        </div>
        <div className="format-field">
          <label htmlFor="format">Barcode format</label>
          <select id="format" name="format" data-tool-input="format" value="ean13" onChange={() => undefined}>
            <option value="ean13">Bookland EAN-13 (978 / 979)</option>
          </select>
        </div>
        <button
          className="generate-button"
          type="button"
          data-jtbd-action="barcode.generate"
          aria-disabled={phase === "working" || exporting}
          aria-busy={phase === "working"}
          disabled={phase === "working" || exporting}
          onClick={() => void generate()}
        >
          {primaryLabel}
        </button>
        {phase === "working" ? (
          <div className="working-state">
            <p>{`Checking row ${Math.min(processed + 1, rows.length)} of ${rows.length}`}</p>
            <div className="progress-track" role="progressbar" aria-label="Batch progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : null}
        {error ? (
          <p className="tool-error" role="alert">
            {error}
          </p>
        ) : null}
        {phase === "limit" && limitMessage ? (
          <div className="limit-wall" role="region" aria-label="Free allowance reached">
            <h3>Free allowance reached</h3>
            <p>{limitMessage}</p>
            <a className="button button-primary limit-wall-cta" href="/pricing/#pro">
              See Pro
            </a>
          </div>
        ) : null}
        {phase === "preview" || (phase === "error" && validRows.length) ? (
          <div
            className="batch-result"
            data-state={validRows.length ? "success" : "error"}
            data-tool-output={summary}
            data-error-report={JSON.stringify(rejectedRows.map((row) => ({ row: row.originalRow, value: row.raw, reason: row.error })))}
            role="region"
            aria-label="Book barcode results"
            aria-live="polite"
          >
            <p className="result-summary">{summary}</p>
            {validRows.length ? (
              <>
                <div className="preview-strip">
                  {validRows.slice(0, PREVIEW_LIMIT).map((row) => (
                    <article key={row.originalRow} className="barcode-preview valid" data-source-row={row.originalRow}>
                      <BarcodeFigure label={labelFor(row)} />
                      <p className="barcode-caption">{`Row ${row.originalRow}: ${row.caption}`}</p>
                    </article>
                  ))}
                </div>
                <div className="format-field">
                  <label htmlFor="export">Export format</label>
                  <select
                    id="export"
                    name="export"
                    data-tool-input="export"
                    value={exportFormat}
                    disabled={exporting}
                    onChange={(event) => {
                      setExportFormat(event.target.value as ExportFormat);
                      setExportStatus(null);
                      setExportError(null);
                    }}
                  >
                    <option value="zip">ZIP</option>
                    <option value="svg">SVG</option>
                    <option value="png">PNG</option>
                    <option value="pdf">PDF</option>
                  </select>
                </div>
                <label className="format-field" htmlFor="show-text">
                  <input
                    id="show-text"
                    type="checkbox"
                    checked={showText}
                    onChange={(event) => setShowText(event.target.checked)}
                  />
                  Show the ISBN under the bars
                </label>
                <div className="tool-actions">
                  <button className="button-primary export-button" type="button" disabled={exporting} aria-busy={exporting} onClick={() => void runExport()}>
                    {exporting ? "Preparing the download" : `Download ${exportFormat.toUpperCase()}`}
                  </button>
                  <button className="button-secondary" type="button" disabled={exporting} onClick={clearBatch}>
                    Clear
                  </button>
                </div>
                {exportStatus ? (
                  <p className="export-status" role="status" aria-live="polite">
                    {exportStatus}
                  </p>
                ) : null}
                {exportError ? (
                  <p className="tool-error" role="alert">
                    {exportError}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="tool-error" role="alert">
                No row passed the ISBN check. Fix the rows listed below and generate again.
              </p>
            )}
            <div className="ss-scroll">
              <table>
                <caption>Every row, in the order you gave it</caption>
                <thead>
                  <tr>
                    <th scope="col">Row</th>
                    <th scope="col">Value</th>
                    <th scope="col">Result</th>
                    <th scope="col">What to do</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.originalRow} data-source-row={row.originalRow}>
                      <td data-label="Row">{row.originalRow}</td>
                      <td data-label="Value">{row.raw}</td>
                      <td data-label="Result">{row.valid ? row.caption : "Rejected"}</td>
                      <td data-label="What to do">{row.valid ? (row.raw.replace(/[^0-9Xx]/g, "").length === 10 ? "Converted to ISBN-13" : "Encoded as EAN-13") : row.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        <p className="field-hint">
          <a href="/#tool">Back to the bulk generator (Code 128, generic EAN-13, UPC-A)</a>
        </p>
      </div>
    </section>
  );
}
