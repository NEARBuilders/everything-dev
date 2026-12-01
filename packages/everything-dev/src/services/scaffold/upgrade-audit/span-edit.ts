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
    if (edit.start < cursor) {
      throw new Error(
        `applySpanEdits: overlapping spans corrupt the result — [${edit.start}, ${edit.end}) intersects the previous edit ending at ${cursor}. ` +
          "Producers must emit disjoint spans (nest and filter before applying).",
      );
    }
    result += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return result + source.slice(cursor);
};
