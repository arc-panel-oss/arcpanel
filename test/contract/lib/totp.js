// The TOTP codes of the test accounts (RFC 6238: SHA-1, 6 digits, 30 seconds).
//
// As a program: `node totp.js < SECRET_FILE` prints the code of this moment.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PERIOD = 30;

export function hotp(base32, counter) {
	const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
	let bits = '';
	for (const char of base32.replace(/=+$/, '').toUpperCase()) {
		bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
	}
	const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
	const message = Buffer.alloc(8);
	message.writeBigUInt64BE(BigInt(counter));
	const digest = createHmac('sha1', key).update(message).digest();
	const offset = digest[digest.length - 1] & 0xf;
	const value = digest.readUInt32BE(offset) & 0x7fffffff;
	return String(value % 1_000_000).padStart(6, '0');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const secret = readFileSync(0, 'utf8').trim();
	console.log(hotp(secret, Math.floor(Date.now() / 1000 / PERIOD)));
}
