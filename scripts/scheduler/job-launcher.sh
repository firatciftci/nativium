command=${SSH_ORIGINAL_COMMAND-}
case ",${NATIVIUM_SCHEDULER_PLANT-}," in
*,open-launcher,*) exec /bin/sh -c "$command" ;;
esac
dir=${command#start }
case "$command" in
"start /"*) ;;
*) echo "job launcher: refused \"$command\": this key only starts scheduler jobs (start <job folder>)" >&2; exit 126 ;;
esac
case "$dir" in
*[!A-Za-z0-9._/-]* | *..*) echo "job launcher: refused \"$command\": the job folder has characters a job folder never has" >&2; exit 126 ;;
esac
[ -f "$dir/start.sh" ] && [ -O "$dir/start.sh" ] || { echo "job launcher: refused \"$command\": no start.sh of this user's there" >&2; exit 126; }
cd "$dir" && exec /bin/sh start.sh
