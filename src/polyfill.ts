import {Buffer} from 'buffer';
// @ton/core expects the Node.js Buffer.
globalThis.Buffer ??= Buffer as unknown as typeof globalThis.Buffer;
