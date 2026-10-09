import { constants, enableCompileCache } from 'node:module';
import process from 'node:process';
import { threadId } from 'node:worker_threads';

// Loaded before the CLI, and inherited through NODE_OPTIONS by Node descendants.
const actual = enableCompileCache();
const disabled = actual.status === constants.compileCacheStatus.DISABLED;
const proof = { kind: 'receipt-node-native-cache-status', pid: process.pid, threadId, node: process.versions.node, status: disabled ? 'DISABLED' : 'REFUSED', actual };
process.stderr.write(`AIDRAW_RECEIPT_CACHE_STATUS ${JSON.stringify(proof)}\n`);
if (!disabled) throw new Error('Receipt child did not report native DISABLED compile-cache status.');
