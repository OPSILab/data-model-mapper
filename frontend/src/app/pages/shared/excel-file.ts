/* Excel files in the browser: read as base64 (as the mapper wants them in the body), recognised from their base64. */

// what a base64 Excel file starts with: zip (.xlsx) "UEsDB", OLE2 (.xls) "0M8R4KGx"
const EXCEL_BASE64 = /^(data:[^,]*;base64,)?(UEsDB|0M8R4KGx)/;

export function isExcelBase64(text: unknown): boolean {
  return typeof text === 'string' && EXCEL_BASE64.test(text.slice(0, 80));
}

/** The bytes of a file as base64 (without the data: prefix). */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*;base64,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
