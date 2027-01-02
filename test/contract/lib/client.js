// One app of the dual run (E49 spec §7): its origin, its own cookie jar, and a recorder of every
// exchange, written to CONTRACT_OUT/<app>/<suite>.json when the process exits.
//
// Environment of a run:
//   CONTRACT_APP     php | rust (the name of the record)
//   CONTRACT_BASE    the app's origin, https://<host>:<port>
//   CONTRACT_LOGINS  folder with <user>.pass files of the demo accounts (08-demo-seed.sh) and
//                    the access keys of setup (<user>.key)
//   CONTRACT_OUT     folder of the records
//   CONTRACT_RECORD  folder of this run in CONTRACT_OUT (the app's name by default)
//   CONTRACT_RUN     id shared by both runs, so throw-away names are the same in both
//   CONTRACT_POOL    folder of this app's run where poolKey() counts the keys it handed out
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';

import { csrfToken } from './csrf.js';
import { tarEntries } from './recording.js';
import { hotp, PERIOD } from './totp.js';

export const APP = env('CONTRACT_APP');
export const BASE = env('CONTRACT_BASE').replace(/\/+$/, '');
export const RUN = env('CONTRACT_RUN');
const LOGINS = env('CONTRACT_LOGINS');
const OUT = env('CONTRACT_OUT');
const RECORD = process.env.CONTRACT_RECORD || APP;
/** When the preparation of the server began, for a recording or a replay (run.sh). */
const SEEDED = Number(process.env.CONTRACT_SEEDED ?? 0) * 1000;

// The test server's certificate is self-signed.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

/** The exchanges recorded so far. */
export const records = [];
/** The values answers showed once, by value: the name their record gets instead. */
const shownOnce = new Map();
let suite = 'contract';
let moments = {};
let suiteVolatile = [];

/**
 * Names the record file after the test file (`auth.contract.js` → `auth.json`), and what its answers
 * hold of the server and the moment of a run, for a recording (`moments` in lib/recording.js).
 * @param {string} url
 * @param {{differs?: string[], since?: number, daysBack?: number, utc?: boolean, volatile?: Array<[RegExp,string]>}} [values]
 *   `volatile` is that of `send`, for every answer of the suite
 */
export function suiteName(url, { volatile = [], ...values } = {}) {
	moments = values;
	suiteVolatile = volatile;
	suite = basename(new URL(url).pathname).replace(/\.contract\.js$/, '');
}

process.on('exit', () => {
	const dir = join(OUT, RECORD);
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, `${suite}.json`),
		`${JSON.stringify({ app: APP, origin: BASE, seeded: SEEDED, moments, records }, null, '\t')}\n`,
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
 * A key (`ID:SECRET`) of the pool of setup-keys.sh: `write` (v2-write), `read` (v2-read) or
 * `area` (one area set) of a demo account, never handed out before in this app's run. Both runs
 * take the keys in the same order, so each key serves the same exchanges on both apps and
 * `X-RateLimit-Remaining` is the same. Never logged or recorded.
 * @param {string} user
 * @param {'write' | 'read' | 'area'} kind
 */
export function poolKey(user, kind = 'write') {
	const dir = env('CONTRACT_POOL');
	mkdirSync(dir, { recursive: true });
	const counter = join(dir, `${user}.${kind}`);
	const used = existsSync(counter) ? Number(readFileSync(counter, 'utf8').trim()) : 0;
	const file = join(LOGINS, 'pool', `${user}.${kind}.${used + 1}.key`);
	if (!existsSync(file)) {
		throw new Error(`the pool has no ${kind} key ${used + 1} of ${user}: raise CONTRACT_POOL_SIZE`);
	}
	writeFileSync(counter, `${used + 1}\n`);
	return readFileSync(file, 'utf8').trim();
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
		const step = Math.floor(now / PERIOD);
		if (step > used && now - step * PERIOD < 25) {
			writeFileSync(stepFile, `${step}\n`, { mode: 0o600 });
			return hotp(readFileSync(join(LOGINS, `${user}.totp`), 'utf8').trim(), step);
		}
		await sleep(1000);
	}
}

/**
 * Keeps the values an answer shows once (a webhook secret, an S3 key) out of every record, this
 * one and the later ones: each becomes `{once:<name>}`. A value that comes back on a later page
 * is therefore a difference between the apps, not a secret in a file.
 * @param {Record<string,RegExp>} patterns by name; the first group is the value
 * @returns {string[]} the names found
 */
function keepOnce(patterns, text) {
	const found = [];
	for (const [name, pattern] of Object.entries(patterns)) {
		const value = pattern.exec(text)?.[1];
		if (value) {
			shownOnce.set(decodeHtml(value), name);
			found.push(name);
		}
	}
	return found;
}

/** A private key with its body, such as those of the certificates in a downloaded backup. */
const PRIVATE_KEY =
	/-----BEGIN ([A-Z ]*)PRIVATE KEY-----[\sA-Za-z0-9+/=]+-----END \1PRIVATE KEY-----/g;

/**
 * `text` without the values shown once, as text, HTML, JSON and a URL write them, and without
 * private keys.
 */
function mask(text) {
	let masked = text.replace(PRIVATE_KEY, '{private key}');
	for (const [value, name] of shownOnce) {
		const forms = [
			value,
			encodeHtml(value),
			value.replaceAll('/', '\\/'),
			encodeURIComponent(value),
		];
		for (const form of new Set(forms)) {
			masked = masked.replaceAll(form, () => `{once:${name}}`);
		}
	}
	return masked;
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };

function encodeHtml(text) {
	return text.replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

function decodeHtml(text) {
	return Object.entries(ENTITIES)
		.reverse()
		.reduce((decoded, [char, entity]) => decoded.replaceAll(entity, char), text);
}

/** A urlencoded body; a field with a list is sent once per value (`items[]`). */
function encodeForm(fields, token) {
	const form = new URLSearchParams();
	for (const [name, value] of Object.entries(fields)) {
		for (const item of Array.isArray(value) ? value : [value]) {
			form.append(name, item);
		}
	}
	if (!form.has('_token') && token) {
		form.set('_token', token);
	}
	return form.toString();
}

/**
 * Removes the finished jobs of the server whose record holds `field`, such as `USER='ctrnote'`.
 * The panel shows the last task of an account, and the second app would show the first one's.
 * @param {string} field
 */
export function removeJobs(field) {
	const jobs = '/usr/local/arcpanel/data/jobs';
	const files = readdirSync(jobs);
	for (const file of files.filter((name) => /^\d{14}\.conf$/.test(name))) {
		if (readFileSync(join(jobs, file), 'utf8').includes(` ${field} `)) {
			const id = file.slice(0, 15);
			for (const part of files.filter((name) => name.startsWith(id))) {
				rmSync(join(jobs, part), { force: true });
			}
		}
	}
}

/**
 * `volatile` pairs for the values of these keys, in JSON and in the props of an island: numbers
 * and strings that differ by nature, such as a process id or the use of memory.
 * @param {...string} keys
 * @returns {Array<[RegExp,string]>}
 */
export function volatileKeys(...keys) {
	const quote = '(?:"|&quot;|&#34;)';
	return keys.map((key) => [
		new RegExp(`(${quote}${key}${quote}:)(?:-?[\\d.]+|${quote}[^"&]*${quote})`, 'g'),
		`$1{${key}}`,
	]);
}

/** The text of a gzip archive; an answer that is none, such as a refusal, as it is. */
function archived(bytes) {
	const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
	return (gzip ? gunzipSync(bytes) : bytes).toString();
}

/**
 * `volatile` pairs for the account `user` in the administrator's list of accounts to act as. The
 * panel keeps that list for a minute: after a test suspended the account it may show either state.
 * @param {string} user
 * @returns {Array<[RegExp,string]>}
 */
export function keptUsers(user) {
	const quote = '\\\\u0022';
	const name = `${quote}name${quote}:${quote}${user}${quote}`;
	return [[new RegExp(`(${name}[^}]*${quote}suspended${quote}:)(?:true|false)`, 'g'), '$1{kept}']];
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
	 * @param {Record<string,string|string[]>} [options.form] urlencoded body; `_token` is added
	 *   unless given
	 * @param {Record<string,string>} [options.headers]
	 * @param {string} [options.body] a raw body
	 * @param {Array<[RegExp,string]>} [options.volatile] replacements of values that differ by
	 *   nature (timestamps of the moment, ids), applied to the body and the `Location` of both
	 *   records before comparing
	 * @param {string[]} [options.volatileHeaders] headers compared by presence, such as the
	 *   seconds until a rate limit ends
	 * @param {Array<[RegExp,string]>} [options.redact] replacements applied to the body before it
	 *   is recorded, for a secret the answer carries (the session password of the webmail sign-on)
	 * @param {Record<string,RegExp>} [options.once] values the answer shows once, by name; the
	 *   first group of the pattern is the value, which no record of the run keeps
	 * @param {boolean} [options.shape] a JSON answer whose values cannot be made stable, compared
	 *   by its keys and types
	 * @param {boolean} [options.archive] the answer is a tar archive: two apps send the same bytes, a
	 *   recording keeps the names of its entries
	 * @param {boolean} [options.gunzip] the answer is a gzip archive, recorded as the text in it
	 * @param {boolean} [options.record]
	 */
	async send(step, method, path, options = {}) {
		const headers = { Accept: 'text/html,application/xhtml+xml', ...options.headers };
		let body = options.body;
		if (options.form) {
			body = encodeForm(options.form, this.token);
			headers['Content-Type'] = 'application/x-www-form-urlencoded';
		}
		if (this.cookies.size > 0) {
			headers.Cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
		}
		// `cli()` blocks the event loop; a connection the server closed meanwhile is dropped here
		// instead of being used again.
		await sleep(20);
		const response = await fetch(`${BASE}${path}`, { method, headers, body, redirect: 'manual' });
		const bytes = Buffer.from(await response.arrayBuffer());
		const text = options.gunzip ? archived(bytes) : new TextDecoder().decode(bytes);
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
		const once = options.once ? keepOnce(options.once, text) : undefined;
		const recorded = (options.redact ?? []).reduce(
			(body, [pattern, replacement]) => body.replace(pattern, replacement),
			mask(text),
		);
		const token = csrfToken(text);
		if (token) {
			this.token = token;
		}
		const answer = { status: response.status, headers: response.headers, body: text };
		if (options.record !== false) {
			records.push({
				step,
				at: Date.now(),
				request: { method, path: mask(path), headers: requestHeaderNames(options.headers) },
				status: response.status,
				headers: Object.fromEntries(
					[...response.headers]
						.filter(([name]) => name !== 'set-cookie')
						.map(([n, v]) => [n, mask(v)]),
				),
				setCookie: response.headers.getSetCookie().map(mask),
				body: recorded,
				...(once && { once }),
				...(options.shape && { shape: true }),
				...(options.archive && { entries: tarEntries(bytes) }),
				...(options.volatileHeaders && { volatileHeaders: options.volatileHeaders }),
				volatile: [...suiteVolatile, ...(options.volatile ?? [])].map(([pattern, replacement]) => [
					pattern.source,
					pattern.flags,
					replacement,
				]),
			});
		}
		return answer;
	}

	/**
	 * A change made with a form of the panel: opens `page` for a fresh token (not recorded), sends
	 * the form from it, then opens the page the browser lands on, recorded as
	 * `<step>: the page after`. PUT, PATCH and DELETE go out as POST with `_method`, as the
	 * forms send them.
	 * @param {string} step
	 * @param {string} method
	 * @param {string} path
	 * @param {object} options as `send`, and:
	 * @param {string} options.page the page with the form
	 * @param {Array<[RegExp,string]>} [options.volatileAfter] `volatile` of the page after
	 * @param {boolean} [options.archiveAfter] `archive` of the page after
	 * @returns {Promise<{answer: object, page: object|null}>} `page` is null without a redirect
	 *   to the panel
	 */
	async change(step, method, path, { page: from, volatileAfter, archiveAfter, ...options }) {
		await this.send('', 'GET', from, { record: false });
		const spoofed = method === 'POST' ? {} : { _method: method };
		const answer = await this.send(step, 'POST', path, {
			...options,
			headers: { Referer: `${BASE}${from}`, ...options.headers },
			form: { ...spoofed, ...options.form },
		});
		const location = answer.headers.get('location');
		if (!location || answer.status < 300 || answer.status > 399) {
			return { answer, page: null };
		}
		const target = new URL(location, `${BASE}${path}`);
		if (target.origin !== new URL(BASE).origin) {
			return { answer, page: null };
		}
		const page = await this.send(
			`${step}: the page after`,
			'GET',
			target.pathname + target.search,
			{
				volatile: volatileAfter,
				archive: archiveAfter,
			},
		);
		return { answer, page };
	}

	/**
	 * A request of a Vue island: JSON with the CSRF token of the last page.
	 * @param {string} step
	 * @param {string} method
	 * @param {string} path
	 * @param {object} [data] the body
	 * @param {object} [options] as `send`
	 * @returns {Promise<object>} the answer, with its decoded body as `data`
	 */
	async json(step, method, path, data, options = {}) {
		const headers = {
			Accept: 'application/json',
			'X-Requested-With': 'XMLHttpRequest',
			'X-CSRF-TOKEN': this.token,
			...(data !== undefined && { 'Content-Type': 'application/json' }),
			...options.headers,
		};
		const body = data === undefined ? undefined : JSON.stringify(data);
		const answer = await this.send(step, method, path, { ...options, headers, body });
		let decoded = null;
		try {
			decoded = JSON.parse(answer.body);
		} catch {
			// An error page: the record shows it.
		}
		return { ...answer, data: decoded };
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
