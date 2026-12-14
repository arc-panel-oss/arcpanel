// One app of the dual run (E49 spec §7): its origin, its own cookie jar, and a recorder of every
// exchange, written to CONTRACT_OUT/<app>/<suite>.json when the process exits.
//
// Environment of a run:
//   CONTRACT_APP     php | rust (the name of the record)
//   CONTRACT_BASE    the app's origin, https://<host>:<port>
//   CONTRACT_LOGINS  folder with <user>.pass files of the demo accounts (08-demo-seed.sh) and
//                    the access keys of setup (<user>.key)
//   CONTRACT_OUT     folder of the records
//   CONTRACT_RUN     id shared by both runs, so throw-away names are the same in both
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { csrfToken } from './csrf.js';

export const APP = env('CONTRACT_APP');
export const BASE = env('CONTRACT_BASE').replace(/\/+$/, '');
export const RUN = env('CONTRACT_RUN');
const LOGINS = env('CONTRACT_LOGINS');
const OUT = env('CONTRACT_OUT');

// The test server's certificate is self-signed.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const records = [];
let suite = 'contract';

/** Names the record file after the test file (`auth.contract.js` → `auth.json`). */
export function suiteName(url) {
	suite = basename(new URL(url).pathname).replace(/\.contract\.js$/, '');
}

process.on('exit', () => {
	const dir = join(OUT, APP);
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, `${suite}.json`),
		`${JSON.stringify({ app: APP, origin: BASE, records }, null, '\t')}\n`,
	);
});

function env(name) {
	const value = process.env[name];
	if (!value) {
		throw new Error(`${name} is not set (see test/contract/README.md)`);
	}
	return value;
}

/** The password of a demo account; never logged or recorded. */
export function password(user) {
	return readFileSync(join(LOGINS, `${user}.pass`), 'utf8').trim();
}

/** The access key (`ID:SECRET`) setup made for a demo account; never logged or recorded. */
export function accessKey(user) {
	return readFileSync(join(LOGINS, `${user}.key`), 'utf8').trim();
}

/**
 * Runs a v-* command of the server (the suite runs as root on arcpanel-test) to set up or clean
 * up the state of a test; its output, parsed as JSON when `json` is set.
 * @param {string} command
 * @param {string[]} args
 */
export function cli(command, args, json = false) {
	const out = execFileSync(`/usr/local/arcpanel/bin/${command}`, args, { encoding: 'utf8' });
	return json ? JSON.parse(out || '{}') : out;
}

/**
 * A TOTP code (RFC 6238: SHA-1, 6 digits, 30 seconds) of the 2FA account `user` of
 * setup-2fa.sh, for a time step later than any code used before, by either run: the server may
 * refuse a code twice. Waits for that step and keeps 5 seconds of it.
 */
export async function freshTotp(user) {
	const stepFile = join(LOGINS, `${user}.step`);
	const used = Number(readFileSync(stepFile, 'utf8').trim() || 0);
	for (;;) {
		const now = Date.now() / 1000;
		const step = Math.floor(now / 30);
		if (step > used && now - step * 30 < 25) {
			writeFileSync(stepFile, `${step}\n`, { mode: 0o600 });
			return hotp(readFileSync(join(LOGINS, `${user}.totp`), 'utf8').trim(), step);
		}
		await sleep(1000);
	}
}

function hotp(base32, counter) {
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

/** A browser of one app: cookies by name, the last CSRF token seen. */
export class Browser {
	constructor() {
		this.cookies = new Map();
		this.token = '';
	}

	/**
	 * One exchange, recorded under `step` unless `record` is false. Redirects are not followed.
	 * @param {string} step unique name of the exchange in its test
	 * @param {string} method
	 * @param {string} path
	 * @param {object} [options]
	 * @param {Record<string,string>} [options.form] urlencoded body; `_token` is added unless given
	 * @param {Record<string,string>} [options.headers]
	 * @param {string} [options.body] a raw body
	 * @param {Array<[RegExp,string]>} [options.volatile] replacements of values that differ by
	 *   nature (timestamps of the moment), applied to the body of both records before comparing
	 * @param {Array<[RegExp,string]>} [options.redact] replacements applied to the body before it
	 *   is recorded, for a secret the answer carries (the session password of the webmail sign-on)
	 * @param {boolean} [options.record]
	 */
	async send(step, method, path, options = {}) {
		const headers = { Accept: 'text/html,application/xhtml+xml', ...options.headers };
		let body = options.body;
		if (options.form) {
			const form = new URLSearchParams(options.form);
			if (!form.has('_token') && this.token) {
				form.set('_token', this.token);
			}
			body = form.toString();
			headers['Content-Type'] = 'application/x-www-form-urlencoded';
		}
		if (this.cookies.size > 0) {
			headers.Cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
		}
		const response = await fetch(`${BASE}${path}`, { method, headers, body, redirect: 'manual' });
		const text = await response.text();
		for (const line of response.headers.getSetCookie()) {
			const [pair] = line.split(';');
			const at = pair.indexOf('=');
			const name = pair.slice(0, at).trim();
			const value = pair.slice(at + 1).trim();
			if (value === '' || value === 'deleted' || /max-age=0\b/i.test(line)) {
				this.cookies.delete(name);
			} else {
				this.cookies.set(name, value);
			}
		}
		const recorded = (options.redact ?? []).reduce(
			(body, [pattern, replacement]) => body.replace(pattern, replacement),
			text,
		);
		const token = csrfToken(text);
		if (token) {
			this.token = token;
		}
		const answer = { status: response.status, headers: response.headers, body: text };
		if (options.record !== false) {
			records.push({
				step,
				request: { method, path, headers: requestHeaderNames(options.headers) },
				status: response.status,
				headers: Object.fromEntries(
					[...response.headers].filter(([name]) => name !== 'set-cookie').map(([n, v]) => [n, v]),
				),
				setCookie: response.headers.getSetCookie(),
				body: recorded,
				volatile: (options.volatile ?? []).map(([pattern, replacement]) => [
					pattern.source,
					pattern.flags,
					replacement,
				]),
			});
		}
		return answer;
	}

	/** Signs in with the demo account `user` through the login form; not recorded. */
	async signIn(user) {
		await this.send('', 'GET', '/login', { record: false });
		const answer = await this.send('', 'POST', '/login', {
			form: { user, password: password(user) },
			record: false,
		});
		if (answer.status !== 302 || /\/login(\/|$)/.test(String(answer.headers.get('location')))) {
			throw new Error(
				`sign-in of ${user} failed on ${APP}: ${answer.status} ${answer.headers.get('location')}`,
			);
		}
		// The page after sign-in carries the session's CSRF token.
		await this.send('', 'GET', '/_styleguide', { record: false });
		return this;
	}
}

function requestHeaderNames(headers = {}) {
	return Object.keys(headers)
		.map((name) => name.toLowerCase())
		.sort();
}
