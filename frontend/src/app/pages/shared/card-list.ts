/* The cards view of a list (mapper records, sources, schemas): filtered by a text on some fields, sorted by name, shown
 * a page at a time, as the table does with its filters and its pager. */
export class CardList<T> {
  items: T[] = [];
  filter = '';
  page = 1;
  pageSize: number;

  constructor(
    private readonly text: (item: T) => string,
    private readonly name: (item: T) => string,
    pageSize = 12
  ) {
    this.pageSize = pageSize;
  }

  load(items: T[]): void {
    this.items = Array.isArray(items) ? items : [];
    this.page = Math.min(this.page, this.pages) || 1;
  }

  get filtered(): T[] {
    const words = this.filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.items
      .filter((item) => {
        const text = (this.text(item) || '').toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => (this.name(a) || '').localeCompare(this.name(b) || '', undefined, { sensitivity: 'base' }));
  }

  get pages(): number {
    return Math.max(1, Math.ceil(this.filtered.length / this.pageSize));
  }

  get visible(): T[] {
    const start = (Math.min(this.page, this.pages) - 1) * this.pageSize;
    return this.filtered.slice(start, start + this.pageSize);
  }

  setFilter(value: string): void {
    this.filter = value || '';
    this.page = 1;
  }

  setPageSize(size: number): void {
    const first = (this.page - 1) * this.pageSize;
    this.pageSize = Number(size) || this.pageSize;
    this.page = Math.floor(first / this.pageSize) + 1;
  }

  go(page: number): void {
    this.page = Math.max(1, Math.min(this.pages, page));
  }

  reset(): void {
    this.filter = '';
    this.page = 1;
  }
}
