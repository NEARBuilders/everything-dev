import { compositionEvents } from "everything-dev/ui/composition-events";
import { useEffect, useState } from "react";

interface CompositionEventRow {
  id: number;
  type: string;
  label: string;
  timestamp: number;
}

const SUFFIXES = [
  "generation-joined",
  "generation-retired",
  "remote-dropped",
  "skew-refusal",
] as const;

let rowId = 0;

const nextRowId = (): number => {
  rowId += 1;
  return rowId;
};

export function CompositionEventsPanel() {
  const [events, setEvents] = useState<CompositionEventRow[]>([]);

  useEffect(() => {
    const append = (type: string, label: string) => {
      setEvents((previous) =>
        [{ id: nextRowId(), type, label, timestamp: Date.now() }, ...previous].slice(0, 50),
      );
    };
    const cleanups = SUFFIXES.map((suffix) =>
      compositionEvents.on(
        suffix,
        (event) => {
          append(event.type, JSON.stringify(event.payload));
        },
        { withEventTarget: true },
      ),
    );
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const append = (type: string, label: string) => {
      setEvents((previous) =>
        [{ id: nextRowId(), type, label, timestamp: Date.now() }, ...previous].slice(0, 50),
      );
    };
    const source = new EventSource("/composition-events");
    const onHostEvent = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as {
          type: string;
          subject: string;
          detail: string;
        };
        append(`host:${parsed.type}`, `${parsed.subject} — ${parsed.detail}`);
      } catch {
        return;
      }
    };
    source.addEventListener("composition-event", onHostEvent as EventListener);
    return () => {
      source.removeEventListener("composition-event", onHostEvent as EventListener);
      source.close();
    };
  }, []);

  return (
    <div
      className="flex flex-col gap-1 p-2 font-mono text-xs"
      data-testid="composition-events-panel"
    >
      <div className="text-muted-foreground">Composition events (latest 50)</div>
      {events.length === 0 ? (
        <div className="text-muted-foreground" data-testid="composition-events-empty">
          No events yet — recompose the runtime to see generation joins, drops, and retirements.
        </div>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {events.map((event) => (
            <li key={event.id} data-testid="composition-events-row">
              <span className="text-muted-foreground">
                {new Date(event.timestamp).toLocaleTimeString()}
              </span>{" "}
              <span className="text-foreground">{event.type}</span> {event.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
