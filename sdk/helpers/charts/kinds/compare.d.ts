// Spec types for the comparison kinds: dumbbell, slope, lollipop,
// bump, barrace. Each kind adds one entry, keyed by its kind name, with `kind` required.
// The charts guide in the Inlay docs has examples.
import type { CommonSpec } from '../inlay-charts.js';

/** A numeric field: its name, or the name with a display name and an Intl.NumberFormat format or label template ("{value} kg"). */
export type CompareValue = string | { field: string; name?: string; format?: Intl.NumberFormatOptions | string };
/** A field holding names (items, periods): its name, or the name with a display name. */
export type CompareName = string | { field: string; name?: string };

/** Long data shared by slope, bump and barrace: one row per item and period. Repeated rows are added together. */
export interface CompareLong {
  /** One line or bar per value of this field. */
  item: CompareName;
  /** Numbers and dates are put in order; other text keeps the order it first appears in. */
  period: CompareName;
  value: CompareValue;
}

/** Two values per category joined by a line: `from` a hollow dot, `to` a filled dot. */
export interface DumbbellSpec extends CommonSpec {
  kind: 'dumbbell';
  category: string;
  from: CompareValue;
  to: CompareValue;
  /** Display name of the first value (default: the field's name). Must differ from toName. */
  fromName?: string;
  /** Display name of the second value (default: the field's name). */
  toName?: string;
  /** 'none' (data order, default), 'from' or 'to' (largest first), 'change' (largest rise first). */
  sort?: 'none' | 'from' | 'to' | 'change';
  /** true (default): categories down the y axis. */
  horizontal?: boolean;
}

/** One line per item from the first period to the last; two or more periods. The first three items are coloured. */
export interface SlopeSpec extends CommonSpec, CompareLong {
  kind: 'slope';
}

/** A ranked bar drawn as a stem and a dot. Repeated categories are added together. */
export interface LollipopSpec extends CommonSpec {
  kind: 'lollipop';
  category: string;
  value: CompareValue;
  /** 'desc' (default), 'asc' or 'none' (data order). Rank is always by value, largest first. */
  sort?: 'desc' | 'asc' | 'none';
  /** Draw the first n categories and add the rest together as Other. The table keeps every category. */
  top?: number;
  /** true (default): categories down the y axis. */
  horizontal?: boolean;
}

/** Rank over time: rank 1 is the highest value in its period; two or more periods. */
export interface BumpSpec extends CommonSpec, CompareLong {
  kind: 'bump';
  /** Draw ranks 1 to n. */
  top?: number;
}

/** A bar race with a Play/Pause button and a period slider. Opens on the last period unless autoplay is set. */
export interface BarraceSpec extends CommonSpec, CompareLong {
  kind: 'barrace';
  /** Bars drawn per period. */
  top?: number;
  /** Above zero. 1 (default) is 1.5 seconds a period; 2 is twice as fast. */
  speed?: number;
  /** Play from the first period once drawn, unless the reader prefers reduced motion, animation is false or the preset is print. */
  autoplay?: boolean;
}

export interface CompareSpecs {
  dumbbell: DumbbellSpec;
  slope: SlopeSpec;
  lollipop: LollipopSpec;
  bump: BumpSpec;
  barrace: BarraceSpec;
}
