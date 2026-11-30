export type SpanEdit = {
  start: number;
  end: number;
  text: string;
};

export const applySpanEdits = (source: string, edits: SpanEdit[]): string => {
  if (edits.length === 0) return source;
  const ordered = [...edits].sort((a, b) => a.start - b.start);
  let result = "";
  let cursor = 0;
  for (const edit of ordered) {
    result += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return result + source.slice(cursor);
};
