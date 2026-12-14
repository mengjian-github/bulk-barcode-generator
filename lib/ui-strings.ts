export type UiLanguage = "en";

export type UiStrings = {
  language: string;
  home: {
    sourceLabel: string;
    sourceHint: string;
    sourcePlaceholder: string;
    chooseFile: string;
    selectedFile: string;
    loadSample: string;
    formatLabel: string;
    moreOptions: string;
    lessOptions: string;
    heightLabel: string;
    moduleWidthLabel: string;
    captionLabel: string;
    showTextLabel: string;
    productLabel: string;
    priceLabel: string;
    presetLabel: string;
    savePreset: string;
    savedPresets: string;
    emptyAction: string;
    generateAction: (count: number) => string;
    working: string;
    progressLabel: string;
    idleMessage: string;
    previewTitle: string;
    validSummary: (valid: number, total: number) => string;
    rejectedSummary: (count: number) => string;
    invalidValue: string;
    previewNote: (shown: number, total: number) => string;
    originalRow: (row: number) => string;
    exportPng: string;
    exportSvg: string;
    exportZip: string;
    exportPdf: string;
    exportWorking: string;
    exportDone: (format: string) => string;
    exportError: string;
    clear: string;
    clearError: string;
    fileError: string;
    rowLimit: string;
    sourceRequired: string;
    formats: Record<string, string>;
  };
  contact: {
    name: string;
    email: string;
    message: string;
    submit: string;
    sending: string;
    sent: string;
    failed: string;
  };
  pricing: {
    monthly: string;
    yearly: string;
    month: string;
    billedYearly: (amount: string) => string;
    save: string;
    recommended: string;
    perMonth: string;
    noCharge: string;
  };
  chrome: {
    menu: string;
    close: string;
    skip: string;
  };
};

const en: UiStrings = {
  language: "en",
  home: {
    sourceLabel: "Spreadsheet values",
    sourceHint: "Paste one barcode value per row, or choose a CSV or Excel file.",
    sourcePlaceholder: "SKU-1001\nSKU-1002\nSKU-1003",
    chooseFile: "Choose file",
    selectedFile: "Loaded file",
    loadSample: "Try a sample",
    formatLabel: "Barcode format",
    moreOptions: "More options",
    lessOptions: "Fewer options",
    heightLabel: "Bar height",
    moduleWidthLabel: "Module width",
    captionLabel: "Custom caption",
    showTextLabel: "Show value below bars",
    productLabel: "Product name column",
    priceLabel: "Price column",
    presetLabel: "Preset name",
    savePreset: "Save preset on this device",
    savedPresets: "Local presets",
    emptyAction: "Add barcode values",
    generateAction: (count) => `Generate ${count} barcode${count === 1 ? "" : "s"}`,
    working: "Checking values and drawing barcodes…",
    progressLabel: "Batch progress",
    idleMessage: "Your checked rows and barcode preview will appear here.",
    previewTitle: "Your barcode batch",
    validSummary: (valid, total) => `${valid} of ${total} rows ready to export`,
    rejectedSummary: (count) => `${count} invalid ${count === 1 ? "row" : "rows"}`,
    invalidValue: "Invalid for this format",
    previewNote: (shown, total) => `Previewing ${shown} of ${total} accepted rows, in source order.`,
    originalRow: (row) => `Original row ${row}`,
    exportPng: "Download first PNG",
    exportSvg: "Download first SVG",
    exportZip: "Download all as ZIP",
    exportPdf: "Download PDF labels",
    exportWorking: "Preparing download…",
    exportDone: (format) => `${format.toUpperCase()} download is ready.`,
    exportError: "The export could not be prepared. Try a smaller batch or another format.",
    clear: "Clear batch",
    clearError: "Dismiss",
    fileError: "That file could not be read. Choose a CSV, XLSX or XLS file, or paste rows instead.",
    rowLimit: "The free tool accepts up to 100 rows in one batch. Split the list and try again.",
    sourceRequired: "Add at least one barcode value first.",
    formats: { code128: "Code 128", code39: "Code 39", ean13: "EAN-13", upc: "UPC-A", itf14: "ITF-14" },
  },
  contact: {
    name: "Name",
    email: "Email",
    message: "Message",
    submit: "Send message",
    sending: "Sending your message…",
    sent: "Your message was stored for the owner.",
    failed: "The message was not stored. Check the fields and try again.",
  },
  pricing: {
    monthly: "Monthly",
    yearly: "Yearly",
    month: "month",
    billedYearly: (amount) => `Billed $${amount} yearly`,
    save: "Save 17% compared with monthly billing",
    recommended: "Recommended",
    perMonth: "/month",
    noCharge: "Free, no checkout",
  },
  chrome: { menu: "Open navigation", close: "Close navigation", skip: "Skip to main content" },
};

export function uiStringsFor(_language: string = "en"): UiStrings {
  return en;
}

export default en;
