import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TallyConnectorClient } from './tallyClient.ts';
import { TallySyncBridge } from './syncBridge.ts';

export * from './xmlBuilders.ts';
export * from './xmlParsers.ts';
export * from './tallyClient.ts';
export * from './syncBridge.ts';

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const args = process.argv.slice(2);
  if (args.includes('--sync')) {
    const bridge = new TallySyncBridge();
    const result = await bridge.runOnce();
    console.log('[Tally Sync Bridge Cycle]', JSON.stringify(result, null, 2));
  } else if (args.includes('--watch')) {
    const idx = args.indexOf('--interval');
    const intervalSec = idx >= 0 ? Math.max(10, Number(args[idx + 1] || 60)) : 60;
    const bridge = new TallySyncBridge();
    console.log(`[Tally Sync Bridge] Polling every ${intervalSec}s...`);
    const tick = async () => {
      try {
        const res = await bridge.runOnce();
        console.log('[Tally Sync Bridge Cycle]', JSON.stringify(res));
      } catch (err) {
        console.error('[Tally Sync Bridge Error]', err instanceof Error ? err.message : err);
      }
    };
    await tick();
    setInterval(() => {
      void tick();
    }, intervalSec * 1000);
  } else {
    const client = new TallyConnectorClient();
    const status = await client.ping();
    console.log('[Tally Connector Probe]', status);
  }
}
