'use strict';
const fs = require('node:fs');
const path = require('node:path');
(async () => {
 const root = path.resolve(__dirname, '../../output/signal-work-20261116');
 const response = await fetch('https://aka.ms/vs/17/release/channel', { signal: AbortSignal.timeout(120000) });
 if (!response.ok) throw new Error(`VS channel HTTP ${response.status}`);
 const channel = await response.json();
 fs.writeFileSync(path.join(root, 'vs17-channel.json'), JSON.stringify(channel, null, 2));
 const item = channel.channelItems.find(x => x.id === 'Microsoft.VisualStudio.Manifests.VisualStudio');
 if (!item || !item.payloads?.length) throw new Error('VS manifest missing from channel');
 const payload = item.payloads[0];
 const r = await fetch(payload.url, { signal: AbortSignal.timeout(120000) });
 if (!r.ok) throw new Error(`VS manifest HTTP ${r.status}`);
 console.log('HTTP', r.status, 'headers', JSON.stringify(Object.fromEntries(r.headers)));
 const bytes = Buffer.from(await r.arrayBuffer());
 console.log('first', bytes.subarray(0, 100).toString('utf8')); 
 const crypto = require('node:crypto');
 const hash = crypto.createHash('sha256').update(bytes).digest('hex');
 if (hash.toLowerCase() !== payload.sha256.toLowerCase()) throw new Error(`VS manifest SHA256 mismatch: bytes=${bytes.length}, expected=${payload.size}, actual=${hash}`);
 fs.writeFileSync(path.join(root, 'vs17-manifest.json'), bytes);
 console.log(`Validated ${payload.url}`);
})().catch(e => { console.error(e); process.exitCode = 1; });


