#!/bin/sh
# Test of brain-cal (issue 690: categories of the tasks) with a fake curl standing in for Radicale: list unchanged
# without a category; list CATEGORIA keeps only those tasks (folded lines, tasks.org tags); add/edit CATEGORIA sets it
# and replaces an older filone category but keeps the other ones; wrong categories and categories on events refused;
# add without a category sends the file as it was. Offline. From the repo root: device/edge/tests/brain-cal.sh
set -eu
S=$(pwd)/device/edge/debian/brain-cal
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail() { echo "FAIL: $1" >&2; exit 1; }
mkdir -p "$t/home/.secrets" "$t/bin"
echo pw > "$t/home/.secrets/radicale"; echo 'HS_USER=owner' > "$t/env"
cat > "$t/bin/curl" <<'X'
#!/bin/sh
# Fake Radicale: GET of the collection prints the fixture; GET of an item = 200; PUT saves the body.
cat > /dev/null # the -K config on stdin
put=""; data=""; url=""; w=""
while [ $# -gt 0 ]; do
	case $1 in -X) put=$2; shift ;; --data-binary) data=${2#@}; shift ;; -w) w=1; shift ;; -K|-o|-H) shift ;; -*) ;; *) url=$1 ;; esac
	shift
done
echo "$put $url" >> "$FAKE/calls"
if [ "$put" = PUT ]; then cp "$data" "$FAKE/put.ics"; echo 201; exit 0; fi
case $url in */) cat "$FAKE/coll.ics" ;; *) [ -n "$w" ] && echo 200 ;; esac
X
chmod +x "$t/bin/curl"
printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\nUID:a\r\nSUMMARY:Uno\r\nCATEGORIES:urgente,filone:ai-ge\r\n nie\r\nEND:VTODO\r\nBEGIN:VTODO\r\nUID:b\r\nSUMMARY:Due\r\nCATEGORIES:senza-filone\r\nBEGIN:VALARM\r\nTRIGGER:-PT1H\r\nEND:VALARM\r\nEND:VTODO\r\nBEGIN:VTODO\r\nUID:c\r\nSUMMARY:Tre\r\nEND:VTODO\r\nEND:VCALENDAR\r\n' > "$t/coll.ics"
bc() { env HOME=$t/home FAKE=$t HS_ENV_FILE=$t/env BRAIN_CAL_CURL=$t/bin/curl sh "$S" "$@"; }

bc list attivita > "$t/out"; cmp -s "$t/out" "$t/coll.ics" || fail "list without category changed"
grep -q 'owner/attivita/$' "$t/calls" || fail "url"
bc list attivita filone:ai-genie | tr -d '\r' > "$t/out"
[ "$(grep -c '^UID:' "$t/out")" = 1 ] && grep -qx 'UID:a' "$t/out" || fail "filter filone: $(cat "$t/out")"
grep -qx 'BEGIN:VCALENDAR' "$t/out" && grep -qx 'END:VCALENDAR' "$t/out" || fail "calendar wrapper lost"
bc list attivita senza-filone | tr -d '\r' > "$t/out"
grep -qx 'UID:b' "$t/out" && grep -qx 'TRIGGER:-PT1H' "$t/out" && ! grep -q 'UID:[ac]' "$t/out" || fail "filter senza-filone: $(cat "$t/out")"
bc list attivita 'filone:Bad id' 2> /dev/null && fail "bad category accepted on list"
bc list calendario filone:x 2> /dev/null && fail "category accepted on events"

printf 'BEGIN:VCALENDAR\nBEGIN:VTODO\nUID:hs-1@brain\nSUMMARY:Rispondere\nCATEGORIES:tag1,filone:vecchio\nBEGIN:VALARM\nCATEGORIES:x\nEND:VALARM\nEND:VTODO\nEND:VCALENDAR\n' > "$t/new.ics"
bc add attivita "$t/new.ics" filone:ai-genie > /dev/null || fail "add with category"
grep -qx 'CATEGORIES:tag1' "$t/put.ics" || fail "other category lost: $(cat "$t/put.ics")"
grep -qx 'CATEGORIES:filone:ai-genie' "$t/put.ics" || fail "category not set"
grep -q 'vecchio' "$t/put.ics" && fail "old filone category kept"
grep -qx 'CATEGORIES:x' "$t/put.ics" || fail "alarm touched"
[ "$(tail -2 "$t/put.ics" | head -1)" = END:VTODO ] || fail "shape: $(cat "$t/put.ics")"
bc edit attivita "$t/new.ics" senza-filone > /dev/null || fail "edit with category"
grep -qx 'CATEGORIES:senza-filone' "$t/put.ics" && ! grep -q 'filone:' "$t/put.ics" || fail "edit category: $(cat "$t/put.ics")"
bc add attivita "$t/new.ics" > /dev/null || fail "add without category"
cmp -s "$t/put.ics" "$t/new.ics" || fail "file changed without a category"
bc add attivita "$t/new.ics" 'senza filone' 2> /dev/null && fail "bad category accepted"
printf 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:e1\nEND:VEVENT\nEND:VCALENDAR\n' > "$t/ev.ics"
bc add calendario "$t/ev.ics" filone:x 2> /dev/null && fail "category on an event"
bc add calendario "$t/ev.ics" > /dev/null || fail "plain event"
echo ok
