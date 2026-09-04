// Shared domain types for the visual A/B tool.

export interface Change {
  /** CSS selector that uniquely targets the element on the target page. */
  selector: string;
  type: 'text' | 'html' | 'style' | 'attribute' | 'hide';
  /** Style property name (e.g. "color") or attribute name, when applicable. */
  property?: string;
  value: string;
}

export interface Variant {
  id: string;
  name: string;
  /** Target page URL this variant applies to. */
  url: string;
  /** Traffic share 0..100. */
  traffic: number;
  changes: Change[];
  createdAt: number;
}

/** Shape of the on-disk store: target URL -> its variants. */
export type Store = Record<string, Variant[]>;
