export type CompositionEventType = "join" | "retire" | "adopt" | "dev-error";

export type DevErrorSource = "error" | "unhandledrejection" | "console";

export interface DevErrorPayload {
  url: string;
  message: string;
  stack?: string;
  source: DevErrorSource;
  count?: number;
}

export interface CompositionEvent {
  id: number;
  type: CompositionEventType;
  subject: string;
  detail: string;
  at: string;
  devError?: DevErrorPayload;
}

const CAPACITY = 200;

const buffer: CompositionEvent[] = [];
const subscribers = new Set<(event: CompositionEvent) => void>();
let sequence = 0;

export function recordCompositionEvent(
  type: CompositionEventType,
  subject: string,
  detail: string,
  extra?: Pick<CompositionEvent, "devError">,
): CompositionEvent {
  sequence += 1;
  const event: CompositionEvent = {
    id: sequence,
    type,
    subject,
    detail,
    at: new Date().toISOString(),
    ...(extra ?? {}),
  };
  buffer.push(event);
  if (buffer.length > CAPACITY) buffer.splice(0, buffer.length - CAPACITY);
  for (const subscriber of subscribers) subscriber(event);
  return event;
}

export function recordDevError(payload: DevErrorPayload): CompositionEvent {
  return recordCompositionEvent("dev-error", payload.url, payload.message, {
    devError: payload,
  });
}

export function recentCompositionEvents(afterId?: number): CompositionEvent[] {
  if (afterId === undefined) return [...buffer];
  return buffer.filter((event) => event.id > afterId);
}

export function subscribeCompositionEvents(
  subscriber: (event: CompositionEvent) => void,
): () => void {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

export function compositionEventSubscriberCount(): number {
  return subscribers.size;
}
