/** A local webhook receiver that records every delivery. */
import { createServer, type ServerResponse } from "node:http";

export type Delivery = {
  eventId: string;
  answeredAt: number | null;
  answer: () => void;
};

export type Receiver = {
  url: string;
  deliveries: Delivery[];
  /** The most deliveries waiting for an answer at one time. */
  peak: () => number;
  close: () => void;
};

/** Answers after `delayMs`, or only when `answer()` is called. */
export async function startReceiver(
  delayMs: number | null,
  status = 204,
): Promise<Receiver> {
  const deliveries: Delivery[] = [];
  let waiting = 0;
  let peak = 0;
  const open = new Set<ServerResponse>();
  const server = createServer((request, response) => {
    request.resume();
    open.add(response);
    peak = Math.max(peak, (waiting += 1));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delivery: Delivery = {
      eventId: String(request.headers["x-steering-event-id"]),
      answeredAt: null,
      answer: () => {
        if (response.writableEnded || response.destroyed) return;
        delivery.answeredAt = Date.now();
        response.writeHead(status).end();
      },
    };
    deliveries.push(delivery);
    if (delayMs !== null) timer = setTimeout(delivery.answer, delayMs);
    response.on("close", () => {
      waiting -= 1;
      clearTimeout(timer);
      open.delete(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${address.port}/revalidate`,
    deliveries,
    peak: () => peak,
    close: () => {
      for (const response of open) response.destroy();
      server.close();
    },
  };
}
