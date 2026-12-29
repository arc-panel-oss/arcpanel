// The recorded answers of the last PHP panel (E55 spec §8): what a record of a run becomes when it
// is kept in the repository, and the check that no secret of the server goes with it.
//
// A recording holds the prepared answer of compare.js, not the raw one: placeholders for the
// origin, the CSRF token, the request id and the volatile values of the test, HTML as its
// normalized DOM. The values a run makes for itself (the access keys and passwords of
// setup-keys.sh and setup-accounts.sh, the id of the run) become placeholders as well.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** A value shorter than this could be a common word; no generated secret is that short. */
const SHORTEST = 8;

/** Secrets by their form, for values no file of the run names. */
const FORMS = {
	'a password hash': /\$(?:1|2[abxy]|5|6|y|argon2id?)\$[^\s"'<>]{16,}/,
	'a private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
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
