// The recorded answers of the last PHP panel (E55 spec §8): what a record of a run becomes when it
// is kept in the repository, and the check that no secret of the server goes with it.
//
// A recording holds the prepared answer of compare.js, not the raw one: placeholders for the
// origin, the CSRF token, the request id and the volatile values of the test, HTML as its
// normalized DOM. The values a run makes for itself (the access keys and passwords of
// setup-keys.sh and setup-accounts.sh, the id of the run) become placeholders as well.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** A value shorter than this could be a common word; no generated secret is that short. */
const SHORTEST = 8;

/** Secrets by their form, for values no file of the run names. */
const FORMS = {
	'a password hash': /\$(?:1|2[abxy]|5|6|y|argon2id?)\$[^\s"'<>]{16,}/,
	// With a key after the line: a form shows the line alone as its example
	'a private key':
		/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\+[rn]|&#1[03];|\s)*(?:Proc-Type|[A-Za-z0-9+/=]{16})/,
};

/**
 * The values of one run by placeholder: every `<name>.pass`, `<name>.totp` and `<name>.key`
 * (`ID:SECRET`) below `logins`, and the id of the run. Longer values come first, so that none is
 * cut by one that it contains.
 * @param {string} logins the folder of the passwords and keys
 * @param {string} run
 * @returns {Array<{value: string, name: string, secret: boolean}>}
 */
export function runValues(logins, run) {
	const values = [{ value: run, name: 'run', secret: false }];
	for (const file of filesBelow(logins)) {
		const name = relative(logins, file).split(sep).join('/');
		const [, base, kind] = /^(.*)\.(pass|totp|key)$/.exec(name) ?? [];
		if (!base) {
			continue;
		}
		const text = readFileSync(file, 'utf8').trim();
		if (kind === 'key') {
			const [id, secret] = text.split(':');
			values.push({ value: id, name: `key ${base}`, secret: false });
			values.push({ value: secret ?? '', name: `secret of key ${base}`, secret: true });
		} else {
			values.push({ value: text, name: `${kind} ${base}`, secret: true });
		}
	}
	return values
		.filter(({ value }) => value.length >= SHORTEST)
		.sort((a, b) => b.value.length - a.value.length);
}

function filesBelow(dir) {
	if (!existsSync(dir)) {
		return [];
	}
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory() ? filesBelow(join(dir, entry.name)) : [join(dir, entry.name)],
	);
}

/** `text` with the values of the run as `{name}`, as text, HTML, JSON and a URL write them. */
export function placeholders(text, values) {
	let steady = text;
	for (const { value, name } of values) {
		const json = JSON.stringify(value).slice(1, -1);
		for (const form of new Set([value, json, encodeURIComponent(value)])) {
			steady = steady.replaceAll(form, () => `{${name}}`);
		}
	}
	return steady;
}

const ISO_DAY = /(?<!\d)20\d\d-\d\d-\d\d(?!\d)/g;
/** A time in UTC, such as the term of a certificate. */
const UTC = /(?<!\d)20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ/g;
/** A clock time, with the day before it when there is one; file names write it with dashes. */
const CLOCK =
	/(?:(?<!\d)(20\d\d-\d\d-\d\d)([T_ ]))?(?<![\d:-])(\d\d)([:-])(\d\d)\4(\d\d)(?![\d:]|-\d)/g;
/** The ids of jobs, channels, alerts and schedules: seconds since 1970 and two or four digits. */
const MADE_ID = /(?<!\d)1[789]\d{10}(?:\d\d)?(?!\d|\.\d)/g;
const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
/** `Wed Dec 30 00:42:04 2026`, as crontab writes it. */
const CTIME = new RegExp(
	`(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:${MONTHS}) [ \\d]\\d \\d\\d:\\d\\d:\\d\\d 20\\d\\d`,
	'g',
);
/** `Dec 30, 02:00`, the next run of a daily schedule. */
const SHORT = new RegExp(`(?<![A-Za-z])(${MONTHS}) (\\d{1,2}), (\\d\\d:\\d\\d)(?!:)`, 'g');
const DAY_MS = 86_400_000;
/** Days farther than a year and a bit are no term of the run. */
const FAR = 400;

/** What a suite may say its answers hold (`suiteName`), by the kind of value. */
export const KINDS = ['month', 'day', 'time', 'id', 'server'];

/** The days, clock times and ids that the test file `path` writes. */
export function writtenValues(path) {
	const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
	return new Set([ISO_DAY, UTC, CLOCK, MADE_ID].flatMap((form) => text.match(form) ?? []));
}

const dayName = (days) => (days === 0 ? '{day}' : `{day${days > 0 ? '+' : ''}${days}}`);

/**
 * Replaces, in the texts of one suite, what the server and the moment of the run put there: only
 * the kinds of values that the suite names, everything else is compared as it is. The server is
 * prepared right before the run, so in every run
 * - `month`: the month of the run is `{month}`, as `2026-12` or `Dec 2026`;
 * - `day`: a day has the same distance from that of the run: `{day}`, `{day+30}`;
 * - `time`: a clock time between the preparation and the answer is `{time}`, its day with it, also
 *   as the end of a term of whole days that began then; the day of a planned run, which depends on
 *   the hour, is `{next}`, its clock time is compared;
 * - `id`: the ids of the server appear in the same order: `{id 1}` is the same object in all
 *   answers of the suite;
 * - `server`: the addresses and the certificate of the server have names, as its keys do.
 * What the test itself writes (`written`) stays, as do days that are far away.
 * @param {object} run
 * @param {string[]} run.differs the kinds, of `KINDS`
 * @param {number} [run.since] when the preparation began, in milliseconds
 * @param {number} [run.daysBack] how old a day of the run may be
 * @param {boolean} [run.utc] the days of the suite are those of UTC, as in the audit log
 * @param {Record<string,string>} [run.server] the values of the server by name
 * @param {Set<string>} [run.written]
 * @returns {(text: string, at: number) => string}
 */
export function moments({
	differs,
	since = 0,
	daysBack = 8,
	utc = false,
	server = {},
	written = new Set(),
}) {
	for (const kind of differs) {
		assert.ok(KINDS.includes(kind), `no kind of value ${kind}`);
	}
	const has = (kind) => differs.includes(kind);
	const ids = new Map();
	const named = has('server')
		? Object.entries(server)
				.filter(([, value]) => value)
				.sort((a, b) => b[1].length - a[1].length)
		: [];
	return (text, at) => {
		const midnight = new Date(at).setHours(0, 0, 0, 0);
		const today = utc
			? Date.parse(new Date(at).toISOString().slice(0, 10))
			: midnight - new Date(at).getTimezoneOffset() * 60_000;
		const distance = (day) => Math.round((Date.parse(day) - today) / DAY_MS);
		let steady = text;
		for (const [name, value] of named) {
			steady = steady.replaceAll(value, `{${name}}`);
		}
		if (has('id')) {
			steady = steady.replace(MADE_ID, (id) => {
				if (written.has(id)) {
					return id;
				}
				if (!ids.has(id)) ids.set(id, ids.size + 1);
				return `{id ${ids.get(id)}}`;
			});
		}
		if (has('time')) {
			const until = (moment, from, to) => moment >= from && moment <= to;
			steady = steady
				.replace(UTC, (found) => {
					const days = Math.max(0, Math.ceil((Date.parse(found) - at - 1000) / DAY_MS));
					const began = Date.parse(found) - days * DAY_MS;
					return days <= FAR && !written.has(found) && until(began, since - 1000, at + 1000)
						? `${dayName(days)}T{time}Z`
						: found;
				})
				.replace(CTIME, (found) =>
					until(Date.parse(found), since - 1000, at + 1000) ? '{time}' : found,
				)
				.replace(SHORT, (found, month, day, clock) => {
					const year = new Date(at).getFullYear();
					const planned = [year, year + 1].some((each) =>
						until(Date.parse(`${month} ${day} ${each} ${clock}`), at, at + DAY_MS),
					);
					return planned && !written.has(found) ? `{next}, ${clock}` : found;
				});
			steady = steady.replace(CLOCK, (found, day, between, hours, _, minutes, seconds) => {
				if (written.has(found)) {
					return found;
				}
				const clock = found.slice(day ? day.length + 1 : 0);
				const ofDay = ((hours * 60 + +minutes) * 60 + +seconds) * 1000;
				const during = (moment) => moment >= since - 1000 && moment <= at + 1000;
				const days = day ? distance(day) : 0;
				const planned = midnight + days * DAY_MS + ofDay;
				if (seconds === '00' && day && planned > at && planned <= at + DAY_MS) {
					return `{next}${between}${clock}`;
				}
				if (during(planned) || (days > 0 && days <= FAR && during(midnight + ofDay))) {
					return `${day ? dayName(days) + between : ''}{time${clock.includes(':') ? '' : ' of a file'}}`;
				}
				return found;
			});
		}
		if (has('month')) {
			const month = new Date(at).getMonth();
			const year = new Date(at).getFullYear();
			const iso = `${year}-${String(month + 1).padStart(2, '0')}`;
			steady = steady
				.replace(new RegExp(`(?<!\\d)${iso}(?![-\\d])`, 'g'), '{month}')
				.replaceAll(`${MONTHS.split('|')[month]} ${year}`, '{month}');
		}
		if (has('day')) {
			steady = steady.replace(ISO_DAY, (day) => {
				const days = distance(day);
				if (written.has(day) || !(days >= -daysBack && days <= FAR)) {
					return day;
				}
				return dayName(days);
			});
		}
		return steady;
	};
}

/** The values of the server of a run, which run.sh writes to its folder of passwords and keys. */
export function serverValues(logins) {
	const path = join(logins, 'server.json');
	return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

/** An element of a page with at least so many lines is kept once, however many pages have it. */
const PART_LINES = 8;
const PARTS = 'parts.json';
const PART = /^( *)\{part ([0-9a-f]{16})\}$/;

const indentOf = (line) => line.length - line.trimStart().length;

/**
 * The lines of a normalized DOM with its larger elements replaced by `{part <hash>}` lines, which
 * may hold parts themselves. The pages of the panel share their icons, navigation and forms, so
 * the recordings would otherwise hold them hundreds of times.
 * @param {string[]} lines
 * @param {Map<string,string[]>} parts receives the parts, by the hash of their whole text
 * @returns {string[]}
 */
function fold(lines, parts) {
	const out = [];
	for (let at = 0; at < lines.length;) {
		const depth = indentOf(lines[at]);
		let end = at + 1;
		while (end < lines.length && lines[end] !== '' && indentOf(lines[end]) > depth) {
			end++;
		}
		if (end - at < PART_LINES) {
			out.push(lines[at]);
			at++;
			continue;
		}
		const whole = lines.slice(at, end).map((line) => line.slice(depth));
		const hash = createHash('sha256').update(whole.join('\n')).digest('hex').slice(0, 16);
		if (!parts.has(hash)) {
			const [head, ...inner] = whole;
			parts.set(hash, [head, ...fold(inner, parts)]);
		}
		out.push(`${' '.repeat(depth)}{part ${hash}}`);
		at = end;
	}
	return out;
}

/** The hashes of `parts` that `bodies` name more than once, in themselves or in other parts. */
function sharedParts(bodies, parts) {
	const uses = new Map();
	const count = (lines) => {
		for (const line of lines) {
			const hash = PART.exec(line)?.[2];
			if (hash) {
				uses.set(hash, (uses.get(hash) ?? 0) + 1);
				if (uses.get(hash) === 1) count(parts.get(hash));
			}
		}
	};
	bodies.forEach(count);
	return new Set([...uses].filter(([, times]) => times > 1).map(([hash]) => hash));
}

/** `lines` with their parts in full, except those of `keep`. */
function unfold(lines, parts, keep = new Set()) {
	return lines.flatMap((line) => {
		const [, indent, hash] = PART.exec(line) ?? [];
		if (!hash || keep.has(hash)) {
			return [line];
		}
		assert.ok(parts.has(hash), `${PARTS} has no part ${hash}`);
		return unfold(parts.get(hash), parts, keep).map((inner) => indent + inner);
	});
}

function loadParts(dir) {
	const path = join(dir, PARTS);
	return new Map(existsSync(path) ? Object.entries(JSON.parse(readFileSync(path, 'utf8'))) : []);
}

/**
 * The names of the entries of a tar archive, sorted. An answer that is none, such as a refusal, has
 * no entries and is an error of the test.
 * @param {Buffer} bytes
 * @returns {string[]}
 */
export function tarEntries(bytes) {
	const text = (from, to) => bytes.toString('utf8', from, to).replace(/\0.*$/s, '');
	const names = [];
	let long = '';
	for (let at = 0; at + 512 <= bytes.length && bytes[at] !== 0;) {
		assert.equal(text(at + 257, at + 262), 'ustar', 'the answer is a tar archive');
		const size = Number.parseInt(text(at + 124, at + 136), 8);
		const type = String.fromCharCode(bytes[at + 156]);
		if (type === 'L') {
			// GNU tar writes a long name as the content of an entry before its own
			long = text(at + 512, at + 512 + size);
		} else {
			const prefix = bytes[at + 262] === 0 ? text(at + 345, at + 500) : '';
			names.push(long || (prefix ? `${prefix}/` : '') + text(at, at + 100));
			long = '';
		}
		at += 512 * (1 + Math.ceil(size / 512));
	}
	assert.ok(names.length > 0, 'the answer is a tar archive');
	return names.sort();
}

/** The names of the recorded suites in `dir`. */
export function recordedSuites(dir) {
	return (existsSync(dir) ? readdirSync(dir) : [])
		.filter((name) => name.endsWith('.json') && name !== PARTS)
		.map((name) => name.slice(0, -'.json'.length));
}

/** The recording of `suite` in `dir`, with whole pages. */
export function readRecording(dir, suite) {
	const parts = loadParts(dir);
	const recording = JSON.parse(readFileSync(join(dir, `${suite}.json`), 'utf8'));
	for (const answer of recording.answers.filter((each) => Array.isArray(each.body))) {
		answer.body = unfold(answer.body, parts).join('\n');
	}
	return recording;
}

/**
 * Writes `recordings` (by suite) to `dir`. The parts are those that all recordings of the folder
 * share, so another suite may change its form, never its answers.
 * @param {string} dir
 * @param {Map<string,{source: object, differs?: string[], answers: object[]}>} recordings
 */
export function writeRecordings(dir, recordings) {
	mkdirSync(dir, { recursive: true });
	const all = new Map(recordedSuites(dir).map((suite) => [suite, readRecording(dir, suite)]));
	for (const [suite, recording] of recordings) {
		all.set(suite, recording);
	}
	const parts = new Map();
	const folded = new Map(
		[...all].map(([suite, { source, differs = [], answers }]) => [
			suite,
			{
				source,
				differs,
				answers: answers.map((answer) =>
					answer.type === 'html'
						? { ...answer, body: fold(answer.body.split('\n'), parts) }
						: answer,
				),
			},
		]),
	);
	const pages = [...folded.values()].flatMap(({ answers }) =>
		answers.filter(({ body }) => Array.isArray(body)),
	);
	const shared = sharedParts(
		pages.map(({ body }) => body),
		parts,
	);
	for (const page of pages) {
		page.body = unfold(page.body, parts, shared);
	}
	const save = (name, value) =>
		writeFileSync(join(dir, name), `${JSON.stringify(value, null, '\t')}\n`);
	const kept = [...shared].sort().map((hash) => [hash, unfold(parts.get(hash), parts, shared)]);
	save(PARTS, Object.fromEntries(kept));
	for (const [suite, recording] of folded) {
		save(`${suite}.json`, recording);
	}
	for (const [suite, { answers }] of all) {
		assert.deepEqual(readRecording(dir, suite).answers, answers, `${suite} reads back as written`);
	}
}

/**
 * The secrets in `text`, by name and never by value.
 * @returns {string[]}
 */
export function leaks(text, values) {
	const named = values
		.filter(({ value, secret }) => secret && text.includes(value))
		.map(({ name }) => name);
	const formed = Object.entries(FORMS)
		.filter(([, form]) => form.test(text))
		.map(([name]) => name);
	return [...named, ...formed];
}

/**
 * The keys and types of a JSON text, for an answer whose values cannot be made stable, such as
 * the load of the server. The items of a list are compared by their distinct shapes.
 */
export function shapeOf(text) {
	return `${JSON.stringify(shape(JSON.parse(text)), null, '\t')}\n`;
}

function shape(value) {
	if (Array.isArray(value)) {
		const shapes = new Map(value.map((item) => [JSON.stringify(shape(item)), shape(item)]));
		return [...shapes.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, item]) => item);
	}
	if (value !== null && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
	}
	return value === null ? 'null' : typeof value;
}
