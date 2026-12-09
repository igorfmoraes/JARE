#!/bin/sh
# Answers the first two requests in reverse order, as a concurrent engine may.
read -r first_request
read -r second_request
first_id=$(printf '%s' "$first_request" | sed 's/.*"id":\([0-9]*\).*/\1/')
second_id=$(printf '%s' "$second_request" | sed 's/.*"id":\([0-9]*\).*/\1/')
printf '{"id":%s,"result":{"answered":"second"}}\n' "$second_id"
printf '{"id":%s,"result":{"answered":"first"}}\n' "$first_id"
cat > /dev/null
