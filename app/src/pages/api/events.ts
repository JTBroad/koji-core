import type { APIRoute } from 'astro';
import { engine } from '../../lib/engine';

// Server-Sent Events: "log" for each new log line, "change" when a run starts/ends or settings change.
export const GET: APIRoute = ({ request }) => {
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const onLog = (line: string) => send('log', line);
      const onChange = () => send('change', {});
      const onChat = (e: unknown) => send('chat', e);
      const onLeftovers = () => send('leftovers', {});
      engine.on('log', onLog);
      engine.on('change', onChange);
      engine.on('chat', onChat);
      engine.on('leftovers', onLeftovers);
      const ping = setInterval(() => send('ping', {}), 25_000);
      cleanup = () => {
        clearInterval(ping);
        engine.off('log', onLog);
        engine.off('change', onChange);
        engine.off('chat', onChat);
        engine.off('leftovers', onLeftovers);
      };
      request.signal.addEventListener('abort', cleanup);
      send('change', {});
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' },
  });
};
