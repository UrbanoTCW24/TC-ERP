/** Filas de parámetros del certificate_sheet (misma forma que certificateSheetHtml). */
export type SheetRow = {
  section: string;
  name: string;
  read: string;
  expected: string;
  state: string;
};

export type PhysicalRow = {
  name: string;
  read: string;
  expected: string;
  state: string;
};