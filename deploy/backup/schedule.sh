#!/bin/sh
# The times of day a backup runs (BACKUP_HOURS), read by backup.sh (the dumps) and pitr.sh (the base backups). Sourced,
# never run: plain POSIX sh, so it reads the same under busybox and dash.
#
# BACKUP_HOURS is a list of UTC times, separated by commas or spaces: `3`, `03:00`, `3,15`, `03:30 15:30`. A bare
# number is an hour on the hour. Nothing else is a time: one bad item makes the whole list invalid and the caller falls
# back to what it did before the variable existed (docs/adr/doug-0217-continuous-backup-pitr.md).

# slots_of LIST: the times of LIST as seconds since midnight, one per line, in order and without repeats. Fails, saying
# which item is wrong on stderr, when one is not a time or the list holds none.
slots_of() {
  _out=
  for _item in $(printf '%s' "$1" | tr ',;' '  '); do
    case $_item in
      [0-9] | [0-9][0-9]) _h=$_item _m=00 ;;
      [0-9]:[0-9][0-9] | [0-9][0-9]:[0-9][0-9]) _h=${_item%%:*} _m=${_item##*:} ;;
      *)
        echo "\"$_item\" is not a time (use 3, 03:00 or 15:30, in UTC)" >&2
        return 1
        ;;
    esac
    # No leading zeros: an arithmetic expansion reads 08 as a bad octal number.
    _h=$(printf '%s' "$_h" | sed 's/^0*\(.\)/\1/')
    _m=$(printf '%s' "$_m" | sed 's/^0*\(.\)/\1/')
    if [ "$_h" -gt 23 ] || [ "$_m" -gt 59 ]; then
      echo "\"$_item\" is not a time of day (hours 0 to 23, minutes 0 to 59)" >&2
      return 1
    fi
    _out="$_out$((_h * 3600 + _m * 60))
"
  done
  if [ -z "$_out" ]; then
    echo "the list holds no time" >&2
    return 1
  fi
  printf '%s' "$_out" | sort -n | uniq
}

# seconds_until NOW SLOTS: how long from the Unix time NOW to the next of SLOTS (as slots_of gives them), a time that is
# now already counting as passed, so a run that ends exactly on its slot waits for the next and never repeats itself.
seconds_until() {
  _tod=$(($1 % 86400))
  _first=
  for _slot in $2; do
    [ -n "$_first" ] || _first=$_slot
    if [ "$_slot" -gt "$_tod" ]; then
      echo $((_slot - _tod))
      return 0
    fi
  done
  echo $((_first + 86400 - _tod))
}

# widest_gap_hours SLOTS: the longest wait between two runs, the one over midnight included, rounded up to whole hours:
# what a backup that is younger than this plus a margin still covers.
widest_gap_hours() {
  _prev=
  _first=
  _widest=0
  for _slot in $1; do
    [ -n "$_first" ] || _first=$_slot
    if [ -n "$_prev" ] && [ $((_slot - _prev)) -gt "$_widest" ]; then _widest=$((_slot - _prev)); fi
    _prev=$_slot
  done
  [ $((_first + 86400 - _prev)) -gt "$_widest" ] && _widest=$((_first + 86400 - _prev))
  echo $(((_widest + 3599) / 3600))
}
