// Les seuls types dont la fonction « banque » se sert (code tiers : pdf-lib.js).
export declare class PDFDocument {
  static load(octets: Uint8Array, options?: { password?: string; updateMetadata?: boolean }): Promise<PDFDocument>;
  save(): Promise<Uint8Array>;
  static create(options?: { updateMetadata?: boolean }): Promise<PDFDocument>;
  getPageIndices(): number[];
  copyPages(source: PDFDocument, rangs: number[]): Promise<unknown[]>;
  addPage(page: unknown): unknown;
}
