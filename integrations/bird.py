"""봇톡 전용 Birdomation 기기 연결. 화면 내용과 기기 번호는 출력하지 않는다."""
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

sys.path.insert(0, str(Path.home() / ".local/share/bottalk-bird"))
from device_bridge import DeviceBridge, DeviceError, DeviceTarget, MIRRORING_APP

home = Path(os.environ.get("AGENTTALK_HOME") or Path.home() / ".agenttalk") / "bird"
binding = home / "target.json"
virtual = home / "emulator.json"


def main(action):
    destination = binding
    if action in ("bind-emulator", "check-emulator"):
        destination = virtual
        target = {"transport": "droid", "adb_serial": os.environ["BOTTALK_BIRD_SERIAL"], "driver": "emulator"}
    elif action in ("bind-android", "bind-galaxy"):
        rows = subprocess.check_output(["adb", "devices"], text=True).splitlines()
        serials = [row.split()[0] for row in rows if row.endswith("\tdevice")]
        if len(serials) != 1:
            return {"code": "one_device_required"}
        target = {"transport": "droid", "adb_serial": serials[0]}
        if action == "bind-galaxy":
            target["driver"] = "galaxy"
    elif action == "bind-iphone":
        target = {"transport": "macos", "app_path": MIRRORING_APP}
    elif action in ("status", "ask") and virtual.is_file():
        target = json.loads(virtual.read_text())
    elif action in ("status", "ask") and binding.is_file():
        target = json.loads(binding.read_text())
    else:
        return {"code": "not_bound"}
    options = target.copy()
    driver = DeviceBridge
    kind = options.pop("driver", None)
    if kind in ("galaxy", "emulator"):
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from bird_android import Galaxy, BirdEmulator
        driver = BirdEmulator if kind == "emulator" else Galaxy
    bridge = driver(DeviceTarget(**options), home)
    device_lock = None
    try:
        if action == "ask":
            request = json.load(sys.stdin)
            job = str(uuid.UUID(request["id"]))
            cache = home / (".reply-" + job)
            if cache.exists():
                return {"code":"completed","text":cache.read_text()}
        # Serialize the preflight UI dump too. A health check must never
        # interrupt an active send or consume its readback.
        if kind == "emulator" and action in ("status", "ask"):
            import fcntl
            import time
            device_lock = virtual.open("rb")
            deadline = time.monotonic() + (12 if action == "ask" else 0)
            while True:
                try:
                    fcntl.flock(device_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        return {"code": "device_provider_busy"}
                    time.sleep(.25)
        if action=="status" and kind=="emulator":
            with bridge._turn():
                bridge.check_installation()
                return {"code":bridge.status()["code"]}
        if target["transport"] == "droid":
            bridge.check_installation()
        state = bridge.status()
        if not state["ready"]:
            return {"code": state["code"]}
        if action.startswith("bind-"):
            with open(destination, "x", opener=lambda p, f: os.open(p, f, 0o600)) as file:
                json.dump(target, file)
        if action == "ask":
            code, answer = bridge.ask(job, request["prompt"], wait=120)
            if code == "completed" and answer:
                with open(cache.with_suffix(".tmp"),"x",opener=lambda p,f:os.open(p,f,0o600)) as out:
                    out.write(answer)
                os.replace(cache.with_suffix(".tmp"),cache)
                import time
                for old in home.glob(".reply-????????-????-????-????-????????????"):
                    if time.time()-old.stat().st_mtime>86400:
                        old.unlink(missing_ok=True)
            return {"code": code, "text": answer if code == "completed" else None}
        return {"code": "ready"}
    finally:
        if device_lock is not None:
            device_lock.close()
        bridge.close()


if __name__ == "__main__":
    try:
        result = main(sys.argv[1])
    except DeviceError as error:
        result = {"code": error.code}
    except FileExistsError:
        result = {"code": "already_bound"}
    except Exception:
        result = {"code": "device_error"}
    print(json.dumps(result, ensure_ascii=False))
