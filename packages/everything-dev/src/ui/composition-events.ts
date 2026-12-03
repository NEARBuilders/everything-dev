import { EventClient } from "@tanstack/devtools-event-client";

export type CompositionEventMap = {
  "generation-joined": { remotes: string[]; digest: string; timestamp: number };
  "generation-retired": { reason: string; timestamp: number };
  "remote-dropped": { remote: string; reason: string; timestamp: number };
  "skew-refusal": { subject: string; message: string; timestamp: number };
};

class CompositionEventsClient extends EventClient<CompositionEventMap> {
  constructor() {
    super({
      pluginId: "composition-events",
      enabled: process.env.NODE_ENV !== "production",
    });
  }
}

export const compositionEvents = new CompositionEventsClient();
