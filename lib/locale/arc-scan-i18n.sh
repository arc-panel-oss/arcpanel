#!/bin/bash

if ! command -v xgettext > /dev/null 2>&1; then
	echo " **********************************************************"
	echo " * Unable to find xgettext please install gettext package *"
	echo " **********************************************************"
	exit 3
fi

echo "[ * ] Move arcpanel.pot to arcpanel.pot.old"
mv arcpanel.pot arcpanel.pot.old
true > arcpanel.pot

echo "[ * ] Search *.php *.html and *.sh for php based gettext functions"
# __() is the translation helper of the ArcPanel panel app (web-app/)
# Blade templates are not PHP files, so xgettext would skip them. Rewrite each
# template into a temporary PHP file that keeps only its __() calls (one output
# line per input line, so the line numbers in the references stay correct).
blade_tmp=$(mktemp -d)
trap 'rm -rf "$blade_tmp"' EXIT
(cd ../.. && find . \( -path '*/vendor' -o -path '*/node_modules' \) -prune -o -name '*.blade.php' -print) | while IFS= read -r file; do
	mkdir -p "$blade_tmp/$(dirname "$file")"
	perl -ne 'my @m = /__\(\s*(\x27(?:[^\x27\\]|\\.)*\x27|"(?:[^"\\]|\\.)*")/g; print "<?php " . join("; ", map { "__($_)" } @m) . " ?>" if @m; print "\n"' "../../$file" > "$blade_tmp/$file"
done

{
	find ../.. \( -path '*/vendor' -o -path '*/node_modules' \) -prune -o \( \( -name '*.php' ! -name '*.blade.php' \) -o -name '*.html' -o -name '*.sh' \) -print
	find "$blade_tmp" -name '*.blade.php' -print
} | xgettext --output=arcpanel.pot --language=PHP --from-code=UTF-8 --keyword=__ --join-existing -f -
# Point the references of the Blade templates back at the real files
sed -i.bak "s#$blade_tmp/#../../#g" arcpanel.pot && rm -f arcpanel.pot.bak

# Scan the description string for list updates page
while IFS= read -r string; do
	if ! grep -q "\"$string\"" arcpanel.pot; then
		echo -e "\n#: ../../bin/v-list-sys-arcpanel-updates:$(grep -n "$string" ../../bin/v-list-sys-arcpanel-updates | head -1 | cut -d: -f1)\nmsgid \"$string\"\nmsgstr \"\"" >> arcpanel.pot
	fi
done < <(awk -F'DESCR=' '/data=".+ DESCR=[^"]/ {print $2}' ../../bin/v-list-sys-arcpanel-updates | cut -d\' -f2)

# Scan the description string for list server page
while IFS= read -r string; do
	if ! grep -q "\"$string\"" arcpanel.pot; then
		echo -e "\n#: ../../bin/v-list-sys-services:$(grep -n "$string" ../../bin/v-list-sys-services | head -1 | cut -d: -f1)\nmsgid \"$string\"\nmsgstr \"\"" >> arcpanel.pot
	fi
done < <(awk -F'SYSTEM=' '/data=".+ SYSTEM=[^"]/ {print $2}' ../../bin/v-list-sys-services | cut -d\' -f2)

# Prevent only date change become a commit
if [ "$(diff arcpanel.pot arcpanel.pot.old | wc -l)" -gt 4 ]; then
	rm arcpanel.pot.old
else
	mv -f arcpanel.pot.old arcpanel.pot
fi
