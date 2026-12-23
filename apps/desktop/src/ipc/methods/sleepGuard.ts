// Only the main process supplies the PID. Never interpolate renderer text into root commands.
export function sleepCommand(prevent: boolean, pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw Error("Invalid owner");
  const lock = "/private/var/run/com.msoftwaredesign.m3code.sleep";
  if (!prevent) return `/usr/bin/pmset -a disablesleep 0 && /bin/rm -f ${lock}/active`;
  // Hold the directory until cleanup finishes so a previous guard cannot undo a new session.
  return `umask 077
/bin/mkdir ${lock} || exit 1
(
  trap "" HUP
  trap 'exit 1' TERM INT
  trap 'if [ -f ${lock}/active ]; then
    /usr/bin/pmset -a disablesleep 0 || /usr/bin/pmset -a disablesleep 0
    /bin/rm -f ${lock}/active
  fi
  /bin/rmdir ${lock}' EXIT
  kill -0 ${pid} || exit 1
  /usr/bin/pmset -g | /usr/bin/grep -Eiq "^[[:space:]]*(SleepDisabled|DisableSleep)[[:space:]]+1" && exit 1
  /usr/bin/touch ${lock}/active || exit 1
  /usr/bin/pmset -a disablesleep 1 || exit 1
  while [ -f ${lock}/active ] && kill -0 ${pid}; do /bin/sleep 3; done
) </dev/null >/dev/null 2>&1 &
for n in 1 2 3 4 5 6 7 8 9 10; do
  /bin/sleep 0.2
  [ -f ${lock}/active ] && exit 0
done
exit 1`;
}

export function sleepScript(prevent: boolean, pid: number) {
  const prompt = prevent
    ? "M3 Code wants to prevent system sleep and restore it when M3 exits."
    : "M3 Code wants to restore normal system sleep.";
  return (
    "do shell script " +
    JSON.stringify(sleepCommand(prevent, pid)) +
    " with administrator privileges with prompt " +
    JSON.stringify(prompt)
  );
}

export function acSleepCommand(prevent: boolean) {
  return prevent ? "/usr/bin/pmset -c sleep 0 displaysleep 10" : "/usr/bin/pmset -c sleep 1";
}

export function acSleepScript(prevent: boolean) {
  const prompt = prevent
    ? "M3 Code wants to keep this Mac awake while plugged in (screen dims after 10 min; battery sleeps normally)."
    : "M3 Code wants to restore normal idle sleep while plugged in.";
  return (
    "do shell script " +
    JSON.stringify(acSleepCommand(prevent)) +
    " with administrator privileges with prompt " +
    JSON.stringify(prompt)
  );
}
