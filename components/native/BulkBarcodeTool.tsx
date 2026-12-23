"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fill, uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import { prepareRows, parseCsvText, parseSpreadsheet, rowsAsCsv, rowIsValid, type BarcodeFormat, type PreparedRow } from "@/lib/barcodes";
import { makeBarcodeSvg, type LabelOptions } from "@/lib/barcode-exports";
import { track } from "@/lib/shipsite-events";

type Format = BarcodeFormat;
type ExportFormat = "zip" | "svg" | "png" | "pdf";
type Phase = "idle" | "working" | "success" | "error";
type Preset = { name: string; format: Format; height: number; moduleWidth: number; caption: string; showText: boolean };
type ScanKey = "first" | "middle" | "last";
type Strings = UiStrings["home"];

type Options = { format: Format; height: number; moduleWidth: number; showText: boolean; caption: string };
function labelOptions(row: PreparedRow, options: Options): LabelOptions & { row: number } {
  return { format: options.format, value: row.value, height: Math.min(120, Math.max(20, options.height)), moduleWidth: Math.min(6, Math.max(1, Math.round(options.moduleWidth * 2) / 2)), showText: options.showText, caption: row.caption || options.caption, row: row.originalRow };
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type UsageRecord = { month?: string; count?: number; last?: string };

function batchFingerprint(rowsText: string, format: Format, caption: string): string {
  const source = `${format}\u0000${caption}\u0000${rowsText}`;
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) hash = ((hash * 33) ^ source.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

function readUsage(): UsageRecord {
  try {
    const key = new Date().toISOString().slice(0, 7);
    const stored = JSON.parse(localStorage.getItem("bbg-usage") ?? "{}") as UsageRecord;
    return stored.month === key ? stored : {};
  } catch { return {}; }
}

function usageThisMonth(): number {
  return Number(readUsage().count) || 0;
}

// Regenerating the same unchanged batch is free: only a new batch counts against
// the 20-batches-per-month allowance.
function recordBatch(fingerprint: string) {
  try {
    localStorage.setItem("bbg-usage", JSON.stringify({ month: new Date().toISOString().slice(0, 7), count: usageThisMonth() + 1, last: fingerprint }));
  } catch { /* Local generation still works when storage is unavailable. */ }
}

async function prepareBatch(rowsText: string, format: Format): Promise<PreparedRow[]> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("generation_timeout")), 15000);
    window.setTimeout(() => {
      try {
        const matrix = parseCsvText(rowsText);
        resolve(prepareRows(matrix, format));
      } catch (cause) {
        reject(cause);
      } finally {
        window.clearTimeout(timeout);
      }
    }, 0);
  });
}

export function BulkBarcodeTool({ language = "en", inventory = false }: { language?: string; strings?: Strings; inventory?: boolean }) {
  const strings = uiStringsFor(language).home;
  const [rowsText, setRowsText] = useState("");
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState<Format>("code128");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("zip");
  const [height, setHeight] = useState(50);
  const [moduleWidth, setModuleWidth] = useState(2);
  const [caption, setCaption] = useState("");
  const [showText, setShowText] = useState(true);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<PreparedRow[]>([]);
  const [formatIssues, setFormatIssues] = useState<PreparedRow[]>([]);
  const [exportRow, setExportRow] = useState(0);
  const revision = useRef(0);
  const [error, setError] = useState("");
  const [limitWall, setLimitWall] = useState(false);
  const [exportState, setExportState] = useState("");
  const [exporting, setExporting] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presets, setPresets] = useState<Preset[]>([]);
  const [presetStatus, setPresetStatus] = useState("");
  const [scans, setScans] = useState<Record<ScanKey, boolean>>({ first: false, middle: false, last: false });
  const resultRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("bbg-presets") ?? "[]");
      if (Array.isArray(saved)) setPresets(saved.slice(0, 3));
    } catch { /* Ignore malformed local data. */ }
  }, []);

  useEffect(() => {
    if (result.length && (phase === "success" || phase === "error")) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [phase, result]);

  useEffect(() => {
    setScans({ first: false, middle: false, last: false });
    setExportState("");
  }, [format, height, moduleWidth, caption, showText]);

  const sourceCount = useMemo(() => {
    try {
      return parseCsvText(rowsText).filter((fields) => fields.some((field) => field.trim())).length;
    } catch { return rowsText.split(/\r?\n/).filter((line) => line.trim()).length; }
  }, [rowsText]);
  const validRows = result.filter(rowIsValid);
  const chosenRow = validRows.find((row) => row.originalRow === exportRow) ?? validRows[0];
  const singleImage = exportFormat === "png" || exportFormat === "svg";
  const invalidRows = result.filter((row) => !rowIsValid(row));
  const summary = result.length ? `${validRows.length === 1 ? fill(strings.validSummary, { count: 1 }) : fill(strings.validSummaryPlural, { count: validRows.length })} · ${invalidRows.length === 1 ? fill(strings.rejectedSummary, { count: 1 }) : fill(strings.rejectedSummaryPlural, { count: invalidRows.length })}` : "";
  const visibleRows = [...validRows.slice(0, 6), ...invalidRows].sort((a, b) => a.originalRow - b.originalRow);

  function changeFormat(next: Format) {
    if (next === format) return;
    revision.current++;
    setFormat(next);
    setResult([]);
    setFormatIssues([]);
    setError("");
    setPhase("idle");
    setProgress(0);
    if (rowsText.trim() && sourceCount <= 100) {
      try {
        const rechecked = prepareRows(parseCsvText(rowsText), next);
        setFormatIssues(rechecked.filter((row) => !rowIsValid(row)));
      } catch { setError(strings.generationError); }
    }
  }

  function updateSource(value: string) {
    revision.current++;
    setFormatIssues([]);
    setRowsText(value);
    setFileName("");
    setResult([]);
    setPhase("idle");
    setError("");
    setExportState("");
  }

  function operationError(cause: unknown, fallback: string) {
    return cause instanceof Error && (cause.name === "ChunkLoadError" || /loading chunk|failed to load chunk|dynamically imported module|importing a module script|dynamic import/i.test(cause.message))
      ? strings.resourceError : fallback;
  }

  async function onFile(file?: File) {
    if (!file) return;
    const current = ++revision.current;
    if (phase === "working") setPhase("idle");
    setError("");
    try {
      const text = rowsAsCsv(await parseSpreadsheet(file));
      if (revision.current !== current) return;
      setFormatIssues([]);
      setPhase("idle");
      setRowsText(text);
      setFileName(file.name);
      setResult([]);
      setExportState("");
    } catch (cause) {
      if (revision.current !== current) return;
      setError(operationError(cause, strings.fileError));
    }
  }

  async function generate() {
    const current = ++revision.current;
    setFormatIssues([]);
    setExportRow(0);
    if (!rowsText.trim()) {
      setError(strings.sourceRequired);
      setPhase("error");
      inputRef.current?.focus();
      return;
    }
    if (sourceCount > 100) {
      setError(strings.rowLimit);
      setPhase("error");
      setResult([]);
      return;
    }
    const fingerprint = batchFingerprint(rowsText, format, caption.trim());
    if (usageThisMonth() >= 20 && readUsage().last !== fingerprint) {
      setError(strings.monthLimit);
      setLimitWall(true);
      void track("limit_reached", { where: "tool", reason: "limit" });
      setPhase("error");
      setResult([]);
      return;
    }
    setPhase("working");
    setProgress(12);
    setError("");
    setExportState("");
    setResult([]);
    try {
      setProgress(48);
      const prepared = await prepareBatch(rowsText, format);
      if (revision.current !== current) return;
      setResult(prepared);
      setScans({ first: false, middle: false, last: false });
      setProgress(100);
      setLimitWall(false);
      const valid = prepared.filter(rowIsValid).length;
      if (valid > 0 && readUsage().last !== fingerprint) recordBatch(fingerprint);
      setPhase(valid > 0 ? "success" : "error");
      if (valid === 0) setError(strings.noFiles);
    } catch {
      if (revision.current !== current) return;
      setResult([]);
      setProgress(0);
      setError(strings.generationError);
      setPhase("error");
    }
  }

  async function exportResult() {
    if (!validRows.length || exporting) return;
    setExporting(true);
    setExportState(fill(strings.exportWorking, {}));
    try {
      const { exportPng, exportSvg, exportZip, exportPdf } = await import("@/lib/barcode-exports");
      const labels = (singleImage ? [chosenRow] : validRows).map((row) => labelOptions(row, { format, height, moduleWidth, showText, caption }));
      if (exportFormat === "png") await exportPng(labels[0]);
      else if (exportFormat === "svg") exportSvg(labels[0]);
      else if (exportFormat === "zip") await exportZip(labels);
      else await exportPdf(labels);
      setExportState(fill(strings.exportDone, { format: strings.exports[exportFormat] }));
    } catch (cause) {
      setExportState(operationError(cause, strings.exportError));
    } finally { setExporting(false); }
  }

  async function downloadErrors() {
    setError("");
    try {
      const { errorReportCsv } = await import("@/lib/barcode-exports");
      download(new Blob([errorReportCsv(invalidRows)], { type: "text/csv;charset=utf-8" }), "barcode-error-report.csv");
    } catch (cause) {
      setError(operationError(cause, strings.exportError));
    }
  }

  function clearBatch() {
    revision.current++;
    setFormatIssues([]);
    setRowsText("");
    setFileName("");
    setResult([]);
    setError("");
    setExportState("");
    setPhase("idle");
    setProgress(0);
    setScans({ first: false, middle: false, last: false });
    inputRef.current?.focus();
  }

  function savePreset() {
    const name = presetName.trim();
    if (!name || presets.length >= 3) {
      setPresetStatus(presets.length >= 3 ? strings.presetLimit : strings.presetPlaceholder);
      return;
    }
    const next = [...presets, { name, format, height, moduleWidth, caption, showText }];
    try {
      localStorage.setItem("bbg-presets", JSON.stringify(next));
      setPresets(next);
      setPresetName("");
      setPresetStatus(strings.presetSaved);
    } catch { setPresetStatus(strings.presetLimit); }
  }

  // Quiet template switch for the inventory page: it only restates the label
  // defaults (Code 128, text under the bars, taller bars for a shelf edge) —
  // the saved presets beside it keep doing the detailed work.
  const [inventoryTemplate, setInventoryTemplate] = useState("inventory");
  function applyInventoryTemplate(next: string) {
    setInventoryTemplate(next);
    if (next === "inventory") {
      changeFormat("code128");
      setHeight(50);
      setModuleWidth(2);
      setShowText(true);
    }
  }

  function removePreset(index: number) {
    const next = presets.filter((_, itemIndex) => itemIndex !== index);
    setPresets(next);
    try { localStorage.setItem("bbg-presets", JSON.stringify(next)); } catch { /* Keep the in-memory change. */ }
  }

  const primaryLabel = phase === "working" ? strings.working : sourceCount ? fill(strings.generateAction, { count: sourceCount }) : strings.emptyAction;
  const scanLabels: Record<ScanKey, { action: string; short: string }> = {
    first: { action: strings.scanFirst, short: strings.scanFirstShort },
    middle: { action: strings.scanMiddle, short: strings.scanMiddleShort },
    last: { action: strings.scanLast, short: strings.scanLastShort },
  };

  return <section id="tool" className="home-tool-shell" aria-label={strings.previewTitle}>
    <div className="home-tool" data-capability="barcode.generate" data-operation="generate" data-state={phase} data-tool="batch-barcode-workbench" data-testid="batch-barcode-workbench" data-error={phase === "error" && error ? error : undefined}>
      <div className="tool-input-grid" inert={exporting}>
        <div className="source-field">
          <label htmlFor="source-rows">{strings.sourceLabel}</label>
          <textarea ref={inputRef} id="source-rows" name="rows" data-tool-input="rows" rows={5} value={rowsText} onChange={(event) => updateSource(event.target.value)} placeholder={strings.sourcePlaceholder} aria-describedby="source-hint" />
          <p id="source-hint" className="field-hint">{strings.sourceHint}</p>
          <div className="file-row">
            <label className="file-picker">{strings.chooseFile}<input type="file" aria-label={strings.chooseFile} accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { void onFile(event.target.files?.[0]); event.target.value = ""; }} /></label>
            <button className="sample-button" type="button" onClick={() => updateSource(strings.sampleRows)}>{strings.loadSample}</button>
            {fileName ? <span className="file-note">{strings.selectedFile}: {fileName}</span> : null}
          </div>
        </div>
        <div className="tool-side">
          <div className="format-field"><label htmlFor="format">{strings.formatLabel}</label><select id="format" name="format" data-tool-input="format" value={format} onChange={(event) => changeFormat(event.target.value as Format)}>{(["code128", "ean13", "upca"] as Format[]).map((value) => <option key={value} value={value}>{strings.formats[value]}</option>)}</select></div>
        </div>
      </div>
      {formatIssues.length ? <div className="tool-error" role="status">
        <p>{strings.formatIssues}</p>
        {formatIssues.slice(0, 3).map((row) => <p key={row.originalRow}>{fill(strings.originalRow, { row: row.originalRow })} · {row.errors.join(" ")}</p>)}
      </div> : null}
      <details className="more-options" inert={exporting}>
        <summary>{strings.moreOptions}</summary>
        <div className="options-grid">
          {!validRows.length ? <div className="format-field"><label htmlFor="export">{strings.exportLabel}</label><select id="export" name="export" data-tool-input="export" value={exportFormat} onChange={(event) => { setExportFormat(event.target.value as ExportFormat); setExportState(""); }}>{(["zip", "svg", "png", "pdf"] as ExportFormat[]).map((value) => <option key={value} value={value}>{strings.exports[value]}</option>)}</select></div> : null}
          <div className="option-field"><label htmlFor="bar-height">{strings.heightLabel}</label><input id="bar-height" name="height" type="number" min="20" max="120" value={height} onChange={(event) => setHeight(Number(event.target.value))} /></div>
          <div className="option-field"><label htmlFor="module-width">{strings.moduleWidthLabel}</label><input id="module-width" name="moduleWidth" type="number" min="1" max="6" step="0.5" value={moduleWidth} onChange={(event) => setModuleWidth(Number(event.target.value))} /></div>
          <div className="option-field"><label htmlFor="caption">{strings.captionLabel}</label><input id="caption" name="caption" type="text" value={caption} onChange={(event) => setCaption(event.target.value)} /></div>
          <label className="option-check"><input type="checkbox" checked={showText} onChange={(event) => setShowText(event.target.checked)} />{strings.showTextLabel}</label>
          <div className="option-field preset-field"><label htmlFor="preset-name">{strings.presetLabel}</label><input id="preset-name" value={presetName} placeholder={strings.presetPlaceholder} onChange={(event) => setPresetName(event.target.value)} /><button className="button-secondary" type="button" onClick={savePreset}>{strings.savePreset}</button></div>
          {inventory ? <div className="option-field preset-field"><label htmlFor="label-template">Template</label><select id="label-template" value={inventoryTemplate} onChange={(event) => applyInventoryTemplate(event.target.value)}>
            <option value="inventory">Inventory shelf labels</option>
            <option value="plain">Plain values</option>
          </select></div> : null}
          {presets.length ? <div className="preset-list"><strong>{strings.savedPresets}</strong>{presets.map((preset, index) => <div className="preset-item" key={`${preset.name}-${index}`}><span>{preset.name}</span><button type="button" className="text-link" onClick={() => { changeFormat(preset.format); setHeight(preset.height); setModuleWidth(preset.moduleWidth); setCaption(preset.caption); setShowText(preset.showText); }}>{strings.applyPreset}</button><button type="button" className="text-link" onClick={() => removePreset(index)}>{strings.removePreset}</button></div>)}</div> : null}
        </div>
        {presetStatus ? <p className="field-hint" role="status">{presetStatus}</p> : null}
      </details>
      <button className="generate-button" type="button" aria-disabled={!sourceCount || phase === "working" || exporting} aria-busy={phase === "working"} disabled={phase === "working" || exporting} onClick={() => void generate()} data-jtbd-action="barcode.generate">{primaryLabel}</button>
      {phase === "working" ? <div className="working-state"><p>{strings.working}</p><div className="progress-track" role="progressbar" aria-label={strings.progressLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div></div> : null}
      {error && !(result.length && error === strings.noFiles) ? <p className="tool-error" role="alert">{error}</p> : null}
      {limitWall ? <div className="limit-wall" data-shipsite-paywall data-shipsite-moment="limit" data-shipsite-offer="pro" role="region" aria-label={strings.limitWallTitle}>
        <h3>{strings.limitWallTitle}</h3>
        <p>{strings.limitWallLead}</p>
        <div className="limit-wall-actions">
          <a className="button button-primary limit-wall-cta" href="/api/pay/checkout?plan=pro" data-shipsite-checkout data-product="pro" data-shipsite-cta data-shipsite-moment="limit" data-shipsite-offer="pro">{strings.limitWallProCta}</a>
          <span className="limit-wall-note">{strings.limitWallTeamNote}</span>
        </div>
        <p className="plan-trust-line">Cancel anytime in the billing portal. Read the <a className="text-link" href="/refund/">refund policy</a>.</p>
      </div> : null}
      {result.length ? <div ref={resultRef} className="batch-result" data-state={validRows.length ? "success" : "error"} data-tool-output={summary} data-error-report={JSON.stringify(invalidRows.map((row) => ({ row: row.originalRow, value: row.value, reason: row.errors.join(" ") }))) } role="region" aria-label={strings.previewTitle} aria-live="polite">
        <div><h2>{strings.previewTitle}</h2><p className="result-summary-text">{summary}</p></div>
        <dl className="result-summary"><div><dt>{strings.validStatus}</dt><dd>{validRows.length}</dd></div><div><dt>{strings.invalidStatus}</dt><dd>{invalidRows.length}</dd></div></dl>
        {validRows.length > 6 ? <p className="file-note">{fill(strings.previewNote, { shown: 6, total: validRows.length })}</p> : null}
        <div className="preview-strip">{visibleRows.map((row) => <article key={row.originalRow} className={`barcode-preview ${rowIsValid(row) ? "valid" : "invalid"}`} data-source-row={row.originalRow}>
          <strong>{fill(strings.originalRow, { row: row.originalRow })}</strong>
          <span className="barcode-value">{row.value}</span>
          {rowIsValid(row) ? <img className="barcode-drawing" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(makeBarcodeSvg(labelOptions(row, { format, height, moduleWidth, showText, caption }))))}`} alt={row.value} /> : <p className="invalid-reason">{row.errors.join(" ")}</p>}
        </article>)}</div>
        {validRows.length ? <>
          <div className="export-row">
            <div className="format-field"><label htmlFor="export">{strings.exportLabel}</label><select id="export" name="export" disabled={exporting} data-tool-input="export" value={exportFormat} onChange={(event) => { setExportFormat(event.target.value as ExportFormat); setExportState(""); }}>{(["zip", "svg", "png", "pdf"] as ExportFormat[]).map((value) => <option key={value} value={value}>{strings.exports[value]}</option>)}</select></div>
            {singleImage && validRows.length > 1 ? <label className="format-field export-choice">
              {strings.downloadRow}
              <select value={chosenRow.originalRow} disabled={exporting} onChange={(event) => { setExportRow(Number(event.target.value)); setExportState(""); }}>
                {validRows.map((row) => <option key={row.originalRow} value={row.originalRow}>{fill(strings.originalRow, { row: row.originalRow })} · {row.value}</option>)}
              </select>
            </label> : null}
            <button className="button-primary export-button" type="button" disabled={exporting} aria-busy={exporting} onClick={() => void exportResult()}>{exporting ? strings.exportWorking : "Download " + exportFormat.toUpperCase()}</button><button className="button-secondary" type="button" disabled={exporting} onClick={clearBatch}>{strings.clear}</button></div>
          <div className="scan-check"><h3>{strings.scanTitle}</h3><p>{strings.scanHint}</p><div className="scan-actions">{(["first", "middle", "last"] as ScanKey[]).map((key) => <button key={key} className="button-secondary" type="button" aria-pressed={scans[key]} onClick={() => setScans((current) => ({ ...current, [key]: true }))}>{scans[key] ? fill(strings.scanRecorded, { label: scanLabels[key].short }) : scanLabels[key].action}</button>)}</div></div>
        </> : <p className="tool-error" role="alert">{strings.noFiles}</p>}
        {invalidRows.length ? <button className="text-link error-report-button" type="button" onClick={() => void downloadErrors()}>{strings.errorReport}</button> : null}
        {exportState ? <p className="export-status" role="status" aria-live="polite">{exportState}</p> : null}
      </div> : null}
    </div>
  </section>;
}
