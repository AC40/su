#!/usr/bin/env bash
# Start a machine that is off, so agents can work there.
#
#   wake al             Wake-on-LAN, sent from bp (al is on the same LAN as bp)
#   wake ubuntubook     Wake-on-LAN, sent from this machine
#   wake burst [size]   burst up (rents the server, see burst/README.md)
#
# It only sends the wake-up. A machine needs a minute or two before it answers.
set -euo pipefail

case "${1:-}" in
  al) ssh -o BatchMode=yes -o ConnectTimeout=10 bp wakeonlan 1c:1b:0d:9e:d8:b5 ;;
  ubuntubook) wakeonlan 10:dd:b1:b3:2c:9f ;;
  burst)
    shift
    exec "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/burst.sh" up "$@"
    ;;
  *)
    echo "usage: wake al | ubuntubook | burst [size]" >&2
    exit 2
    ;;
esac
