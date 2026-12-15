import JsBarcode from "jsbarcode";
import type { BarcodeFormat, PreparedRow } from "./barcodes";

export type LabelOptions = {
  format: BarcodeFormat;
  value: string;
  height: number;
  moduleWidth: number;
  showText: boolean;
  caption: string;
};

export function makeBarcodeSvg(options: LabelOptions): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  JsBarcode(svg, options.value, {
    format: options.format === "upca" ? "UPC" : options.format,
    height: options.height,
    width: options.moduleWidth,
    displayValue: options.showText,
    margin: 10,
    marginLeft: 11 * options.moduleWidth,
    marginRight: 11 * options.moduleWidth,
    background: "#ffffff",
    lineColor: "#0d292d",
    font: "Arial",
    fontSize: 16,
    textMargin: 5,
  });
  if (options.caption.trim()) {
    const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
    title.textContent = options.caption.trim();
    svg.prepend(title);
    const width = parseFloat(svg.getAttribute("width") || "0");
    const height = parseFloat(svg.getAttribute("height") || "0");
    if (width > 0 && height > 0) {
      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      const caption = options.caption.trim();
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("x", String(width / 2));
      text.setAttribute("y", String(height + 12));
      text.setAttribute("font-family", "Arial, sans-serif");
      text.setAttribute("font-size", "14");
      text.setAttribute("fill", "#0d292d");
      const meter = document.createElement("canvas").getContext("2d");
      if (meter) {
        meter.font = "14px Arial, sans-serif";
        if (meter.measureText(caption).width > width - 16) {
          text.setAttribute("lengthAdjust", "spacingAndGlyphs");
          text.setAttribute("textLength", String(width - 16));
        }
      }
      text.textContent = caption;
      svg.setAttribute("height", String(height + 22));
      svg.setAttribute("viewBox", ["0", "0", width, height + 22].join(" "));
      svg.append(text);
    }
  }
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${options.format} barcode for ${options.value}`);
  return svg;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportSvg(options: LabelOptions & { row: number }) {
  const source = new XMLSerializer().serializeToString(makeBarcodeSvg(options));
  download(new Blob([source], { type: "image/svg+xml;charset=utf-8" }), `${options.row}-${safeName(options.value)}.svg`);
}

async function pngBlob(options: LabelOptions, scale = 2): Promise<Blob> {
  const svg = makeBarcodeSvg(options);
  const source = new XMLSerializer().serializeToString(svg);
  const svgUrl = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Barcode image could not be rasterized"));
      image.src = svgUrl;
    });
    const width = Number(svg.getAttribute("width")) || image.width || 300;
    const height = Number(svg.getAttribute("height")) || image.height || 140;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png"));
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export async function exportPng(options: LabelOptions & { row: number }) {
  download(await pngBlob(options), `${options.row}-${safeName(options.value)}.png`);
}

const safeName = (value: string) => value.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "barcode";

export async function exportZip(labels: Array<LabelOptions & { row: number }>) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const manifest = ["original_row,value,format"];
  for (const label of labels) {
    const png = await pngBlob(label);
    zip.file(`${String(label.row).padStart(4, "0")}-${safeName(label.value)}.png`, png);
    manifest.push(`${label.row},"${label.value.replace(/"/g, '""')}",${label.format}`);
  }
  zip.file("source-order.csv", manifest.join("\n"));
  download(await zip.generateAsync({ type: "blob" }), "barcode-batch.zip");
}

export async function exportPdf(labels: Array<LabelOptions & { row: number }>) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const columns = 3;
  const rows = 8;
  const cellWidth = 210 / columns;
  const cellHeight = 297 / rows;
  for (let index = 0; index < labels.length; index += 1) {
    if (index > 0 && index % (columns * rows) === 0) pdf.addPage();
    const label = labels[index];
    const slot = index % (columns * rows);
    const column = slot % columns;
    const row = Math.floor(slot / columns);
    const blob = await pngBlob(label);
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("PDF image encoding failed"));
      reader.readAsDataURL(blob);
    });
    const dimensions = pdf.getImageProperties(data);
    const scale = Math.min((cellWidth - 8) / dimensions.width, (cellHeight - 11) / dimensions.height);
    const width = dimensions.width * scale;
    const height = dimensions.height * scale;
    const x = column * cellWidth + (cellWidth - width) / 2;
    const y = row * cellHeight + 4 + (cellHeight - 11 - height) / 2;
    pdf.addImage(data, "PNG", x, y, width, height, undefined, "FAST");
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7);
    pdf.setTextColor(82, 107, 108);
    pdf.text(`Original row ${label.row}`, x, Math.min(y + height + 4, 294));
  }
  download(pdf.output("blob"), "barcode-labels.pdf");
}

export function errorReportCsv(rows: PreparedRow[]) {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  return [["original_row", "value", "caption", "status", "errors"], ...rows.map((row) => [String(row.originalRow), row.value, row.caption, row.valid ? "valid" : "invalid", row.errors.join(" ")])].map((line) => line.map(quote).join(",")).join("\n");
}
