/**
 * The CSRF token of a page: the meta tag of the layout or a form's hidden field.
 * @param {string} html
 * @returns {string}
 */
export function csrfToken(html) {
	const meta = /<meta\s+name="csrf-token"\s+content="([^"]+)"/.exec(html);
	if (meta) {
		return meta[1];
	}
	const field = /name="_token"\s+value="([^"]+)"/.exec(html);
	return field ? field[1] : '';
}
