/** נקודה במערכת הקואורדינטות של דף ה-PDF עצמו (לא של המסך), ולכן היא נכונה בכל סיבוב וזום. */
export type Pt = [number, number];

export interface Stroke {
  kind: 'pen' | 'marker';
  color: string;
  width: number;
  points: Pt[];
}

export interface Cover {
  kind: 'cover';
  from: Pt;
  to: Pt;
}

export interface TextMark {
  kind: 'text';
  text: string;
  color: string;
  size: number;
  center: Pt;
  /** סיבוב התצוגה הכולל של הדף ברגע שהטקסט נכתב. */
  angle: number;
}

export type Mark = Stroke | Cover | TextMark;

export interface PageItem {
  readonly id: string;
  readonly sourceId: string;
  readonly index: number;
  /** סיבוב שהמשתמש הוסיף, בנוסף לסיבוב המקורי של הדף. */
  readonly rotation: number;
  readonly marks: readonly Mark[];
}
