"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fill, uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import { prepareRows, parseCsvText, rowIsValid, type BarcodeFormat, type PreparedRow } from "@/lib/barcodes";
import { makeBarcodeSvg, type LabelOptions } from "@/lib/barcode-exports";

type Format = BarcodeFormat;
type ExportFormat = "zip" | "svg" | "png" | "pdf";
type Phase = "idle" | "working" | "success" | "error";
type Preset = { name: string; format: Format; height: number; moduleWidth: number; caption: string; showText: boolean };
type ScanKey = "first" | "middle" | "last";
type Strings = UiStrings["home"];

type Options = { format: Format; height: number; moduleWidth: number; showText: boolean; caption: string };
function labelOptions(row: PreparedRow, options: Options): LabelOptions & { row: number } {
  return { format: options.format, value: row.value, height: options.height, moduleWidth: options.moduleWidth, showText: options.showText, caption: row.caption || options.caption, row: row.originalRow };
}

async function readSpreadsheet(file: File): Promise<string> {
  const extension = file.name.toLowerCase().split(".").pop();
  if (extension === "xlsx" || extension === "xls") {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) throw new Error("empty workbook");
    return XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheet]);
  }
  const Papa = (await import("papaparse")).default;
  const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: true });
  if (parsed.errors.length && !parsed.data.length) throw new Error("invalid csv");
  return parsed.data.map((row) => row.map((cell) => String(cell ?? "")).join(",")).join("\n");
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

function usageThisMonth(): number {
  try {
    const key = new Date().toISOString().slice(0, 7);
    const stored = JSON.parse(localStorage.getItem("bbg-usage") ?? "{}") as { month?: string; count?: number };
    return stored.month === key ? Number(stored.count) || 0 : 0;
  } catch { return 0; }
}

function recordBatch() {
  try {
    localStorage.setItem("bbg-usage", JSON.stringify({ month: new Date().toISOString().slice(0, 7), count: usageThisMonth() + 1 }));
  } catch { /* Local generation still works when storage is unavailable. */ }
}

async function prepareBatch(rowsText: string, format: Format, caption: string): Promise<PreparedRow[]> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("generation_timeout")), 15000);
    window.setTimeout(() => {
      try {
        const matrix = parseCsvText(rowsText);
        resolve(prepareRows(matrix, format).map((row) => ({ ...row, caption: row.caption || caption })));
      } catch (cause) {
        reject(cause);
      } finally {
        window.clearTimeout(timeout);
      }
    }, 0);
  });
}

export function BulkBarcodeTool({ language = "en" }: { language?: string; strings?: Strings }) {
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
  const [error, setError] = useState("");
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

  const sourceCount = useMemo(() => rowsText.split(/\r?\n/).filter((line) => line.trim()).length, [rowsText]);
  const validRows = result.filter(rowIsValid);
  const invalidRows = result.filter((row) => !rowIsValid(row));
  const summary = result.length ? `${validRows.length === 1 ? fill(strings.validSummary, { count: 1 }) : fill(strings.validSummaryPlural, { count: validRows.length })} · ${invalidRows.length === 1 ? fill(strings.rejectedSummary, { count: 1 }) : fill(strings.rejectedSummaryPlural, { count: invalidRows.length })}` : "";
  const visibleRows = [...validRows.slice(0, 6), ...invalidRows].sort((a, b) => a.originalRow - b.originalRow);

  function updateSource(value: string) {
    setRowsText(value);
    setFileName("");
    setResult([]);
    setPhase("idle");
    setError("");
    setExportState("");
  }

  async function onFile(file?: File) {
    if (!file) return;
    setError("");
    setPhase("idle");
    try {
      const text = await readSpreadsheet(file);
      setRowsText(text);
      setFileName(file.name);
      setResult([]);
      setExportState("");
    } catch {
      updateSource("");
      setError(strings.fileError);
      setPhase("error");
    }
  }

  async function generate() {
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
    if (usageThisMonth() >= 20) {
      setError(strings.monthLimit);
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
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      setProgress(48);
      const prepared = await prepareBatch(rowsText, format, caption.trim());
      setResult(prepared);
      setScans({ first: false, middle: false, last: false });
      setProgress(100);
      recordBatch();
      const valid = prepared.filter(rowIsValid).length;
      setPhase(valid > 0 ? "success" : "error");
      if (valid === 0) setError(strings.noFiles);
    } catch {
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
      const { exportPng, exportSvg, exportZip, exportPdf, errorReportCsv } = await import("@/lib/barcode-exports");
      const labels = validRows.map((row) => labelOptions(row, { format, height, moduleWidth, showText, caption }));
      if (exportFormat === "png") await exportPng(labels[0]);
      else if (exportFormat === "svg") exportSvg(labels[0]);
      else if (exportFormat === "zip") await exportZip(labels);
      else await exportPdf(labels);
      setExportState(fill(strings.exportDone, { format: strings.exports[exportFormat] }));
    } catch {
      setExportState(strings.exportError);
    } finally { setExporting(false); }
  }

  async function downloadErrors() {
    const { errorReportCsv } = await import("@/lib/barcode-exports");
    download(new Blob([errorReportCsv(invalidRows)], { type: "text/csv;charset=utf-8" }), "barcode-error-report.csv");
  }

  function clearBatch() {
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
      <div className="tool-input-grid">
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
          <div className="format-field"><label htmlFor="format">{strings.formatLabel}</label><select id="format" name="format" data-tool-input="format" value={format} onChange={(event) => setFormat(event.target.value as Format)}>{(["code128", "ean13", "upca"] as Format[]).map((value) => <option key={value} value={value}>{strings.formats[value]}</option>)}</select></div>
          <div className="format-field"><label htmlFor="export">{strings.exportLabel}</label><select id="export" name="export" data-tool-input="export" value={exportFormat} onChange={(event) => setExportFormat(event.target.value as ExportFormat)}>{(["zip", "svg", "png", "pdf"] as ExportFormat[]).map((value) => <option key={value} value={value}>{strings.exports[value]}</option>)}</select></div>
        </div>
      </div>
      <details className="more-options">
        <summary>{strings.moreOptions}</summary>
        <div className="options-grid">
          <div className="option-field"><label htmlFor="bar-height">{strings.heightLabel}</label><input id="bar-height" name="height" type="number" min="20" max="120" value={height} onChange={(event) => setHeight(Number(event.target.value))} /></div>
          <div className="option-field"><label htmlFor="module-width">{strings.moduleWidthLabel}</label><input id="module-width" name="moduleWidth" type="number" min="1" max="6" step="0.5" value={moduleWidth} onChange={(event) => setModuleWidth(Number(event.target.value))} /></div>
          <div className="option-field"><label htmlFor="caption">{strings.captionLabel}</label><input id="caption" name="caption" type="text" value={caption} onChange={(event) => setCaption(event.target.value)} /></div>
          <label className="option-check"><input type="checkbox" checked={showText} onChange={(event) => setShowText(event.target.checked)} />{strings.showTextLabel}</label>
          <div className="option-field preset-field"><label htmlFor="preset-name">{strings.presetLabel}</label><input id="preset-name" value={presetName} placeholder={strings.presetPlaceholder} onChange={(event) => setPresetName(event.target.value)} /><button className="button-secondary" type="button" onClick={savePreset}>{strings.savePreset}</button></div>
          {presets.length ? <div className="preset-list"><strong>{strings.savedPresets}</strong>{presets.map((preset, index) => <div className="preset-item" key={`${preset.name}-${index}`}><span>{preset.name}</span><button type="button" className="text-link" onClick={() => { setFormat(preset.format); setHeight(preset.height); setModuleWidth(preset.moduleWidth); setCaption(preset.caption); setShowText(preset.showText); }}>{strings.applyPreset}</button><button type="button" className="text-link" onClick={() => removePreset(index)}>{strings.removePreset}</button></div>)}</div> : null}
        </div>
        {presetStatus ? <p className="field-hint" role="status">{presetStatus}</p> : null}
      </details>
      <button className="generate-button" type="button" aria-disabled={!sourceCount || phase === "working"} aria-busy={phase === "working"} disabled={phase === "working"} onClick={() => void generate()} data-jtbd-action="barcode.generate">{primaryLabel}</button>
      {phase === "working" ? <div className="working-state"><p>{strings.working}</p><div className="progress-track" role="progressbar" aria-label={strings.progressLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div></div> : null}
      {error && !(result.length && error === strings.noFiles) ? <p className="tool-error" role="alert">{error}</p> : null}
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
          <div className="export-row"><button className="button-primary export-button" type="button" disabled={exporting} aria-busy={exporting} onClick={() => void exportResult()}>{exporting ? strings.exportWorking : strings.exports[exportFormat]}</button><button className="button-secondary" type="button" onClick={clearBatch}>{strings.clear}</button></div>
          <div className="scan-check"><h3>{strings.scanTitle}</h3><p>{strings.scanHint}</p><div className="scan-actions">{(["first", "middle", "last"] as ScanKey[]).map((key) => <button key={key} className="button-secondary" type="button" aria-pressed={scans[key]} onClick={() => setScans((current) => ({ ...current, [key]: true }))}>{scans[key] ? fill(strings.scanRecorded, { label: scanLabels[key].short }) : scanLabels[key].action}</button>)}</div></div>
        </> : <p className="tool-error" role="alert">{strings.noFiles}</p>}
        {invalidRows.length ? <button className="text-link error-report-button" type="button" onClick={() => void downloadErrors()}>{strings.errorReport}</button> : null}
        {exportState ? <p className="export-status" role="status" aria-live="polite">{exportState}</p> : null}
      </div> : null}
    </div>
  </section>;
}
