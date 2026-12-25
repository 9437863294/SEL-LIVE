import type { ExcelColumn } from '@/lib/report-excel';

/** Column shapes for the reports' workbooks: real dates and amounts, so Excel can sort and add them. */
export const textColumn = (header: string, key: string, width = 20): ExcelColumn => ({ header, key, width });
export const countColumn = (header: string, key: string, width = 12): ExcelColumn => ({ header, key, width, numFmt: '0' });
export const moneyColumn = (header: string, key: string, width = 16): ExcelColumn => ({ header, key, width, numFmt: '#,##0.00' });
export const hoursColumn = (header: string, key: string, width = 14): ExcelColumn => ({ header, key, width, numFmt: '0.0' });
export const percentColumn = (header: string, key: string, width = 12): ExcelColumn => ({ header, key, width, numFmt: '0.0"%"' });
export const dayColumn = (header: string, key: string, width = 14): ExcelColumn => ({ header, key, width, numFmt: 'dd-mmm-yyyy' });
export const stampColumn = (header: string, key: string, width = 20): ExcelColumn => ({ header, key, width, numFmt: 'dd-mmm-yyyy hh:mm' });

/** exceljs writes a date's UTC clock into the sheet, so both of these put the local reading there. */
export const excelDay = (date?: string | null): Date | null => {
  const day = date ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : null;
  return day && !Number.isNaN(day.getTime()) ? day : null;
};
export const excelStamp = (ms: number): Date | null => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000) : null);
